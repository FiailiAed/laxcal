// Copyright 1822 LACROSSE LLC
export type WeekCellProps = {
  /** open: bookable slot. booked: a booking. busy: the trainer's own calendar event. */
  kind: "open" | "booked" | "busy";
  time: string;
  /** P4: time zone abbreviation. */
  tz: string;
  label: string;
  href?: string;
};

export function WeekCell({ kind, time, tz, label, href }: WeekCellProps) {
  const text = `${time} ${tz} ${label}`;
  // The text names the slot, so the kind never depends on border or colour alone.
  return href ? (
    <a class={`cell cell-${kind}`} href={href}>
      {text}
    </a>
  ) : (
    <span class={`cell cell-${kind}`}>{text}</span>
  );
}
