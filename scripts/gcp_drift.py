#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["pyyaml>=6.0.4"]
# ///
"""Where does the live GCP setup (project hasu-archive) differ from what the repo says? (#757, 2026-12-31)

    uv run scripts/gcp_drift.py [--beta-ref origin/beta]

Read-only: it runs `gcloud … describe/list` with your account and changes nothing. What the repo says is read from the
scripts that set things up, so nothing is written down twice:
- the Cloud Run services and jobs: each `services/<name>/deploy.sh` (its `gcloud run [jobs] deploy` flags, the shell
  variables they use) and `env.yaml`; hasu-gp's from `--beta-ref`, since it's deployed from the beta lane;
- their Cloud Scheduler triggers (the `gcloud scheduler jobs … http` lines in the same deploy.sh);
- the Cloud CDN: `services/cdn/setup.sh` (the backend bucket's cache flags and the pieces of its load balancer);
- Cloud Monitoring: `services/monitoring/` (log metrics, the log exclusion, alert policies, the dashboard);
- IAM: every `add-iam-policy-binding` in those scripts must be live; on our buckets and secrets, a member none of them
  grants is listed too.

Prints one line per difference and exits 1 if there is any. Why it isn't Terraform: docs/asset-server.md, "GCP drift".
"""

from __future__ import annotations

import argparse
import json
import re
import shlex
import subprocess
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
PROJECT = "hasu-archive"
REGION = "us-central1"

# Env vars a deploy adds from outside the repo: present, value not compared (services/admin/deploy.sh).
UNTRACKED_ENV = {"hasu-admin": {"ALLOWED_EMAILS"}}
# Members GCP gives every bucket (legacy project roles): never granted by a script.
DEFAULT_MEMBERS = re.compile(r"^project(Owner|Editor|Viewer):")

diffs: list[str] = []


def diff(area: str, what: str) -> None:
    diffs.append(f"{area}: {what}")


