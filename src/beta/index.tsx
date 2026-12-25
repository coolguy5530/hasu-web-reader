// The beta lane's feedback button (docs/beta.md), on every page of the beta build only: each entry loads this module
// behind `if (__BETA__)` (vite.config.ts), after ./early.ts, so the site's own build has none of it. A report goes to hasu-beta's
// POST /api/feedback (services/beta/server.mjs) with what the tester wrote, a picture of the 3D view if they keep it,
// and the page's context; the admin site lists them (Feedback tab).
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { MessageSquareText, X } from "lucide-react";
import { recentErrors } from "./early";

const SHOT_MAX_SIDE = 1600;

/**
 * A JPEG of the page's biggest canvas (the 3D view), or null. Readable at any moment because the beta keeps WebGL
 * canvases' last frame (./early.ts); a canvas made before that, or one tainted by a cross-origin image, gives none.
 */
function captureStage(): string | null {
  const canvas = [...document.querySelectorAll("canvas")]
    .filter((c) => c.width > 0 && c.height > 0 && c.getClientRects().length > 0)
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  if (!canvas) return null;
  try {
    const scale = Math.min(1, SHOT_MAX_SIDE / Math.max(canvas.width, canvas.height));
    const out = document.createElement("canvas");
    out.width = Math.round(canvas.width * scale);
    out.height = Math.round(canvas.height * scale);
    const ctx = out.getContext("2d")!;
    ctx.drawImage(canvas, 0, 0, out.width, out.height);
    // all transparent = a cleared buffer, not a picture
    const px = ctx.getImageData(0, 0, out.width, out.height).data;
    let empty = true;
    for (let i = 3; i < px.length && empty; i += 4 * 97) empty = px[i] === 0;
    return empty ? null : out.toDataURL("image/jpeg", 0.85);
  } catch {
    return null;
  }
}

function context() {
  const net = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection?.effectiveType ?? "";
  return {
    url: location.href,
    ua: navigator.userAgent,
    viewport: { w: innerWidth, h: innerHeight, dpr: Math.round(devicePixelRatio * 100) / 100 },
    net,
    build: __BETA_SHA__,
    errors: [...recentErrors],
  };
}

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action";
const TAB_KEY = "hasu-beta-tab-y";

/**
 * The button: a tab on the left edge. Every page has controls somewhere along each edge (the reader's settings and the
 * members' buttons sit on the right), so a tester can drag it up or down out of the way; it stays there.
 */
function EdgeTab({ onOpen }: { onOpen: () => void }) {
  const [y, setY] = useState(() => {
    let saved = 0;
    try {
      saved = Number(localStorage.getItem(TAB_KEY));
    } catch {
      // storage blocked: the default place
    }
    return saved > 0 && saved < 1 ? saved : 0.62;
  });
  const drag = useRef<{ startY: number; startFrac: number; moved: boolean } | null>(null);
  return (
    <button
      type="button"
      aria-label="Send feedback"
      title="Send feedback (drag to move)"
      style={{ top: `${y * 100}%` }}
      onPointerDown={(e) => {
        drag.current = { startY: e.clientY, startFrac: y, moved: false };
        try {
          e.currentTarget.setPointerCapture(e.pointerId); // keep the drag when the finger leaves the tab
        } catch {
          // a pointer the browser doesn't know (synthetic): drag without capture
        }
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || (!d.moved && Math.abs(e.clientY - d.startY) < 6)) return;
        d.moved = true;
        setY(Math.min(0.92, Math.max(0.08, d.startFrac + (e.clientY - d.startY) / innerHeight)));
      }}
      onPointerUp={() => {
        if (!drag.current) return; // pressed somewhere else (a camera drag) and let go over the tab
        if (drag.current.moved) {
          try {
            localStorage.setItem(TAB_KEY, String(y));
          } catch {
            // storage blocked: it stays put for this page only
          }
        } else onOpen();
        drag.current = null;
      }}
      onPointerCancel={() => (drag.current = null)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen())}
      // light: the front page's light mode (docs/ui.md "Light mode"), where the accent is 2.5:1 on white
      className={`fixed left-0 z-[950] flex h-14 w-7 -translate-y-1/2 touch-none select-none flex-col items-center justify-center gap-1 rounded-r-md border border-l-0 border-line bg-surface/80 text-action opacity-80 backdrop-blur-sm hover:opacity-100 light:text-muted ${FOCUS}`}
    >
      <MessageSquareText className="h-3.5 w-3.5" />
      <span className="text-[9px] font-medium uppercase tracking-wider [writing-mode:vertical-rl]">Beta</span>
    </button>
  );
}

