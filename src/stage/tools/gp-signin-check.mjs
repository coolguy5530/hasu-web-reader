// The Grand Prix's Discord sign-in (code + PKCE, docs/grand-prix.md "Discord") in the installed Chrome, against a local service and a
// Discord standing in: Chrome's trip to discord.com/oauth2/authorize is caught, the challenge the page sent kept, and the browser sent on to
// the service's callback with a code, as Discord does once you approve. Once as a browser tab (sent back to the page it was on), once as
// an installed app (navigator.standalone: Discord in a window, the app waiting for the claim):
//   node --experimental-strip-types src/stage/tools/gp-signin-check.mjs <out dir>
import http from "node:http";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { holdHeavyLock } from "../../../scripts/heavy_lock.mjs";
import { createApp, loadData } from "../../../services/gp/server.mjs";
import { createDirStore } from "../../../services/gp/store.mjs";

const [out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const CLIENT = "1586668121438158973";
const codes = new Map();
const sha = (v) => createHash("sha256").update(v).digest("base64url");
const discord = async (url, opts = {}) => {
  if (url.endsWith("/oauth2/token")) {
    const f = new URLSearchParams(String(opts.body));
    const c = codes.get(f.get("code"));
    codes.delete(f.get("code"));
    const ok = c && !f.get("client_secret") && sha(f.get("code_verifier") ?? "") === c.challenge && f.get("redirect_uri") === c.redirect;
    return ok ? new Response(JSON.stringify({ access_token: "kaho" })) : new Response('{"error":"invalid_grant"}', { status: 400 });
  }
  return opts.headers.Authorization === "Bearer kaho"
    ? new Response(JSON.stringify({ application: { id: CLIENT }, scopes: ["identify"], user: { id: "1", username: "kaho", global_name: "Kaho" } }))
    : new Response("{}", { status: 401 });
};
const dir = mkdtempSync(join(tmpdir(), "gp-signin-"));
const origins = new Set();
const day = new Date(Date.now() - 6 * 3600_000 + 5 * 3600_000).toISOString().slice(0, 10);
let publicUrl = "";
const gp = http.createServer((req, res) => handle(req, res));
await new Promise((r) => gp.listen(0, "127.0.0.1", r));
publicUrl = `http://127.0.0.1:${gp.address().port}`;
const handle = createApp({
  store: createDirStore(dir), data: loadData(new URL("../../../public/data/idol-stage/", import.meta.url).pathname), secret: "local",
  clientId: CLIENT, publicUrl, preview: `803107@${day}`, origins, fetchImpl: discord,
});
process.env.VITE_GP_URL = publicUrl;

await holdHeavyLock();
const server = await createServer({ server: { port: 5295, host: "127.0.0.1", strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const site = server.resolvedUrls.local[0];
origins.add(new URL(site).origin);
const browser = await chromium.launch({ channel: "chrome" });
let failed = false;
try {
  for (const installed of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    if (installed) await context.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => true }));
    // Discord, once you approve: the challenge kept with a code, and on to the redirect URL
    await context.route("https://discord.com/oauth2/authorize?*", (route) => {
      const q = new URL(route.request().url()).searchParams;
      const code = `code-${codes.size + 1}-${Date.now()}`;
      codes.set(code, { challenge: q.get("code_challenge"), redirect: q.get("redirect_uri") });
      const ok = q.get("response_type") === "code" && q.get("code_challenge_method") === "S256" && q.get("client_id") === CLIENT && q.get("scope") === "identify";
      return route.fulfill({ status: 302, headers: { Location: `${q.get("redirect_uri")}?${ok ? `code=${code}` : "error=invalid_request"}&state=${encodeURIComponent(q.get("state"))}` } });
    });
    const page = await context.newPage();
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.goto(`${site}stage.html?mode=grandprix`);
    await page.getByRole("button", { name: "Sign in with Discord" }).waitFor({ timeout: 60_000 });
    const name = installed ? "installed app" : "browser tab";
    const popup = installed ? context.waitForEvent("page") : null;
    await page.getByRole("button", { name: "Sign in with Discord" }).click();
    if (popup) {
      const p = await popup;
      await p.waitForLoadState();
      await p.getByText("You can go back to the app").waitFor({ timeout: 30_000 });
      await p.screenshot({ path: join(out, "app-window.png") });
    }
    await page.getByText("Signed in as").waitFor({ timeout: 60_000 });
    const url = new URL(page.url());
    const kept = url.searchParams.get("mode") === "grandprix" && !url.searchParams.has("gp_signin") && !url.hash;
    console.log(`${name}: signed in as "${(await page.getByText("Signed in as").textContent()).replace("Signed in as", "").trim()}", address ${url.search}${kept ? " (its place kept)" : " WRONG"}`);
    failed ||= !kept;
    await page.screenshot({ path: join(out, `${installed ? "app" : "tab"}.png`) });
    await context.close();
  }
} catch (e) {
  failed = true;
  console.log("failed:", e.message);
} finally {
  await browser.close();
  await server.close();
  gp.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
