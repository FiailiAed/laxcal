// Copyright 1822 LACROSSE LLC
// GET /app/hours: weekly rules by weekday and upcoming date changes, with create forms (AC-5.1).
import { PostForm } from "../components/post-form.tsx";
import { OverrideFields, RuleFields, WEEKDAYS } from "./app-hours-forms.tsx";
import { appPage, FormNotice, type FormState, type PageInfo, Pages } from "./app-parts.tsx";

export type RuleRow = {
  id: string;
  weekday: number;
  startLocal: string;
  endLocal: string;
  /** P4. */
  zone: string;
  validFrom: string | null;
  validTo: string | null;
};

export type OverrideRow = {
  id: string;
  localDate: string;
  startLocal: string;
  endLocal: string;
  zone: string;
  kind: "open" | "closed";
};

export type HoursView = {
  csrf: string;
  /** One page, in weekday then start order. */
  rules: RuleRow[];
  rulePages: PageInfo;
  overrides: OverrideRow[];
  overridePages: PageInfo;
  /** The organization's time zone: the default for a rule, and the zone of date changes. */
  tz: string;
  ruleForm?: FormState;
  overrideForm?: FormState;
};

const range = (from: string | null, to: string | null) =>
  [from ? `from ${from}` : "", to ? `until ${to}` : ""].filter(Boolean).join(" ");

export function appHoursPage(nonce: string, v: HoursView): string {
  const days = [...new Set(v.rules.map((r) => r.weekday))];
  return appPage(
    nonce,
    "Hours",
    <>
      <FormNotice form={v.ruleForm ?? v.overrideForm} />
      <h2>Every week</h2>
      {v.rules.length === 0 ? <p>No weekly hours here yet.</p> : null}
      {days.map((day) => (
        <>
          <h3>{WEEKDAYS[day]}</h3>
          <ul>
            {v.rules
              .filter((r) => r.weekday === day)
              .map((r) => (
                <li>
                  <a href={`/app/hours/rules/${r.id}`}>
                    {r.startLocal} to {r.endLocal} {r.zone}
                  </a>{" "}
                  {range(r.validFrom, r.validTo)}
                </li>
              ))}
          </ul>
        </>
      ))}
      <Pages {...v.rulePages} />
      <h2>Coming date changes</h2>
      {v.overrides.length === 0 ? <p>No date changes here.</p> : null}
      <ul>
        {v.overrides.map((o) => (
          <li>
            <a href={`/app/hours/overrides/${o.id}`}>
              {o.localDate}, {o.startLocal} to {o.endLocal} {o.zone}
            </a>
            , {o.kind}
          </li>
        ))}
      </ul>
      <Pages {...v.overridePages} />
      <h2>New weekly hours</h2>
      <PostForm action="/app/hours/rules" csrf={v.csrf} submit="Add hours">
        <RuleFields form={v.ruleForm ?? { values: { weekday: "1", tz: v.tz }, errors: {} }} />
      </PostForm>
      <h2>New date change</h2>
      <PostForm action="/app/hours/overrides" csrf={v.csrf} submit="Add date change">
        <OverrideFields form={v.overrideForm ?? { values: {}, errors: {} }} zone={v.tz} />
      </PostForm>
    </>,
  );
}
