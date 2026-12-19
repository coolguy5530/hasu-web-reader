import { X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { bannerArt } from "../gacha/catalog";
import { MemberBadge } from "../components/MemberBadge";
import { MEMBER_NAMES_EN } from "../live/memberColors";
import { LiveStatusLabel, liveStatusTip, type LiveIndexEntry } from "../live/LiveBrowser";
import { fromTheStart, type HomeCalendar } from "../home/calendar";
import { alwaysOn, dayName, jstTime, period, weekday, ymd, type CalendarBanner, type Day, type Term } from "./model";
import { birthdayOf, gachaLink } from "./MonthGrid";

/** What a day has, after the filters. */
export interface DayItems {
  births: HomeCalendar["birthdays"];
  /** by time */
  lives: LiveIndexEntry[];
  /** banners opening that day (the always-on ones too), by time */
  starts: CalendarBanner[];
  /** banners whose last day it is */
  lasts: CalendarBanner[];
  /** the school year that began that day */
  term: Term | null;
}

const LINK = "underline decoration-line underline-offset-2 hover:decoration-fg";
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action";
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDay = (d: Day) => {
  const [, m, dd] = ymd(d);
  return `${SHORT_DAYS[weekday(d)]} ${dd} ${SHORT_MONTHS[m - 1]}`;
};

export const isEmpty = (it: DayItems | undefined) => !it || !(it.births.length || it.lives.length || it.starts.length || it.lasts.length || it.term);

/** "Always on: STANDARD COLLECTION · Welcome …": the banners the grid leaves out, in one line. */
export function AlwaysOn({ banners, className = "" }: { banners: CalendarBanner[]; className?: string }) {
  if (!banners.length) return null;
  return (
    <p className={`text-xs leading-relaxed text-muted ${className}`}>
      <span className="text-fg">Always on</span>
      {banners.map((b) => (
        <span key={b.id}>
          {" · "}
          <a href={gachaLink(b.id)} title={`${b.title}\n${period(b)}`} className={`font-jp ${LINK} ${FOCUS}`}>
            {b.short}
          </a>
        </span>
      ))}
    </p>
  );
}

function LiveRow({ l, home }: { l: LiveIndexEntry; home: HomeCalendar | null }) {
  const body = (
    <>
      <img
        src={assetUrl(`/assets/${l.thumbnail}`)}
        alt=""
        loading="lazy"
        decoding="async"
        className={`aspect-video w-28 shrink-0 rounded-md bg-surface object-cover ${l.viewer ? "" : "opacity-50 grayscale"}`}
      />
      <span className="min-w-0">
        <span className="block text-xs text-muted">
          {(l.liveType ?? 1) === 1 ? "Fes×LIVE" : "With×MEETS"} · {jstTime(l.liveStart!)}
        </span>
        <span className={`line-clamp-2 font-jp text-sm leading-snug ${l.viewer ? "group-hover:underline group-hover:underline-offset-4" : "text-muted"}`}>{l.name}</span>
        <span className="block text-[11px]">
          <LiveStatusLabel live={l} />
        </span>
      </span>
    </>
  );
  // as the archive list: a live not in the viewer is greyed and isn't a link
  return l.viewer ? (
    <a href={fromTheStart(l.viewer.id, home)} className={`group flex items-center gap-3 ${FOCUS}`}>
      {body}
    </a>
  ) : (
    <div aria-disabled="true" title={liveStatusTip(l)} className="flex cursor-not-allowed items-center gap-3">
      {body}
    </div>
  );
}

function BannerStart({ b }: { b: CalendarBanner }) {
  const member = birthdayOf(b);
  return (
    <a href={gachaLink(b.id)} className={`group block max-w-[360px] ${FOCUS}`}>
      <img src={assetUrl(bannerArt(b.id))} alt="" loading="lazy" decoding="async" className="w-full rounded-md bg-surface" style={{ aspectRatio: "480 / 168" }} />
      <span className="mt-1.5 flex items-start gap-1.5">
        {member !== null && <MemberBadge characterId={member} size={16} decorative className="mt-0.5" />}
        <span className="font-jp text-sm leading-snug group-hover:underline group-hover:underline-offset-4">{b.title}</span>
      </span>
      <span className="block text-xs tabular-nums text-muted">
        {period(b)}
        {alwaysOn(b) ? " · always on" : ""}
      </span>
    </a>
  );
}

/** A banner as one line: its art at 22 px and its name. */
function BannerLine({ b, note }: { b: CalendarBanner; note?: string }) {
  const member = birthdayOf(b);
  return (
    <a href={gachaLink(b.id)} title={`${b.title}\n${period(b)}`} className={`group flex min-h-11 items-center gap-2 ${FOCUS}`}>
      <img src={assetUrl(bannerArt(b.id))} alt="" loading="lazy" decoding="async" className="h-[22px] shrink-0 rounded-[3px] bg-surface" style={{ aspectRatio: "480 / 168" }} />
      {member !== null && <MemberBadge characterId={member} size={16} decorative />}
      <span className="min-w-0 truncate font-jp text-sm group-hover:underline group-hover:underline-offset-4">{b.short}</span>
      {note && <span className="ml-auto shrink-0 text-xs text-muted">{note}</span>}
    </a>
  );
}

/**
 * One day: the school year that began, birthdays, lives, banners opening (their art), banners on their last day. With
 * `running`, the day is the selected one: every banner on that day follows, and the always-on ones.
 */
export function DayEntry({ day, it, home, running, always, full, onClose }: {
  day: Day;
  it: DayItems | undefined;
  home: HomeCalendar | null;
  running?: CalendarBanner[];
  always?: CalendarBanner[];
  /** the heading with the weekday, month and year (the desktop panel) */
  full?: boolean;
  onClose?: () => void;
}) {
  const selected = !!running;
  return (
    <section id={`day-${day}`} aria-label={dayName(day)} className={`scroll-mt-3 ${selected ? "border-l-2 border-action pl-3" : ""}`}>
      <div className="flex items-center gap-2">
        <h3 className={`${full ? "text-lg" : "text-sm"} font-medium tabular-nums`}>{full ? dayName(day) : shortDay(day)}</h3>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close the day" className={`-mr-2 ml-auto flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-fg ${FOCUS}`}>
            <X className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>
      <div className="mt-2 space-y-3">
        {it?.term && (
          <p className="text-sm">
            <span lang="ja" className="font-jp">
              {it.term.name}
            </span>{" "}
            begins <span className="text-muted">· {jstTime(it.term.start)}</span>
          </p>
        )}
        {it?.births.map((b) => (
          <p key={b.c} className="flex items-center gap-2 text-sm">
            <MemberBadge characterId={b.c} size={20} decorative />
            {MEMBER_NAMES_EN[b.c] ?? b.given}’s birthday
            <span lang="ja" className="font-jp text-muted">
              {b.given}
            </span>
          </p>
        ))}
        {!!it?.lives.length && (
          <ul className="space-y-3">
            {it.lives.map((l) => (
              <li key={l.archiveId ?? l.name}>
                <LiveRow l={l} home={home} />
              </li>
            ))}
          </ul>
        )}
        {!!it?.starts.length && (
          <ul className="space-y-4">
            {it.starts.map((b) => (
              <li key={b.id}>
                <BannerStart b={b} />
              </li>
            ))}
          </ul>
        )}
        {!!it?.lasts.length && (
          <ul>
            {it.lasts.map((b) => (
              <li key={b.id}>
                <BannerLine b={b} note={`Last day · until ${jstTime(b.end!)}`} />
              </li>
            ))}
          </ul>
        )}
        {selected && isEmpty(it) && !running.length && <p className="text-sm text-muted">Nothing that day.</p>}
        {selected && running.length > 0 && (
          <div>
            <h4 className="mt-1 text-xs text-muted">Running that day ({running.length})</h4>
            <ul className="mt-0.5">
              {running.map((b) => (
                <li key={b.id}>
                  <BannerLine b={b} />
                </li>
              ))}
            </ul>
          </div>
        )}
        {always && <AlwaysOn banners={always} />}
      </div>
    </section>
  );
}
