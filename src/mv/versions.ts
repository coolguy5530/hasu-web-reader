import { addAssetVersions } from "../assetPaths";
import { MV_ASSET_VERSIONS } from "../assetVersionsMv";

// The MV player's folder versions (src/assetVersionsMv.ts: kept out of every page's shared table, scripts/
// update_asset_versions.py), registered as soon as the player's or its song list's code loads, before either asks for any
// file. MvViewer.tsx and src/home/sekai.tsx import this first.
addAssetVersions(MV_ASSET_VERSIONS);
