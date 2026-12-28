# The standalone app (#653)

The plan for the site as an installable app: the game's shell with the archive inside, fully in English, offline for
what has been downloaded, with a beta channel. Scoped with the user on 2026-12-27; each phase has an issue (#654–#658).
Update this file as phases land.

## What was decided (2026-12-27)

The user compared two options: a faithful, fully English recreation of the original app with our viewers added, and a
PC app that reproduces the site. Their decisions:
- Distribution: **direct download / PWA, no app stores.**
- Platforms: **phones and Windows/macOS.**
- Option 1 means **the game's shell with the archive inside**, not a rebuild of the game's progression loops.
- **Desktop is an installed PWA first.** Electron and an Android APK wait until someone needs them.
- **Offline must work fully for what has been downloaded**, the way the game downloaded each episode and live on demand.
- **A beta channel of the app** for faster iteration.

What already exists:
- **Installing:** `public/manifest.webmanifest` (`display: standalone`) is linked from `index.html`. There is no service
  worker yet.
- **Asset storage:** `src/assetCache.ts` keeps downloaded bucket files in the Cache API, under a least-recently-used
  budget. Voices, stills, backgrounds and a live's audio load through `<audio>` and `<img>`, so they bypass it.
- **Asset serving:** assets stream through `hasu-asset-signer`, which checks the Origin against `ALLOWED_HOSTS`
  (`services/asset-signer/env.yaml`). No game data ever ships in the app.
- **The game's out-game screens, mostly ported:**
  - On main: the 活動記録 story menu, the gacha and the card pages.
  - On the beta: the game's home menu and MENU (`src/home/HomeNav.tsx`, #314), collection, calendar, and School Idol
    Stage (`src/stage/`).
  - The other UI scenes can be read from the APK's `data.unity3d`.
- **English, feature by feature, with no shared string table:**
  - Story: fan translations (Hasu-KO, Idol Story, Riimuda), credited. There are gaps, such as 102-ep501.
  - Stage text: `public/data/idol-stage/en.json`.
  - Card skills: kachagain's English.
  - Lives: With×MEETS subtitles and Fes×LIVE karaoke.
  - Site copy is hard-coded English. Game-derived labels and the Japanese baked into sprites are not translated.
- **The beta lane** (`docs/beta.md`):
  - The `beta` branch deploys to `hasu-beta`, with per-tester invite links. They work inside webviews, unlike Google
    sign-in.
  - Testers have a feedback button, and tab-end crash reports go to the admin's Feedback and Events tabs.
  - Deploys take minutes (`rebuild.sh`, `land.sh`).

## Recommendation

**One web app, installed everywhere.** App mode (the game shell, in English) is part of this site. It installs as a
PWA on phones and on desktop: Chrome or Edge "Install app", or Safari "Add to Dock". It works offline for whatever has
been downloaded, and the beta is the beta site installed as its own app.
- **No native wrapper in v1.** On desktop, Electron would add a second Chrome (about 100 MB, a few hundred MB of RAM),
  installers and code signing, while rendering at exactly the same speed. Tauri would put macOS on Safari's engine,
  where #211's memory kills happen.
- **Native wrappers stay an optional later phase**, in a separate repo.

## Phases

### Phase 0: a real PWA (#654; built 2026-12-27)
What was built (details in `docs/asset-server.md`, "Offline: the service worker"):
- **Service worker:** `sw/sw.ts`, built by `vite-plugin-pwa` (Workbox, `injectManifest`).
  - It precaches the pages at the site's top, the manifests and icons, and `static/` (73 files, 5.4 MB), plus
    `offline.html`. It fetches `data/`'s top-level indexes when it installs.
  - Page loads and `data/` go to the network first, and what was read is kept for offline use (`data/` keyed without
    `?b=`; scenarios in their own cache). There are no network timeouts, so a slow link online behaves as before.
  - Bucket files aren't touched. They wait for Phase 0.5.
- **Registered only when the site runs installed** (`src/app/pwa.ts`), not in a browser tab. This changes the plan,
  which had every visit register it: precaching 5.4 MB on a shared link's first visit would compete with that page's
  first downloads on a phone.
- **Manifests:**
  - `manifest.webmanifest` has `id`, `start_url`, `scope` and a description. Every page links it except `live.html`,
    which keeps `live.webmanifest` (`id` `./live.html`, no `start_url`, so an installed live opens that live).
  - The icon stays as it is. It's full-bleed art, and a maskable version would crop its "2" badge.
- **iOS:** the `apple-mobile-web-app-*` tags were already there. With the status bar `black` and no `viewport-fit=cover`,
  standalone mode keeps the page out of the notch, so no safe-area changes were needed.
- **"Install app"** (`src/app/install.tsx`): a button beside the front page's light-mode toggle.
  - Chrome and Edge get their install prompt. `beforeinstallprompt` is kept from the page's start, which also stops
    Chrome on Android putting its own install bar over a shared link (`src/app/pwa.ts`, on every page).
  - An iPhone or iPad gets "Tap Share, then Add to Home Screen." in Safari, Chrome, Firefox and Edge, but not in apps'
    own browsers (Discord, Instagram), which can't add to the Home Screen. Safari 17+ on a Mac gets "File › Add to Dock".
  - Hidden when installed and in Firefox on a computer. On the beta since phase 1.
- **Cross-origin isolation:** unchanged. The worker adds no headers.
- **Storage caveats:**
  - Installed iOS apps and Safari's "Add to Dock" apps have storage of their own, so they start empty.
  - Every Pages site under `coolguy5530.github.io` shares one origin, and so one storage allowance.

### Phase 0.5: download on demand, the game's way, and full offline use (#655; built 2026-12-27)
Built as planned (details in `docs/asset-server.md`, "Downloads"). The file lists come from the bucket's listing
(`scripts/build_download_lists.py`) rather than the part gate, and the game's per-chapter download is the Story menu's
Download button for an episode. On 2026-12-28 it grew the rest of a phone video app's downloads (the user's picks): a
queue with Pause / Resume / Cancel and progress rings, a ring on every part and live with Download all for an episode, a
Downloads tab (the installed app opens on it offline), Smart Downloads, Wi-Fi only, Standard / High quality and a
storage bar, and in a browser tab that can install the site, a hint to install it (`docs/asset-server.md`, "Downloads").
The plan as written:

