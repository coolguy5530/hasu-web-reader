// The Grand Prix service's bucket (gs://hasu-archive-gp, private), or a local folder standing in for it (GP_LOCAL_DIR): the beta's storage
// helpers (../shared) and a delete, for "delete my data".
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { createDirStorage } from "../shared/dirStorage.mjs";
import { createStorage } from "../shared/gcp.mjs";

export function createGcsStore({ bucket, getAccessToken, fetchImpl = globalThis.fetch }) {
  const s = createStorage({ bucket, getAccessToken, fetchImpl });
  return {
    ...s,
    async delete(name) {
      const res = await fetchImpl(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${await getAccessToken()}` },
      });
      if (!res.ok && res.status !== 404) throw new Error(`DELETE gs://${bucket}/${name}: HTTP ${res.status}`);
    },
  };
}

export function createDirStore(root) {
  return { ...createDirStorage(root), delete: (name) => rm(join(root, ...name.split("/")), { force: true }) };
}
