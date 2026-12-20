/// <reference types="vite/client" />

/** A per-build id (vite.config.ts `define`), appended to public/data URLs so a deploy busts their cache. */
declare const __BUILD_ID__: string;
/** Built for the beta lane (VITE_BETA=1, services/beta/deploy-site.sh); false in the site's own build. */
declare const __BETA__: boolean;
/** The beta build's commit (short sha), for its feedback reports; "" outside the beta. */
declare const __BETA_SHA__: string;
