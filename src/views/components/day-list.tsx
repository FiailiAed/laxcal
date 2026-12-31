// Copyright 1822 LACROSSE LLC
import { TimeLink, type TimeLinkProps } from "./time-link.tsx";

export type Day = { heading: string; times: TimeLinkProps[] };

/** P3: booker pages list days, each with its time links. */
export function DayList({ days }: { days: Day[] }) {
  return (
    <>
      {days.map((day) => (
        <section>
          <h2>{day.heading}</h2>
          <ul class="times">
            {day.times.map((t) => (
              <li>
                <TimeLink {...t} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
