// Copyright 1822 LACROSSE LLC
export type FieldProps = {
  /** Unique on the page; ties the label, hint and error to the input. */
  id: string;
  name: string;
  label: string;
  type?: "text" | "email" | "tel" | "number" | "time" | "date" | "color";
  value?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  autocomplete?: string;
};

export function Field(props: FieldProps) {
  const { id, name, label, type = "text", value, hint, error, required, autocomplete } = props;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div class="field">
      <label for={id}>{label}</label>
      {hint ? (
        <p class="hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      <input
        id={id}
        name={name}
        type={type}
        value={value}
        required={required}
        autocomplete={autocomplete}
        aria-describedby={describedBy}
        aria-invalid={error ? "true" : undefined}
      />
      {error ? (
        <p class="error" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
