# Hasunosora Archive

*If* Link! Like! Love Live! *was so good, why isn’t there a* Link! Like! Love Live! 2*?*

https://coolguy5530.github.io/hasu-web-reader/: the game's story and its Fes×LIVE / With×MEETS streams, kept watchable.

The story reader is a bilingual 3D player for the *Link! Like! Love Live!* activity records — the official
Japanese script alongside fan translations, played back on a Three.js stage with the game's
characters, motions, voice, BGM and sound effects. Layout modelled on
[pjsk.cleista.cc](https://pjsk.cleista.cc/).

## Setup

```sh
npm install
npm run cache-assets -- 10300101 10300102   # download each episode's assets into public/assets/
npm run dev                                  # http://localhost:5173/?story=103-ep1-part1&line=1
```

`public/assets/` is not in git. `cache-assets` downloads an episode's models (with their
toon material files), motions, backgrounds, voice and sound effects from our asset bucket
on Cloudflare R2 (`scripts/r2.py`; BGM is copied from `../hasu-dub/bgm` when available). Assets
that aren't in the bucket yet must be exported from the raw game data and uploaded first;
the costume files (`public/assets/3d/costume/<id>/`: GLB, ASTC GLB, `_materials.json`) come from
`scripts/export_costume.py`.

## Regenerating scenario data

```sh
npm run build-scenarios
```

`scripts/build_scenarios.py` compiles the game's story scripts (`data-inspect/story_main_txt/`) into
`public/data/scenarios/<slug>.json` (e.g. `103-ep1-part1.json` for script 10300101): seekable stage snapshots, aligned translations, and
the Japanese word segmentation used for hover lookup (`scripts/jp_lexer.py`). On first run it
downloads JMdict into `data_cache/jmdict/` (~165 MB, git-ignored).

## Not in git

| Path | What | How to get it back |
| --- | --- | --- |
| `public/assets/` | cached game assets | `npm run cache-assets -- <scriptId>` |
| `data_cache/jmdict/` | dictionary download | `npm run build-scenarios` |
| `data-inspect/`, `.inspect-tmp/` | raw game asset dumps, scratch space | local only |
| `data-inspect/story_main_txt/` | the game's story scripts | unzip `gs://hasu-archive-assets/dump/story_main_txt.zip` there |

## Hosting & deployment

Processed assets are stored in the R2 bucket `hasu-archive-assets` behind
`https://assets.hasu-archive.com` (Cloudflare; `docs/asset-server.md`). Production builds on GitHub Pages
(`https://coolguy5530.github.io/hasu-web-reader/`, deployed by `.github/workflows/deploy-pages.yml`)
point `VITE_ASSET_BASE_URL` at the Cloud Run redirect service in
`services/asset-signer/` (`https://hasu-asset-signer-396219585185.us-central1.run.app`);
local dev reads `public/assets/` unless overridden in `.env.local`.
Upload a cached folder with paths mirrored:

```sh
uv run scripts/upload_assets.py 3d          # GLBs stored Brotli-encoded, JSON gzip-encoded
```

To test remote asset loading locally in `.env.local` (git-ignored):

```sh
VITE_ASSET_BASE_URL=https://hasu-asset-signer-396219585185.us-central1.run.app
VITE_REMOTE_ASSET_PREFIXES=3d/           # empty = all assets
```

`src/remoteAssets.ts` rewrites scenario/catalog URLs, Three.js model/texture loads, and `fetch()` calls.

## Credits

Translations, dictionary data and asset sources are credited in the app's Credits panel
(`src/credits.ts`). Unofficial fan project, not affiliated with or endorsed by the rights
holders. ©プロジェクトラブライブ！蓮ノ空女学院スクールアイドルクラブ

The beta branches' School Idol Stage uses Esoteric Software's [Spine Runtimes](https://esotericsoftware.com/spine-runtimes-license):
to build your own site with it you need your own Spine Editor licence.
