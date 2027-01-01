// Copyright 1822 LACROSSE LLC
// PLAN 9.3 CalendarProvider: the part WP7 needs. WP9 adds the Google implementation and the rest
// of the interface (createEvent, updateEvent, deleteEvent, subscribe, listCalendars, syncChanges).
import type { Interval } from "../../domain/cells.ts";

/** The trainer's calendar connection as a provider sees it. WP9 adds the decrypted token. */
export type CalendarConnectionRef = { trainerId: string };

export interface CalendarProvider {
  /** Busy time on the given calendars in [startAt, endAt), unix seconds (PLAN 8.2 step 2). */
  freeBusy(
    conn: CalendarConnectionRef,
    calendarIds: readonly string[],
    startAt: number,
    endAt: number,
  ): Promise<Interval[]>;
}

/**
 * WP7 has no calendar connections (WP9 creates them), so step 2 never calls a provider. This
 * stand-in answers "no busy time" without any network call, should it be reached.
 */
export const noCalendar: CalendarProvider = {
  freeBusy: async () => [],
};