The game downloaded each story episode and live when it was opened. Copy its flow from the code
(`data-inspect/client-dump-5.1.0/dump.cs`), and read the method bodies before building (`docs/game-data.md`):
- `AssetDownloaderAdapter` totals what's needed (`DownloadProgress`: TotalFiles, TotalBytes, in MB).
- It confirms before downloading (`DownloadConfig.RequireConfirmation`, `DownloaderHook.OnConfirm`) and shows progress
  (`ShowProgress`, `OnProgress`).
- The size popup is `TPopupConfirmMovieDownload.Create(downloadSize, onOk, onCancel)`.
- Lives have their own downloaders: `LiveEnterExtraAssetsDownloader`, `FesArchiveExtraAssetDownloader`,
  `WithArchiveExtraAssetDownloader`, `LiveArchiveUsmVideoDownloader`.
- Downloads unused for 14 days expire (`DeleteExpiredCachesAsync(expirationDays = 14)`).
- The title screen's menu has a cache clear (`TitleMenuPopup.OnClickCacheClear`).
- Still to read: when the popup is skipped (a size threshold? WiFi?), and the popup's prefab and copy.

Build:
- **A file list for each part and live**, generated at build time from the part gate (`docs/story-reader.md`, "What a
  part downloads before its first line") and the live's `index.json`, plus the voices, stills, backgrounds and SEs.
- **"Download" on the part and live menus**, with the game's size popup and a progress bar. Kept until removed or the
  14-day expiry. Shared links in a browser tab keep streaming as today.
- **Media that bypasses `fetch()`:** the service worker serves `<audio>` and `<img>` bucket loads (voices, SEs, stills,
  backgrounds, a live's `audio.m4a`) from the download store.
- **Signing fails soft offline:** when `sign-prefixes` or the signer can't be reached, serve copies by `canonicalUrl`.
- **Re-exports:** `?v=` changes when an asset is re-uploaded. When offline, fall back to whatever version of that path
  is stored. When back online, mark the item "Update download (X MB)".
- **Online-only features fail gracefully:**
  - Load reports and beta feedback queue up and send when back online.
  - Karaoke fixes, YouTube links and the gacha's share previews are greyed out.
  - Downloading waits until the connection is back.
- **A storage screen:** what's downloaded and how much space it takes, Remove, and Clear all (the game's cache clear).
  Call `navigator.storage.persist()` on the first download.
- **Limits to show in the UI:**
  - The whole archive is about 40 GB, so downloads are per part or live (a part is about 65 MB).
  - Downloads run while the app is open. Chrome-only Background Fetch is out of v1.

### Phase 1: beta and stable channels (#656; built 2026-12-27)
Built as planned (`docs/beta.md`, "The installed beta"): the beta's own name and icons, its service worker, the invite
box, and "New version · Reload" on every page of both apps. The plan as written:

How apps usually do this (general knowledge, not looked up on 2026-12-27):
- **Channels:** stable plus a faster beta. Chrome, VS Code Insiders, Discord PTB, Play testing tracks and TestFlight all
  work this way.
- **The beta is a separate app** with its own name and a marked icon, installed side by side with stable.
- **Promotion:** a beta that soaks with no open blockers becomes stable.
- **Tester tools:** the beta has a build label, feedback and crash reports.

Here, with PWAs, each channel is a site:

| | Stable | Beta |
| --- | --- | --- |
| Code | `main` → Pages | `beta` → `hasu-beta` (existing lane) |
| Installed app | "Hasu Archive", manifest `id` on Pages | "Hasu Archive Beta", its own manifest `id`, a beta-marked icon |
| Updates | each Pages deploy, picked up by the service worker | each `rebuild.sh` deploy: minutes |

Build:
- **The beta manifest and icon.** The beta build (`__BETA__`) uses its own. `hasu-beta` already serves `*.webmanifest`
  and icons without a cookie.
- **Invites inside an installed app.** Installed iOS apps don't share Safari's cookies. When the beta's signed-out page
  runs as an installed app (`display-mode: standalone`), it offers a "paste your invite link" box. Offline, the service
  worker serves cached pages, and the 90-day cookie is checked again once back online.
- **An update prompt:** "New version: reload" when a new service worker is waiting. On the beta, the build label shows
  in settings.
- **Promotion rule:** unchanged. A feature reaches stable when the user says go and the Feedback tab has no open
  blocker.

### Phase 2: the game shell, "app mode" (#657; first part built 2026-12-27, beta only)
Built so far, behind `__BETA__` on `main` (as Stage 30's screens are) rather than a slice, so it reaches everyone by
dropping the gate:
- **`appMode()`** (`src/app/pwa.ts`) is true for the installed beta, or the beta with `?app=1`.
- **The title screen** (`src/app/AppTitle.tsx`) shows once a session: the game's home wallpaper, the site's name, "Tap to
  start", and Downloads in its corner (the game's title menu held its cache clear). The game's own title art and music
  aren't in the bucket; exporting them needs the user's OK.
- **The menu's SubMenu tile** opens Settings (`src/app/SettingsSheet.tsx`) for everyone: the UI language, Downloads,
  installing, and the build. The menu stays open under it (`OVER_MENU` in `HomeNav.tsx`).
- **Left:** the rest of the plan below (screen transitions, Back through the history stack, more of the game's screens).

The plan as written:

- **Entry:** app mode turns on when the site runs installed (`display-mode: standalone`) or with `?app=1`. In a browser
  tab the site is unchanged, so shared links keep working.
- **Screens**, read from the game's scenes in `data.unity3d` (layout, sprites, tweens, BGM), not eyeballed:
  - **Title** ("tap to start", with the cache clear in its menu).
  - **Home:** wallpaper, the Back/MENU/Home footer and the MENU (`HomeNav.tsx`).
  - **MENU tiles:**
    - 活動記録 → story selector
    - スクールアイドルコネクト → lives archive
    - ガチャ → gacha
    - Members / コレクション → collection, cards, characters
    - School Idol Stage
    - Calendar
    - Storage
  - Features without data keep the "Not archived" tiles.
- **Navigation:** keep the multi-page entries. In app mode each page gets the footer, a game-style transition overlay,
  and Back through the history stack. A single-page rewrite would fight the per-page three.js memory budgets.
  - Known cost: BGM restarts between pages.
- **Design risk:** the user rejected two game-home looks (#95). Show a mockup of the title, home and MENU before building.

### Phase 3: full English (#658; first part built 2026-12-27)
Built so far:
- **The UI language** (`src/i18n/lang.ts`): one setting, English by default, stored under the key the live list and the
  gacha used for their EN / 日本語 switch, so a choice made there carries over. Set in Settings or on those pages.
- **The lives' names in English** (`src/i18n/liveNames.ts`, `public/data/live_names_en.json`): machine translation of
  all 394, credited on the Credits page and with a row in `docs/data-not-from-the-dump.md`. `loadLiveIndex` waits for
  them in English. Every list, the calendar, Up next and the viewer's title use them.
- **Term labels** (`src/i18n/terms.ts`: 103期 → "103rd Term"). The menu's launcher pictures get English captions.
- **Japanese originals beside their English are marked `lang="ja"`:** the reader's lines and lookup text, its script
  column, the story menu's titles and descriptions, the songs' Japanese names.
- **`scripts/english_audit.mjs`** opens ten screens in English and lists unmarked Japanese. On 2026-12-27 it went from
  about 1,600 strings to 47 with the UI work, and those were then translated as credited machine translation:
  - song names use the song database's official English (already in the setlists);
  - venues, the reader's background names and Japanese BGM titles: `public/data/story_terms_en.json`
    (`src/i18n/storyTerms.ts`; it replaces the reader's old word-replacement scene names);
  - 102期 Shades of Stars, all 8 parts and 3,073 lines, as the source `en_mt` (`data_cache/mt_en/`, `docs/story-reader.md`),
    with its series and part titles (`build_story_index.py` takes them from the same files).

  After that the audit found none on all ten screens (2026-12-27). Still to do: the generated masterdata table (2) and
  the coverage report (4).

The plan as written:

1. **A string table** in `src/i18n/` (`en`, `ja`), with a UI language setting that defaults to English. Fold the
   feature-specific English in. Story subtitles keep their EN / JP / both choice.
2. **Masterdata names** (episodes, songs, cards, costumes, units, banners): one generated English table, with each
   row's source noted.
3. **Sprites with Japanese baked in:** the game's sprite with an English caption beside it (the user, 2026-12-27).
4. **A coverage report** listing the story parts and lives that have no English, and credited machine translation for
   them (the user, 2026-12-27).
5. **`scripts/english_audit.mjs`:** Playwright walks every app-mode screen in English. It fails on visible CJK text
   outside a subtitle's Japanese line, and on uncaptioned sprites from step 3.

### Later, optional: native wrappers (separate repo `hasu-archive-apps`)
- **When:** only if someone needs a .exe, .dmg or .apk, or something a browser can't do (downloads that run with the
  app closed).
- **What:**
  - Electron, or Capacitor on Android. Both point at the Pages or `hasu-beta` URL, so the Origin is unchanged and no
    signer change is needed.
  - Beta and stable as separate app ids, with semver prerelease tags (`vX.Y.Z-beta.N`) published as GitHub prereleases.
  - The page reaches native features through a `window.hasuApp` bridge it checks for first.
- **Decision when it comes:** code signing. Apple notarization is $99 a year, and Windows needs a certificate.

## Rough size

| Phase | Size | Where |
| --- | --- | --- |
| 0: PWA | built 2026-12-27 (#654) | main |
| 0.5: downloads and full offline use | built 2026-12-27 (#655) | main |
| 1: beta and stable channels | built 2026-12-27 (#656) | main and the beta lane |
| 2: game shell | 3–5 weeks | beta → main on the user's go |
| 3: English | 2–4 weeks | spread across phases, then the audit |
| Later: wrappers | 1–2 weeks if wanted | `hasu-archive-apps` |

## Decisions
- **English sprites** (2026-12-27, the user): English captions beside the game's sprites, with no new art.
- **Story and live gaps** (2026-12-27, the user): credited machine translation where no translation exists (a row in
  `docs/data-not-from-the-dump.md`).
- **Who sees app mode first** (2026-12-27, the user): beta testers. It goes to everyone when the user says go and the
  Feedback tab has no open blocker. Testers install the beta as an app after #656; until then they can use `?app=1` on a
  beta link.

## Files touched (representative)
- **Install and build:** `public/manifest.webmanifest` (plus a beta manifest and icon), the `*.html` entries,
  `vite.config.ts` (service worker build, `PUBLIC_DIRS`, `__BETA__` manifest swap).
- **New code:** `src/sw.ts`, `src/i18n/`, `src/app/` (shell chrome, transitions, storage screen, update prompt).
- **Downloads and offline:** `src/assetCache.ts` (downloads that are kept, the 14-day expiry, fallback across versions),
  `src/assetSigning.ts` and `src/remoteAssets.ts` (fail soft offline), and a new builder under `scripts/` for the
  per-part and per-live file lists.
- **The beta:** `services/beta/` (the signed-out page's "paste invite" box when installed), `src/beta/`.
- **Reused:** `src/home/HomeNav.tsx`, as the in-app MENU.
- **Docs and tracking:** `docs/asset-server.md` (the service worker, downloads), `docs/beta.md` (the installed beta),
  `docs/ui.md` (app mode), `docs/followups.md` and issues.

## Verification
- **Install:** Chrome DevTools' installability check. Install on desktop Chrome, Safari "Add to Dock", the iOS
  simulator and Android Chrome (`docs/dev-environment.md`).
- **Offline:** download one story part and one live, then go offline (DevTools offline; airplane mode on the simulator).
  - Both play fully, with voices, stills, backgrounds and audio, and the online-only buttons are greyed out.
  - Re-upload-style test: change a file's `?v=` locally and check that the offline fallback and the "Update download"
    prompt appear.
  - The storage screen's sizes match `navigator.storage.estimate()`, and Remove frees the space.
- **Channels:**
  - Install stable and beta side by side, and paste an invite in the installed beta on iOS.
  - Deploy the beta and check that the update prompt appears.
  - Check that a feedback report queued offline sends when back online.
- **App mode:** phone layouts in the VS Code browser with CDP device emulation, each screen compared with the game
  scene's render.
- **English:** `scripts/english_audit.mjs` finds no CJK text.
- **Before each PR:** `SMOKE_CHROME=1 node scripts/smoke.mjs` and the full suite, once.