function BetaFeedback() {
  const [open, setOpen] = useState(false);
  const [shot, setShot] = useState<string | null>(null);
  const [withShot, setWithShot] = useState(true);
  const [text, setText] = useState("");
  const [me, setMe] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");
  const textRef = useRef<HTMLTextAreaElement>(null);
  const closeTimer = useRef(0);

  function start() {
    clearTimeout(closeTimer.current); // a sent report's "Thanks!" mustn't close the next one
    // the picture first: the dialog isn't on the canvas, but taking it before anything changes keeps the moment
    setShot(captureStage());
    setWithShot(true);
    setState("idle");
    setError("");
    setOpen(true);
    if (!me) fetch("/api/me").then((r) => (r.ok ? r.json() : null)).then((d) => d?.name && setMe(d.name)).catch(() => {});
  }

  useEffect(() => {
    if (!open) return;
    textRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function send() {
    setState("sending");
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, screenshot: withShot ? shot : null, context: context() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 401 ? "You're signed out. Open your invite link again." : data.error || `HTTP ${res.status}`);
      setState("sent");
      setText("");
      closeTimer.current = window.setTimeout(() => setOpen(false), 1200);
    } catch (e) {
      setState("error");
      setError((e as Error).message);
    }
  }

  const canSend = state !== "sending" && state !== "sent" && (text.trim() !== "" || (withShot && shot));

  return (
    <>
      <EdgeTab onOpen={start} />
      {open && (
        <div
          className="fixed inset-0 z-[960] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Send feedback"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90dvh] w-full overflow-y-auto rounded-t-xl border border-line bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-sm text-fg shadow-2xl sm:max-w-md sm:rounded-xl"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-medium">Send feedback</h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className={`rounded-md p-2.5 text-muted hover:text-fg ${FOCUS}`}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              ref={textRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={4000}
              rows={4}
              placeholder="What happened? What did you expect?"
              className={`mt-2 w-full resize-y rounded-md border border-line bg-ink p-2.5 text-base text-fg placeholder:text-muted sm:text-sm ${FOCUS}`}
            />
            {shot ? (
              <label className="mt-3 flex cursor-pointer items-start gap-3">
                <input type="checkbox" checked={withShot} onChange={(e) => setWithShot(e.target.checked)} className="mt-1 h-4 w-4 game-check" />
                <span className="min-w-0 flex-1">
                  <span className="block">Include this picture</span>
                  <img src={shot} alt="The 3D view when you tapped Beta" className={`mt-2 max-h-28 rounded-lg border border-line ${withShot ? "" : "opacity-40"}`} />
                </span>
              </label>
            ) : (
              <p className="mt-3 text-xs text-muted">No picture of the 3D view on this page.</p>
            )}
            <p className="mt-3 text-xs text-muted">
              Also sent: this page's link, your device and browser, and recent errors{me ? `, from ${me}` : ""}.
            </p>
            <p className="mt-1 text-xs text-muted">What you write becomes a public GitHub issue, without your name or the picture.</p>
            {state === "error" && <p className="mt-2 text-xs text-amber-300 light:text-amber-700">{error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className={`min-h-11 rounded-md px-4 text-muted hover:text-fg ${FOCUS}`}>
                Cancel
              </button>
              <button
                type="button"
                onClick={send}
                disabled={!canSend}
                className={`min-h-11 rounded-md bg-action-gradient px-4 font-medium text-white disabled:opacity-40 ${FOCUS}`}
              >
                {state === "sending" ? "Sending…" : state === "sent" ? "Thanks!" : "Send"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function installBeta() {
  const host = document.createElement("div");
  host.id = "beta-feedback";
  document.body.appendChild(host);
  createRoot(host).render(<BetaFeedback />);
}
