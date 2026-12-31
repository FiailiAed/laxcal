// Copyright 1822 LACROSSE LLC
export type PagerProps = {
  /** Text for the page being shown, for example "Page 2" or a date range. */
  current: string;
  currentHref: string;
  previousHref?: string;
  nextHref?: string;
};

export function Pager({ current, currentHref, previousHref, nextHref }: PagerProps) {
  return (
    <nav aria-label="Pages">
      <ul class="pager">
        <li>
          {previousHref ? (
            <a href={previousHref} rel="prev">
              Previous
            </a>
          ) : null}
        </li>
        <li>
          <a href={currentHref} aria-current="page">
            {current}
          </a>
        </li>
        <li>
          {nextHref ? (
            <a href={nextHref} rel="next">
              Next
            </a>
          ) : null}
        </li>
      </ul>
    </nav>
  );
}
