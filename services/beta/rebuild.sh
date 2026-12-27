#!/usr/bin/env bash
# Rebuild the `beta` branch from scratch: origin/main, then each slice in services/beta/slices.txt merged in
# (origin/beta-slice/<name>), the asset version tables regenerated, a typecheck, then a force-push of `beta` and the
# beta site deployed (docs/beta.md, "How the beta is built"). Nothing is committed on `beta` by hand: it's rebuilt.
#
#   services/beta/rebuild.sh                 rebuild, push and deploy
#   services/beta/rebuild.sh --no-push       rebuild and check only (the result is left in the work tree below)
#   services/beta/rebuild.sh --no-deploy     rebuild and push, deploy later (services/beta/deploy-site.sh)
#   services/beta/rebuild.sh --replace       push over a beta holding commits no rebuild made (only for the switch from
#                                            the old, merged-into beta: anything else on beta belongs in a slice first)
#
# The slices own disjoint files (services/beta/owners.py), so they can't conflict with each other. A slice can conflict
# with main, when main changed a file the slice also changed: the script stops and names it; merge origin/main into
# that slice (beta-slice/<name>), resolve it there, push it and run this again.
# Env: BETA_REBUILD_DIR (the work tree, default ~/.cache/hasu-web-reader/beta-rebuild), BETA_NODE_MODULES (a
# node_modules to link instead of `npm ci`, e.g. another checkout's with the same package-lock.json).
set -euo pipefail

PUSH=1
DEPLOY=1
REPLACE=0
for a in "$@"; do
  case "$a" in
    --no-push) PUSH=0; DEPLOY=0 ;;
    --no-deploy) DEPLOY=0 ;;
    --replace) REPLACE=1 ;;
    *) echo "rebuild.sh: unknown option $a" >&2; exit 2 ;;
  esac
done

die() { echo "rebuild.sh: $*" >&2; exit 1; }
REPO="$(git rev-parse --show-toplevel)"
DIR="${BETA_REBUILD_DIR:-$HOME/.cache/hasu-web-reader/beta-rebuild}"

git -C "$REPO" fetch -q origin
# main's slice list, not this checkout's (a stale checkout would rebuild the wrong set); this checkout's only until main
# has one
SLICES="$(mktemp)"
trap 'rm -f "$SLICES"' EXIT
git -C "$REPO" show origin/main:services/beta/slices.txt > "$SLICES" 2>/dev/null || cp "$REPO/services/beta/slices.txt" "$SLICES"

# commits on beta that no rebuild made would be lost: they belong in a slice first (land.sh)
refs="origin/main"
while read -r name; do
  case "$name" in "" | \#*) continue ;; esac
  git -C "$REPO" rev-parse -q --verify "origin/beta-slice/$name" >/dev/null && refs="$refs origin/beta-slice/$name"
done < "$SLICES"
# shellcheck disable=SC2086
foreign="$(git -C "$REPO" log --no-merges --format='%h %s' origin/beta --not $refs | grep -v -E '^[0-9a-f]+ Asset versions for the beta' || true)"
if [ -n "$foreign" ] && [ "$REPLACE" = 0 ]; then
  die "origin/beta has commits no rebuild made; land them in their slices first (services/beta/land.sh), or --replace:
$(echo "$foreign" | head -20)"
fi
if [ ! -d "$DIR" ]; then
  git -C "$REPO" worktree add -q --detach "$DIR" origin/main
fi
cd "$DIR"
git merge --abort >/dev/null 2>&1 || true
git checkout -q --detach origin/main
git reset -q --hard origin/main
MAIN="$(git rev-parse --short HEAD)"
BEFORE="$(git rev-parse origin/beta)"

# the slices, in order
while read -r name; do
  case "$name" in "" | \#*) continue ;; esac
  git rev-parse -q --verify "origin/beta-slice/$name" >/dev/null || die "no branch origin/beta-slice/$name (services/beta/slices.txt)"
  if ! git merge -q --no-ff --no-edit -m "Merge beta-slice/$name into the beta (rebuild on main $MAIN)" "origin/beta-slice/$name" >/dev/null 2>&1; then
    files="$(git diff --name-only --diff-filter=U | tr '\n' ' ')"
    git merge --abort
    die "beta-slice/$name conflicts with main $MAIN in: $files
  merge origin/main into beta-slice/$name, resolve it there, push it, and run this again"
  fi
done < "$SLICES"

# node_modules for the typecheck and the deploy's build
if [ -n "${BETA_NODE_MODULES:-}" ]; then
  [ -L node_modules ] || rm -rf node_modules
  ln -sfn "$BETA_NODE_MODULES" node_modules
else
  # installed again only when package-lock.json changed (its hash kept beside the install)
  lock="$(shasum package-lock.json | cut -c1-40)"
  if [ -L node_modules ] || [ "$(cat node_modules/.rebuild-lock 2>/dev/null)" != "$lock" ]; then
    rm -rf node_modules
    npm ci --no-audit --no-fund
    echo "$lock" > node_modules/.rebuild-lock
  fi
fi

# the asset version tables of what the beta now holds (no slice owns them)
uv run scripts/update_asset_versions.py
if [ -n "$(git status --porcelain --untracked-files=no -- src/assetVersions.ts src/assetVersionsBeta.ts src/assetVersionsGacha.ts src/assetVersionsMv.ts)" ]; then
  git add src/assetVersions.ts src/assetVersionsBeta.ts src/assetVersionsGacha.ts src/assetVersionsMv.ts
  git commit -q -m "Asset versions for the beta (rebuild on main $MAIN)"
fi

npx tsc --noEmit -p . || die "the rebuilt beta doesn't typecheck: fix it in the slice that broke it"
SHA="$(git rev-parse --short HEAD)"
echo "rebuilt beta $SHA = main $MAIN + $(grep -cv '^\(#\|$\)' "$SLICES") slices"

[ "$PUSH" = 1 ] || { echo "not pushed (--no-push): the result is in $DIR"; exit 0; }
# only over the beta this rebuild started from, so a rebuild running elsewhere at the same time isn't overwritten
git push -q --force-with-lease="beta:$BEFORE" origin HEAD:beta || die "origin/beta moved during the rebuild: run it again"
echo "pushed beta $SHA"
[ "$DEPLOY" = 1 ] || exit 0
services/beta/deploy-site.sh
