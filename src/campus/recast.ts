import { init } from "recast-navigation";
import Recast from "@recast-navigation/wasm/wasm";

/**
 * recast-navigation's WebAssembly, loaded once per thread (the page's queries, the worker's build: paths.ts). Its
 * separate .wasm file rather than the default build's base64 copy inlined in the script, so the page and the worker
 * share one cached download; and the first call's promise kept, as recast's own init() starts a second module when it's
 * called again before the first is in.
 */
let ready: Promise<void> | null = null;
export const initRecast = (): Promise<void> => (ready ??= init(Recast));
