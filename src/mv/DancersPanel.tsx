/**
 * Who dances each position of a Project Sekai MV, and in what: the player's side panel's list (as the Fes×LIVE viewer's
 * Members list), a row per position (member, costume) that opens the site's costume picker (CastEditor.tsx's CostumePickerDialog, with the MV's words and no motion choice). "Default"
 * puts the position's default costume back (cast.ts); a row's other button empties the position.
 */
import { useState } from "react";
import { UserMinus } from "lucide-react";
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

export function DancersPanel({ cast, defaults, catalog, stage, onChange }: {
  cast: (string | null)[];
  defaults: (string | null)[];
  catalog: CostumeCatalog | null;
  stage: PreviewSource | null;
  onChange: (position: number, costume: string | null) => void;
}) {
  const [picking, setPicking] = useState<number | null>(null);
  const label = (costume: string | null) => {
    const c = costume && catalog?.costumes.find((x) => x.id === costume);
    return c && catalog ? costumeName(c, catalog).name : costume ?? "Tap to put someone here";
  };
  return (
    <>
      <ol className="-mx-3">
        {cast.map((costume, i) => {
          const cid = costume ? characterOf(costume) : null;
          return (
            <li key={i} className="flex items-center hover:bg-slate-800/60">
              <button
                onClick={() => setPicking(i)}
                className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left"
              >
                <span className="w-5 text-right font-mono text-xs text-slate-500">{i + 1}</span>
                {cid ? <MemberIcon cid={cid} size={22} /> : <span className="h-[22px] w-[22px]" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-slate-200">{cid ? CAST_NAMES_EN[cid] ?? `#${cid}` : "Nobody"}</span>
                  <span className="block truncate text-xs text-slate-400">{label(costume)}</span>
                </span>
              </button>
              {costume && (
                <button
                  aria-label={`Empty position ${i + 1}`}
                  title="Nobody here"
                  onClick={() => onChange(i, null)}
                  className="mr-2 rounded-md p-1.5 text-slate-400 hover:text-white touch:p-2.5"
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
          words={WORDS}
          onChange={(o) => onChange(picking, o.costume ?? defaults[picking] ?? null)}
          onClose={() => setPicking(null)}
        />
      )}
    </>
  );
}