def gcloud(*args: str, ok_missing: bool = False):
    """A gcloud command's JSON output; None if the resource doesn't exist and ok_missing."""
    r = subprocess.run(["gcloud", *args, f"--project={PROJECT}", "--format=json", "--quiet"],
                       capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if r.returncode:
        if ok_missing and re.search(r"NOT_FOUND|not found|was not found|does not exist|404", r.stderr):
            return None
        sys.exit(f"gcloud {' '.join(args)} failed:\n{r.stderr.strip()}")
    return json.loads(r.stdout or "null")


def read(rel: str, ref: str | None) -> str:
    """A repo file from this checkout, or from a git ref (hasu-gp's files on the beta lane)."""
    if ref is None:
        return (ROOT / rel).read_text()
    r = subprocess.run(["git", "-C", str(ROOT), "show", f"{ref}:{rel}"], capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"can't read {rel} from {ref}: {r.stderr.strip()} (git fetch first?)")
    return r.stdout


def deploy_scripts(beta_ref: str) -> list[tuple[str, str | None]]:
    """(path, ref) of every services/*/deploy.sh: this checkout's, then those only the beta lane has (hasu-gp)."""
    here = [p.relative_to(ROOT).as_posix() for p in sorted(ROOT.glob("services/*/deploy.sh"))]
    r = subprocess.run(["git", "-C", str(ROOT), "ls-tree", "-r", "--name-only", beta_ref, "services/"],
                       capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"can't list services/ on {beta_ref}: {r.stderr.strip()} (git fetch first?)")
    beta = [f for f in r.stdout.split() if re.fullmatch(r"services/[^/]+/deploy\.sh", f) and f not in here]
    return [(f, None) for f in here] + [(f, beta_ref) for f in beta]


# --- reading the shell scripts ---------------------------------------------------------------------------------------


def shell_vars(script: str) -> dict[str, str]:
    """NAME="${ENV:-default}" and NAME="literal ${OTHER}" assignments, resolved with their defaults (no env lookup). The
    first assignment wins, except that NAME="${NAME},more" adds to it: deploy.sh builds SECRETS up that way, each part
    behind an `if` that holds in production."""
    out: dict[str, str] = {}
    for m in re.finditer(r'^\s*([A-Z_][A-Z0-9_]*)="([^"]*)"\s*$', script, re.M):
        name, val = m.groups()
        val = re.sub(r"\$\{[A-Z_][A-Z0-9_]*:-([^}]*)\}", r"\1", val)
        if "$(" in val:
            continue
        if name in out and f"${{{name}}}" in val:
            out[name] = subst(val, out)
        else:
            out.setdefault(name, subst(val, out))
    return out


def subst(s: str, env: dict[str, str]) -> str:
    return re.sub(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)", lambda m: env.get(m[1] or m[2], m[0]), s)


def commands(script: str) -> list[list[str]]:
    """The script's commands as word lists, continuation lines joined, comments dropped."""
    lines, cur = [], ""
    for raw in script.splitlines():
        line = raw.split(" #")[0] if not raw.lstrip().startswith("#") else ""
        if line.rstrip().endswith("\\"):
            cur += line.rstrip()[:-1] + " "
            continue
        cur += line
        if cur.strip():
            lines.append(cur)
        cur = ""
    out = []
    for line in lines:
        try:
            out.append(shlex.split(line, comments=False))
        except ValueError:
            pass
    return out


def flags(words: list[str], env: dict[str, str]) -> dict[str, str]:
    """--key=value / --flag words of one command, variables resolved."""
    out = {}
    for w in words:
        if w.startswith("--"):
            k, _, v = w[2:].partition("=")
            out[k] = subst(v, env)
    return out


def find(cmds: list[list[str]], *prefix: str) -> list[list[str]]:
    """Commands containing the words of prefix in order (e.g. "gcloud", "run", "deploy"), wherever they start."""
    hits = []
    for c in cmds:
        for i in range(len(c)):
            if c[i : i + len(prefix)] == list(prefix):
                hits.append(c[i:])
                break
    return hits


def secret_refs(deploy: dict[str, str]) -> dict[str, str]:
    """ENV_NAME -> secret:version from --set-secrets."""
    out = {}
    for item in filter(None, deploy.get("set-secrets", "").split(",")):
        name, _, ref = item.partition("=")
        out[name] = ref
    return out


def seconds(s: str) -> int:
    parts = re.findall(r"(\d+)([smh]?)", s)
    if not parts or "".join(a + b for a, b in parts) != s:
        sys.exit(f"can't read the timeout {s!r}")
    return sum(int(n) * {"": 1, "s": 1, "m": 60, "h": 3600}[u] for n, u in parts)


def cpu(s) -> float:
    s = str(s)
    return int(s[:-1]) / 1000 if s.endswith("m") else float(s)


def mib(s) -> float:
    m = re.fullmatch(r"([\d.]+)(Ki|Mi|Gi|K|M|G)?", str(s))
    return float(m[1]) * {"Ki": 1 / 1024, "Mi": 1, "Gi": 1024, "K": 1e3 / 2**20, "M": 1e6 / 2**20, "G": 1e9 / 2**20,
                          None: 1 / 2**20}[m[2]]


# --- Cloud Run -------------------------------------------------------------------------------------------------------


def env_of(container: dict) -> tuple[dict[str, str], dict[str, str]]:
    plain, secrets = {}, {}
    for e in container.get("env", []):
        ref = e.get("valueFrom", {}).get("secretKeyRef")
        if ref:
            secrets[e["name"]] = f"{ref['name']}:{ref['key']}"
        else:
            plain[e["name"]] = e.get("value", "")
    return plain, secrets


def compare_env(area: str, want: dict[str, str], live: dict[str, str], untracked: set[str] = frozenset()) -> None:
    for k in sorted(set(want) | set(live)):
        if k in untracked:
            if k not in live:
                diff(area, f"env {k} missing (set at deploy, not kept in the repo)")
        elif k not in live:
            diff(area, f"env {k} missing (repo: {want[k]!r})")
        elif k not in want:
            diff(area, f"env {k}={live[k]!r} isn't in the repo")
        elif str(want[k]) != live[k]:
            diff(area, f"env {k}: live {live[k]!r}, repo {want[k]!r}")


def compare(area: str, what: str, live, want) -> None:
    if str(live) != str(want):
        diff(area, f"{what}: live {live}, repo {want}")


def check_service(folder: str, ref: str | None, script: str, deploy: list[str]) -> None:
    env = shell_vars(script)
    f = flags(deploy, env)
    deploys = [deploy]
    name = subst(deploys[0][3], env)
    area = f"run {name}"
    svc = gcloud("run", "services", "describe", name, f"--region={REGION}", ok_missing=True)
    if svc is None:
        return diff(area, "doesn't exist")
    tmpl = svc["spec"]["template"]
    spec, c = tmpl["spec"], tmpl["spec"]["containers"][0]
    compare(area, "service account", spec.get("serviceAccountName"), f["service-account"])
    compare(area, "cpu", cpu(c["resources"]["limits"].get("cpu")), cpu(f["cpu"]))
    compare(area, "memory (MiB)", mib(c["resources"]["limits"].get("memory")), mib(f["memory"]))
    compare(area, "concurrency", spec.get("containerConcurrency"), f["concurrency"])
    compare(area, "max instances", tmpl["metadata"].get("annotations", {}).get("autoscaling.knative.dev/maxScale"),
            f["max-instances"])
    # what's checked above is the latest revision: it must be the one serving (a rollback with update-traffic pins an
    # older one, docs/asset-server.md), and the latest deploy must have come up
    st = svc.get("status", {})
    if st.get("latestReadyRevisionName") != st.get("latestCreatedRevisionName"):
        diff(area, f"latest revision {st.get('latestCreatedRevisionName')} isn't ready "
                   f"(serving {st.get('latestReadyRevisionName')})")
    for t in st.get("traffic", []):
        if t.get("percent") and not t.get("latestRevision"):
            diff(area, f"{t['percent']}% of traffic pinned to {t.get('revisionName')}, not the latest revision")
    plain, secrets = env_of(c)
    if "env-vars-file" in f:
        want_env = yaml.safe_load(read(f"services/{folder}/env.yaml", ref)) or {}
    else:
        want_env = dict(kv.split("=", 1) for kv in filter(None, f.get("set-env-vars", "").split(",")))
    compare_env(area, {k: "" if v is None else v for k, v in want_env.items()}, plain, UNTRACKED_ENV.get(name, set()))
    compare_env(area + " secrets", secret_refs(f), secrets)
    policy = gcloud("run", "services", "get-iam-policy", name, f"--region={REGION}")
    public = any("allUsers" in b.get("members", []) and b["role"] == "roles/run.invoker"
                 for b in policy.get("bindings", []))
    compare(area, "public (allUsers invoker)", public, "allow-unauthenticated" in f)
    check_schedules(script, env)


def check_job(script: str, deploy: list[str]) -> None:
    env = shell_vars(script)
    f = flags(deploy, env)
    deploys = [deploy]
    name = subst(deploys[0][4], env)
    area = f"job {name}"
    job = gcloud("run", "jobs", "describe", name, f"--region={REGION}", ok_missing=True)
    if job is None:
        return diff(area, "doesn't exist")
    exe = job["spec"]["template"]["spec"]
    task = exe["template"]["spec"]
    c = task["containers"][0]
    compare(area, "service account", task.get("serviceAccountName"), f["service-account"])
    compare(area, "cpu", cpu(c["resources"]["limits"].get("cpu")), cpu(f["cpu"]))
    compare(area, "memory (MiB)", mib(c["resources"]["limits"].get("memory")), mib(f["memory"]))
    compare(area, "tasks", exe.get("taskCount", 1), f["tasks"])
    compare(area, "max retries", task.get("maxRetries", 3), f["max-retries"])
    compare(area, "task timeout (s)", task.get("timeoutSeconds"), seconds(f["task-timeout"]))
    plain, secrets = env_of(c)
    want = dict(kv.split("=", 1) for kv in filter(None, f.get("set-env-vars", "").split(",")))
    compare_env(area, want, plain)
    compare_env(area + " secrets", secret_refs(f), secrets)
    check_schedules(script, env)


def check_schedules(script: str, env: dict[str, str]) -> None:
    for words in find(commands(script), "gcloud", "scheduler", "jobs"):
        if len(words) < 6 or words[4] != "http":
            continue
        f = flags(words, env)
        name = subst(words[5], env)
        area = f"scheduler {name}"
        live = gcloud("scheduler", "jobs", "describe", name, f"--location={f.get('location', REGION)}", ok_missing=True)
        if live is None:
            diff(area, "doesn't exist")
            continue
        compare(area, "state", live.get("state"), "ENABLED")
        compare(area, "schedule", live.get("schedule"), f["schedule"])
        compare(area, "time zone", live.get("timeZone"), f["time-zone"])
        target = live.get("httpTarget", {})
        compare(area, "uri", target.get("uri"), f["uri"])
        compare(area, "method", target.get("httpMethod"), f["http-method"])
        compare(area, "runs as", target.get("oauthToken", {}).get("serviceAccountEmail"),
                f["oauth-service-account-email"])


# --- Cloud CDN -------------------------------------------------------------------------------------------------------


def check_cdn() -> None:
    script = read("services/cdn/setup.sh", None)
    env = shell_vars(script)
    name = env["NAME"]
    area = f"cdn {name}"
    m = re.search(r"^CACHE=\((.*?)\)$", script, re.M | re.S)
    cache = flags(shlex.split(m[1], comments=True), env)
    bb = gcloud("compute", "backend-buckets", "describe", name, ok_missing=True)
    if bb is None:
        return diff(area, "backend bucket doesn't exist")
    pol = bb.get("cdnPolicy", {})
    compare(area, "bucket", bb.get("bucketName"), env["BUCKET"])
    compare(area, "CDN on", bb.get("enableCdn"), True)
    compare(area, "cache mode", pol.get("cacheMode"), cache["cache-mode"])
    compare(area, "default ttl", pol.get("defaultTtl"), cache["default-ttl"])
    compare(area, "client ttl", pol.get("clientTtl"), cache["client-ttl"])
    compare(area, "signed URL cache max age", pol.get("signedUrlCacheMaxAgeSec"), cache["signed-url-cache-max-age"])
    compare(area, "serve while stale", pol.get("serveWhileStale"), cache["serve-while-stale"])
    neg = ",".join(f"{p['code']}={p['ttl']}" for p in pol.get("negativeCachingPolicy", []))
    compare(area, "negative caching", neg if pol.get("negativeCaching") else "off", cache["negative-caching-policy"])
    compare(area, "cache key query strings", ",".join(pol.get("cacheKeyPolicy", {}).get("queryStringWhitelist", [])),
            cache["cache-key-query-string-whitelist"])
    compare(area, "response headers", ";".join(bb.get("customResponseHeaders", [])), cache["custom-response-header"])
    if env["KEY_NAME"] not in pol.get("signedUrlKeyNames", []):
        diff(area, f"signing key {env['KEY_NAME']} missing (live: {pol.get('signedUrlKeyNames')})")
    # the load balancer's pieces, and the IP the signer's CDN_BASE_URL is named after (never released)
    addr = gcloud("compute", "addresses", "describe", f"{name}-ip", "--global", ok_missing=True)
    if addr is None:
        diff(area, f"address {name}-ip doesn't exist")
    else:
        signer_env = yaml.safe_load(read("services/asset-signer/env.yaml", None))
        host = ".".join(reversed(addr["address"].split("."))) + ".bc.googleusercontent.com"
        compare(area, "the IP's host vs the signer's CDN_BASE_URL", f"https://{host}", signer_env.get("CDN_BASE_URL"))
    cert = gcloud("compute", "ssl-certificates", "describe", f"{name}-cert", "--global", ok_missing=True)
    compare(area, "certificate", (cert or {}).get("managed", {}).get("status"), "ACTIVE")
    for kind, res in [("url-maps", name), ("url-maps", f"{name}-redirect"), ("target-https-proxies", f"{name}-https"),
                      ("target-http-proxies", f"{name}-http"), ("forwarding-rules", f"{name}-https"),
                      ("forwarding-rules", f"{name}-http")]:
        extra = ["--global"] if kind in ("forwarding-rules", "url-maps") else []
        if gcloud("compute", kind, "describe", res, *extra, ok_missing=True) is None:
            diff(area, f"{kind} {res} doesn't exist")


# --- Cloud Monitoring ------------------------------------------------------------------------------------------------


def norm(s):
    return re.sub(r"\s+", " ", s).strip() if isinstance(s, str) else s


def same(a, b) -> bool:
    try:
        return float(a) == float(b)
    except (TypeError, ValueError):
        return norm(str(a)) == norm(str(b))


def subset(want, live, path: str, out: list[str]) -> None:
    """Every key and value of want is in live (live may add server defaults); lists element by element."""
    if isinstance(want, dict):
        if not isinstance(live, dict):
            out.append(f"{path or '.'}: live {live!r}")
            return
        for k, v in want.items():
            if k not in live:
                if v not in (0, False, "", [], {}):  # the API leaves out zero values
                    out.append(f"{path}.{k} missing")
            else:
                subset(v, live[k], f"{path}.{k}", out)
    elif isinstance(want, list):
        if not isinstance(live, list) or len(live) != len(want):
            out.append(f"{path}: {len(live) if isinstance(live, list) else live!r} items live, {len(want)} in the repo")
            return
        for i, (w, l) in enumerate(zip(want, live)):
            subset(w, l, f"{path}[{i}]", out)
    elif not same(want, live):
        out.append(f"{path}: live {norm(str(live))[:120]!r}, repo {norm(str(want))[:120]!r}")


def check_monitoring() -> None:
    mon = ROOT / "services/monitoring"
    live_metrics = {m["name"]: m for m in gcloud("logging", "metrics", "list")}
    for f in sorted((mon / "metrics").glob("*.yaml")):
        name, want = f.stem, yaml.safe_load(f.read_text())
        area = f"metric {name}"
        if name not in live_metrics:
            diff(area, "doesn't exist")
            continue
        out: list[str] = []
        live = live_metrics[name]
        desc = want.get("metricDescriptor", {})
        if "labels" in desc:  # keys only, in any order: GCP sorts them and adds a valueType to each
            compare(area, "labels", sorted(lab["key"] for lab in live.get("metricDescriptor", {}).get("labels", [])),
                    sorted(lab["key"] for lab in desc["labels"]))
            desc = {k: v for k, v in desc.items() if k != "labels"}
        subset({**want, "metricDescriptor": desc}, live, "", out)
        for o in out:
            diff(area, o)
    for name in sorted(set(live_metrics) - {f.stem for f in (mon / "metrics").glob("*.yaml")}):
        if name.startswith("hasu_"):
            diff(f"metric {name}", "live, not in services/monitoring/metrics/")

    script = (mon / "setup.sh").read_text()
    env = shell_vars(script) | {"PROJECT": PROJECT}
    excl = re.search(r'^EXCLUSION="([^"]+)"', script, re.M)[1]
    want_filter = subst(re.search(r'^EXCLUSION_FILTER="(.*)"$', script, re.M)[1].replace('\\"', '"'), env)
    sink = gcloud("logging", "sinks", "describe", "_Default")
    live_excl = {e["name"]: e for e in sink.get("exclusions", [])}
    if excl not in live_excl:
        diff(f"log exclusion {excl}", "doesn't exist")
    else:
        compare(f"log exclusion {excl}", "filter", norm(live_excl[excl]["filter"]), norm(want_filter))
        if live_excl[excl].get("disabled"):
            diff(f"log exclusion {excl}", "disabled")

    live_pols: dict[str, dict] = {}
    for p in gcloud("alpha", "monitoring", "policies", "list"):
        if p["displayName"] in live_pols:
            diff(f"alert {p['displayName']!r}", "more than one live policy has this title")
        live_pols[p["displayName"]] = p
    repo_titles = set()
    for f in sorted((mon / "policies").glob("*.json")):
        want = json.loads(f.read_text())
        title = want["displayName"]
        repo_titles.add(title)
        area = f"alert {title!r}"
        live = live_pols.get(title)
        if live is None:
            diff(area, "doesn't exist")
            continue
        if not live.get("enabled", True):
            diff(area, "disabled")
        if not live.get("notificationChannels"):
            diff(area, "sends to no channel")
        out: list[str] = []
        subset({k: v for k, v in want.items() if k != "notificationChannels"}, live, "", out)
        for o in out:
            diff(area, o)
    for title in sorted(set(live_pols) - repo_titles):
        diff(f"alert {title!r}", "live, not in services/monitoring/policies/")

    want_dash = json.loads((mon / "dashboard.json").read_text())
    dashes = [d for d in gcloud("monitoring", "dashboards", "list") if d.get("displayName") == want_dash["displayName"]]
    if len(dashes) != 1:
        diff(f"dashboard {want_dash['displayName']!r}", f"{len(dashes)} live, 1 in the repo")
    else:
        out = []
        subset(want_dash, dashes[0], "", out)
        for o in out[:5]:
            diff(f"dashboard {want_dash['displayName']!r}", o)
        if len(out) > 5:
            diff(f"dashboard {want_dash['displayName']!r}", f"… and {len(out) - 5} more")


# --- IAM -------------------------------------------------------------------------------------------------------------


def grants(beta_ref: str, number: str) -> list[tuple[str, str, str, str]]:
    """(kind, target, member, role) for every add-iam-policy-binding in the setup and deploy scripts."""
    out = []
    files = [(p.relative_to(ROOT).as_posix(), None) for p in sorted(ROOT.glob("services/*/*.sh"))]
    files += [(rel, ref) for rel, ref in deploy_scripts(beta_ref) if ref]
    for rel, ref in files:
        script = read(rel, ref)
        env = shell_vars(script) | {"PROJECT": PROJECT, "number": number}  # services/cdn/setup.sh's $number
        for c in find(commands(script), "gcloud"):
            if "add-iam-policy-binding" not in c:
                continue
            i = c.index("add-iam-policy-binding")
            f = flags(c, env)
            # the loop variables a few scripts use ($secret, $role): expand them from the loop's word list
            target = next((subst(w, env) for w in c[i + 1 :] if not w.startswith("-")), "")
            role = f.get("role", "")
            kind = {"buckets": "bucket", "secrets": "secret", "projects": "project", "service-accounts": "sa",
                    "jobs": "job"}.get(c[i - 1], c[i - 1])
            for t in loop_values(script, target, env):
                for r in loop_values(script, role, env):
                    out.append((kind, t.removeprefix("gs://"), subst(f.get("member", ""), env), r))
    return out


def loop_values(script: str, word: str, env: dict[str, str]) -> list[str]:
    m = re.fullmatch(r"\$\{?([a-z_]+)\}?", word)
    if not m:
        return [word]
    var = m[1]
    # secret="${pair%%:*}" inside `for pair in "a:x" "b:y"`: the part before each colon
    part = re.search(rf'^\s*{var}="\$\{{([a-z_]+)%%:\*\}}"', script, re.M)
    if part:
        var = part[1]
    loop = re.search(rf"^\s*for {var} in (.+?); do", script, re.M)
    if not loop:
        return [word]
    return [subst(v.strip('"'), env).split(":")[0] for v in shlex.split(loop[1])]


def check_iam(beta_ref: str) -> None:
    want = grants(beta_ref, gcloud("projects", "describe", PROJECT)["projectNumber"])

    def bindings(kind: str, target: str):
        if kind == "bucket":
            pol = gcloud("storage", "buckets", "get-iam-policy", f"gs://{target}", ok_missing=True)
        elif kind == "secret":
            pol = gcloud("secrets", "get-iam-policy", target, ok_missing=True)
        elif kind == "project":
            pol = gcloud("projects", "get-iam-policy", target)
        elif kind == "sa":
            pol = gcloud("iam", "service-accounts", "get-iam-policy", target, ok_missing=True)
        elif kind == "job":
            pol = gcloud("run", "jobs", "get-iam-policy", target, f"--region={REGION}", ok_missing=True)
        else:
            sys.exit(f"unknown IAM target kind {kind}")
        if pol is None:
            return None
        return {(m, b["role"]) for b in pol.get("bindings", []) for m in b.get("members", [])}

    cache: dict[tuple[str, str], set | None] = {}
    for kind, target, member, role in want:
        key = (kind, target)
        if key not in cache:
            cache[key] = bindings(kind, target)
        if cache[key] is None:
            diff(f"iam {kind} {target}", "doesn't exist")
        elif (member, role) not in cache[key]:
            diff(f"iam {kind} {target}", f"{member} lacks {role}")

    # on our buckets (every bucket a script grants on) and secrets, members no script grants (a public bucket, a leftover account)
    secrets = [s["name"].rsplit("/", 1)[1] for s in gcloud("secrets", "list")]
    buckets = sorted({t for k, t, _, _ in want if k == "bucket"})
    for kind, targets in (("bucket", buckets), ("secret", secrets)):
        for target in targets:
            key = (kind, target)
            if key not in cache:
                cache[key] = bindings(kind, target)
            granted = {(m, r) for k, t, m, r in want if (k, t) == key}
            for member, role in sorted(cache[key] or ()):
                if (member, role) not in granted and not DEFAULT_MEMBERS.match(member):
                    diff(f"iam {kind} {target}", f"{member} has {role}, which no script grants")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--beta-ref", default="origin/beta", help="where hasu-gp's deploy files are read from")
    args = ap.parse_args()
    for rel, ref in deploy_scripts(args.beta_ref):
        script = read(rel, ref)
        cmds = commands(script)
        for deploy in find(cmds, "gcloud", "run", "deploy"):
            check_service(rel.split("/")[1], ref, script, deploy)
        for deploy in find(cmds, "gcloud", "run", "jobs", "deploy"):
            check_job(script, deploy)
    check_cdn()
    check_monitoring()
    check_iam(args.beta_ref)
    for d in diffs:
        print(d)
    print(f"{len(diffs)} difference(s)" if diffs else "GCP matches the repo.", file=sys.stderr)
    sys.exit(1 if diffs else 0)


if __name__ == "__main__":
    main()
