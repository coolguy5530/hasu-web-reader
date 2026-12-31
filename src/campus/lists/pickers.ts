import { SEASONS, note, type CampusCalendar } from "../season.ts";
import type { ListItem } from "./CampusList";

/**
 * The month and time-of-day lists (the Unity walk's CampusBootstrap.ShowSeasons and ShowClock), as CampusList's items.
 * Nothing of the page in them (season.test.mjs checks them).
 */

/** The season / date list (T): the months, then the Bloom Garden Party switch under them; not changed while `busy`. */
export function seasonItems(calendar: CampusCalendar, busy: () => boolean = () => false): ListItem[] {
  const items: ListItem[] = SEASONS.map((s) => ({
    key: s.season,
    label: s.label,
    sub: `${s.ja}  ·  ${note(s.season, calendar.bloomGardenParty)}`,
    on: s.season === calendar.season,
    pick: () => void (busy() || calendar.setSeason(s.season)),
  }));
  items.push({
    key: "bloom-garden-party",
    label: "Bloom Garden Party",
    sub: calendar.bloomGardenParty ? "On  ·  八重咲ステージ2603 in every month · the field stage" : "Off  ·  the 2nd hall by month · no field stage",
    on: calendar.bloomGardenParty,
    pick: () => void (busy() || calendar.setBloomGardenParty(!calendar.bloomGardenParty)),
  });
  return items;
}

/** The school day's four slots (CampusSchedule.DaySlot). */
export type DaySlot = "Morning" | "Lunch" | "AfterSchool" | "Night";

/**
 * What the time-of-day list needs of the school day's clock (port plan item 4, the schedule, gives it): its slot's name
 * and time, its pinned slot, whether it's paused, the day's length, and the changes a pick makes (each also replans the
 * living campus, the clock's own business).
 */
export interface ClockModel {
  label: string;
  displayTime: string;
  pinned: DaySlot | null;
  paused: boolean;
  dayMinutes: number;
  setPinned(slot: DaySlot | null): void;
  setPaused(paused: boolean): void;
}

/** The time-of-day list (K, or the clock chip): auto cycle, a slot pinned, or the clock paused; a pick closes the list. */
export function clockItems(clock: ClockModel, close: () => void): { heading: string; items: ListItem[] } {
  const slot = (key: DaySlot, label: string, sub: string): ListItem => ({
    key, label, sub, on: clock.pinned === key,
    pick: () => {
      clock.setPinned(key);
      close();
    },
  });
  return {
    heading: `Time of day  ·  ${clock.label} ${clock.displayTime}`,
    items: [
      {
        key: "auto",
        label: `Auto cycle (${clock.dayMinutes} min/day)`,
        sub: "Morning → Lunch → After school → Night",
        on: clock.pinned === null && !clock.paused,
        pick: () => {
          clock.setPinned(null);
          clock.setPaused(false);
          close();
        },
      },
      slot("Morning", "Morning", "Main gate & school front"),
      slot("Lunch", "Lunch", "Cafeteria front & courtyard"),
      slot("AfterSchool", "After school", "School front, 2nd music hall & gym"),
      slot("Night", "Night", "By the dorm door, the gate & courtyard"),
      {
        key: "pause",
        label: clock.paused ? "Resume clock" : "Pause clock",
        sub: clock.paused ? "Continue advancing the school day" : `Freeze at ${clock.label} ${clock.displayTime}`,
        on: clock.paused,
        pick: () => {
          clock.setPaused(!clock.paused);
          close();
        },
      },
    ],
  };
}
