// Copyright 1822 LACROSSE LLC
// The weekly rule and date override form fields, shared by the create and edit forms.
import { Field } from "../components/field.tsx";
import { Select } from "../components/select.tsx";
import type { FormState } from "./app-parts.tsx";

export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

function TimeFields({ prefix, form }: { prefix: string; form: FormState }) {
  return (
    <>
      <Field
        id={`${prefix}-start`}
        name="start"
        label="Start"
        type="time"
        value={form.values.start}
        error={form.errors.start}
        required
      />
      <Field
        id={`${prefix}-end`}
        name="end"
        label="End"
        type="time"
        value={form.values.end}
        error={form.errors.end}
        required
      />
    </>
  );
}

export function RuleFields({ form }: { form: FormState }) {
  const { values, errors } = form;
  return (
    <>
      <Select
        id="rule-weekday"
        name="weekday"
        label="Day"
        value={values.weekday}
        error={errors.weekday}
        options={WEEKDAYS.map((label, i) => ({ value: String(i), label }))}
      />
      <TimeFields prefix="rule" form={form} />
      <Field
        id="rule-tz"
        name="tz"
        label="Time zone"
        value={values.tz}
        error={errors.tz}
        required
      />
      <Field
        id="rule-valid_from"
        name="valid_from"
        label="First day (optional)"
        type="date"
        value={values.valid_from}
        error={errors.valid_from}
      />
      <Field
        id="rule-valid_to"
        name="valid_to"
        label="Last day (optional)"
        type="date"
        value={values.valid_to}
        error={errors.valid_to}
      />
    </>
  );
}

export function OverrideFields({ form, zone }: { form: FormState; zone: string }) {
  return (
    <>
      <Field
        id="ovr-date"
        name="date"
        label="Date"
        type="date"
        value={form.values.date}
        error={form.errors.date}
        required
      />
      <p class="hint">Times are in {zone}.</p>
      <TimeFields prefix="ovr" form={form} />
      <Select
        id="ovr-kind"
        name="kind"
        label="Change"
        value={form.values.kind}
        error={form.errors.kind}
        options={[
          { value: "closed", label: "Closed (time off)" },
          { value: "open", label: "Open (extra time)" },
        ]}
      />
    </>
  );
}
