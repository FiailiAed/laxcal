// Copyright 1822 LACROSSE LLC
export type TimeLinkProps = {
  href: string;
  /** Wall time already formatted for display, for example "4:00 PM". */
  time: string;
  /** P4: time zone abbreviation of this instant, for example "EDT". */
  tz: string;
  /** Optional extra, for example "3 left". */
  note?: string;
};

export function TimeLink({ href, time, tz, note }: TimeLinkProps) {
  return (
    <a class="time" href={href}>
      {time} {tz}
      {note ? `, ${note}` : null}
    </a>
  );
}
