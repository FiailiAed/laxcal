// Copyright 1822 LACROSSE LLC
// The session type and location form fields, shared by the create and edit forms.
import { Field } from "../components/field.tsx";
import { Select } from "../components/select.tsx";
import { type FormState, short } from "./app-parts.tsx";

export type LocationOption = { id: string; name: string };

export const NEW_SESSION_TYPE = {
  name: "",
  slug: "",
  minutes: "60",
  price: "0",
  capacity: "1",
  location_id: "",
  buffer_before_min: "0",
  buffer_after_min: "0",
  min_notice_hours: "12",
  max_days_ahead: "60",
};

const SESSION_FIELDS: [name: string, label: string, hint?: string][] = [
  ["name", "Name"],
  ["slug", "Link name", "Lower-case letters, digits and hyphens."],
  ["minutes", "Minutes", "A multiple of 15, from 15 to 480."],
  ["price", "Price (USD)", "0 is free."],
  ["capacity", "Places", "1 to 100."],
  ["buffer_before_min", "Minutes kept free before", "0 to 120, in steps of 5."],
  ["buffer_after_min", "Minutes kept free after", "0 to 120, in steps of 5."],
  ["min_notice_hours", "Notice needed (hours)", "0 to 720."],
  ["max_days_ahead", "Days bookable ahead", "1 to 365."],
];

export function SessionTypeFields(props: { form: FormState; locations: LocationOption[] }) {
  const { values, errors } = props.form;
  return (
    <>
      {SESSION_FIELDS.map(([name, label, hint]) => (
        <Field
          id={`st-${name}`}
          name={name}
          label={label}
          hint={hint}
          value={values[name]}
          error={errors[name]}
          required
        />
      ))}
      <Select
        id="st-location_id"
        name="location_id"
        label="Location"
        value={values.location_id}
        error={errors.location_id}
        options={[
          { value: "", label: "None" },
          ...props.locations.map((l) => ({ value: l.id, label: short(l.name) })),
        ]}
      />
    </>
  );
}

export function LocationFields({ form }: { form: FormState }) {
  return (
    <>
      <Field
        id="loc-name"
        name="name"
        label="Location name"
        value={form.values.name}
        error={form.errors.name}
        required
      />
      <Field
        id="loc-address"
        name="address"
        label="Address (optional)"
        value={form.values.address}
        error={form.errors.address}
      />
    </>
  );
}
