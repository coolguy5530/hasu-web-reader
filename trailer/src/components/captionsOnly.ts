// A render with the captions and overlays only (no takes, no backdrops: black under them), for checking every caption
// of the real render against it frame by frame (capture/caption_check.py). GachaTrailer's captionsOnly prop sets it.
import { createContext } from "react";

export const CaptionsOnly = createContext(false);
