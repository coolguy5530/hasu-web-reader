// What both of the beta's servers apply to the built site's files: Cloud Run's server.mjs and the edge Worker
// (edge/worker.mjs, docs/beta.md "At the edge"), so a tester gets the same answer at either address. No Node imports:
// the Worker bundles this too.

/**
 * Files at the site's root a browser fetches without cookies (a web app manifest is requested with credentials
 * "omit"), served signed out: the manifests and icons, which say nothing a tester's page doesn't.
 */
export const PUBLIC_FILE = /^\/[\w.-]+\.(webmanifest|ico|png)$/;

/** A site path's Cache-Control: Vite's content-hashed files (static/) never change; the rest can, at the next deploy. */
export function cacheControlFor(path) {
  if (path.endsWith(".html")) return "no-cache";
  if (path.startsWith("/static/")) return "private, max-age=31536000, immutable";
  return "private, max-age=300";
}
