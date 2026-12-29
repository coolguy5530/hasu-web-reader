import React from "react";
import type { ReaderSettings, TranslationSource } from "../types/scenario";
import { FOCUS } from "./readerFocus";

/**
 * The story reader's subtitle languages, the same in the header's language menu, the settings panel under the progress
 * bar and the full-screen settings: what's on screen (the translation and the Japanese, one of them), the look of the
 * Japanese on its own (the site's subtitles or the game's centred message window), and which translation. The
 * on-screen buttons name the translation's language (한국어 + 日本語 with the Korean picked), and the translations stay in
 * view, greyed, while the Japanese is on its own, so the pick is still there to come back to.
 */

type Languages = ReaderSettings["subtitleLanguages"];

const LANGUAGE_NAMES: Record<string, string> = { en: "English", ko: "한국어" };

/** "English (Hasu-KO)" → English, Hasu-KO; a label without brackets is all language. */
function describe(src: TranslationSource) {
  const m = /^(.*?)\s*\((.*)\)$/.exec(src.label);
  return { language: LANGUAGE_NAMES[src.lang] ?? (m ? m[1] : src.label), who: m ? m[2] : "" };
}

const TONES = {
  // the header's menu and the settings panel
  panel: {
    heading: "text-slate-400",
    track: "border-slate-700 bg-[#0b1018]",
    idle: "text-slate-300 hover:bg-white/5",
    row: "hover:bg-white/5",
    rowOn: "bg-action/15",
    who: "text-slate-400",
    dot: "border-slate-500",
  },
  // the full-screen settings over the picture
  glass: {
    heading: "text-slate-300",
    track: "border-white/20 bg-black/30",
    idle: "text-slate-200 hover:bg-white/10",
    row: "hover:bg-white/10",
    rowOn: "bg-white/15",
    who: "text-slate-300",
    dot: "border-white/50",
  },
};

interface LanguagePickerProps {
  sources: TranslationSource[];
  translationId: string;
  languages: Languages;
  onLanguages: (value: Languages) => void;
  onTranslation: (id: string) => void;
  tone?: keyof typeof TONES;
  /** the settings panel: what's on screen beside the translations, on a wide screen */
  wide?: boolean;
}

export const LanguagePicker: React.FC<LanguagePickerProps> = ({
  sources,
  translationId,
  languages,
  onLanguages,
  onTranslation,
  tone = "panel",
  wide = false,
}) => {
  const t = TONES[tone];
  // (no fallback to the first source: App's pill and credit line read the same id)
  const active = sources.find((s) => s.id === translationId);
  const language = active ? describe(active).language : LANGUAGE_NAMES.en;
  const jpOnly = languages === "jp" || languages === "jp-game";

  const heading = (label: string) => <div className={`mb-1.5 text-[11px] font-medium ${t.heading}`}>{label}</div>;

  const segments = (label: string, options: { value: string; label: React.ReactNode; on: boolean; pick: () => void }[]) => (
    <div>
      {heading(label)}
      <div role="group" aria-label={label} className={`flex gap-1 rounded-xl border p-1 ${t.track}`}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.on}
            onClick={o.pick}
            // as wide as its words (English + 日本語 on one line in a desktop's menu); a pair breaks after its + in a
            // phone's narrow one, and no word breaks (日本 / 語 at 320 px)
            className={`flex-auto min-h-11 rounded-lg px-1.5 py-1 text-xs leading-tight transition ${FOCUS} ${
              o.on ? "bg-action-gradient font-medium text-white" : t.idle
            }`}
          >
            {typeof o.label === "string" ? <span className="whitespace-nowrap">{o.label}</span> : o.label}
          </button>
        ))}
      </div>
    </div>
  );

  const onScreen = (
    <div className="space-y-3">
      {segments("On screen", [
        {
          value: "both",
          label: (
            <>
              <span className="whitespace-nowrap">{language} +</span> <span className="whitespace-nowrap">日本語</span>
            </>
          ),
          on: languages === "both",
          pick: () => onLanguages("both"),
        },
        { value: "en", label: language, on: languages === "en", pick: () => onLanguages("en") },
        { value: "jp", label: "日本語", on: jpOnly, pick: () => !jpOnly && onLanguages("jp") },
      ])}
      {jpOnly &&
        segments("Look", [
          { value: "jp", label: "Site", on: languages === "jp", pick: () => onLanguages("jp") },
          { value: "jp-game", label: "Like the game", on: languages === "jp-game", pick: () => onLanguages("jp-game") },
        ])}
    </div>
  );

  const translations = sources.length > 0 && (
    <div>
      {heading("Translation")}
      <div role="group" aria-label="Translation" className="flex flex-col gap-0.5">
        {sources.map((src) => {
          const { language: name, who } = describe(src);
          const on = src.id === active?.id;
          return (
            <button
              key={src.id}
              type="button"
              aria-pressed={on}
              disabled={jpOnly}
              // (the checked one does nothing: picking it would make the part's fallback stick, App's selectTranslation)
              onClick={() => !on && onTranslation(src.id)}
              className={`flex min-h-11 items-center gap-2.5 rounded-lg px-2 text-left text-xs transition disabled:opacity-40 disabled:hover:bg-transparent ${FOCUS} ${
                on ? t.rowOn : t.row
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-action" : t.dot}`}
              >
                {on && <span className="h-1.5 w-1.5 rounded-full bg-action" />}
              </span>
              <span className="font-medium text-slate-100">{name}</span>
              {who && <span className={`ml-auto text-right ${t.who}`}>{who}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );

  return <div className={wide ? "grid gap-4 sm:grid-cols-2" : "space-y-3"}>{onScreen}{translations}</div>;
};
