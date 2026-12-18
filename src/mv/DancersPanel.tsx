/**
 * Who dances each position of a Project Sekai MV, and in what: a row per position (member, costume) that opens the
 * site's costume picker (CastEditor.tsx's CostumePickerDialog, with the MV's words and no motion choice). "Default"
 * puts the position's default costume back (cast.ts); a row's other button empties the position.
 */
import { useState } from "react";
import { UserMinus, X } from "lucide-react";
import { CAST_NAMES_EN } from "../live/memberColors";
import { CostumePickerDialog, MemberIcon, costumeName, type PickerWords } from "../live/CastEditor";
import { characterOf, type CostumeCatalog } from "../live/wardrobe";
import type { PreviewSource } from "../live/costumePreview";

const WORDS: PickerWords = {
  asRecorded: "Default",
  here: "default",
  one: "Who dances here unless you change it",
  many: (n) => `${n} costumes`,
};

export function DancersPanel({ cast, defaults, catalog, stage, onChange, onClose }: {
  cast: (string | null)[];
  defaults: (string | null)[];
  catalog: CostumeCatalog | null;
  stage: PreviewSource | null;
  onChange: (position: number, costume: string | null) => void;
  onClose: () => void;
}) {
  const [picking, setPicking] = useState<number | null>(null);
  const label = (costume: string | null) => {
    const c = costume && catalog?.costumes.find((x) => x.id === costume);
    return c && catalog ? costumeName(c, catalog).name : costume ?? "Tap to put someone here";
  };
  return (
    <div className="absolute inset-y-0 right-0 z-20 flex w-full max-w-sm flex-col border-l border-line bg-surface/95 backdrop-blur">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="text-sm font-semibold">Dancers</span>
        <button aria-label="Close" onClick={onClose} className="rounded-md p-1 text-muted hover:text-fg">
          <X size={16} />
        </button>
      </div>
      <ol className="flex-1 overflow-y-auto">
        {cast.map((costume, i) => {
          const cid = costume ? characterOf(costume) : null;
          return (
            <li key={i} className="flex items-center hover:bg-ink/60">
              <button
                onClick={() => setPicking(i)}
                className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left"
              >
                <span className="w-5 text-right font-mono text-xs text-muted">{i + 1}</span>
                {cid ? <MemberIcon cid={cid} size={22} /> : <span className="h-[22px] w-[22px]" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{cid ? CAST_NAMES_EN[cid] ?? `#${cid}` : "Nobody"}</span>
                  <span className="block truncate text-xs text-muted">{label(costume)}</span>
                </span>
              </button>
              {costume && (
                <button
                  aria-label={`Empty position ${i + 1}`}
                  title="Nobody here"
                  onClick={() => onChange(i, null)}
                  className="mr-2 rounded-md p-1.5 text-muted hover:text-fg touch:p-2.5"
                >
                  <UserMinus size={15} />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {picking !== null && (
        <CostumePickerDialog
          slot={(cast[picking] && characterOf(cast[picking]!)) || (defaults[picking] && characterOf(defaults[picking]!)) || 1031}
          name={`Position ${picking + 1}`}
          override={cast[picking] && cast[picking] !== defaults[picking] ? { costume: cast[picking]! } : undefined}
          members={[]}
          recorded={defaults[picking] ? [defaults[picking]!] : []}
          liveId=""
          catalog={catalog}
          stage={stage}
          heads={false}
          words={WORDS}
          onChange={(o) => onChange(picking, o.costume ?? defaults[picking] ?? null)}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}
