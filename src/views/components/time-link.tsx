// Copyright 1822 LACROSSE LLC
export type TimeLinkProps = {
  href: string;
  /** Wall time already formatted for display, for example "4:00 PM". */
  time: string;
  /** P4: time zone abbreviation of this instant, for example "EDT". */
  tz: string;
};

export function TimeLink({ href, time, tz }: TimeLinkProps) {
  return (
    <a class="time" href={href}>
      {time} {tz}
    </a>
  );
}
