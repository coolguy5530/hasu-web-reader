import { addAssetVersions } from "../assetPaths";
import { GACHA_ASSET_VERSIONS } from "../assetVersionsGacha";

// The gacha's folder versions (src/assetVersionsGacha.ts: kept out of every page's shared table, scripts/
// update_asset_versions.py), registered as soon as a gacha page's code loads, before it asks for any file. Each gacha
// entry imports this first.
addAssetVersions(GACHA_ASSET_VERSIONS);
