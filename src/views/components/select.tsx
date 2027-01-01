// Copyright 1822 LACROSSE LLC
export type SelectProps = {
  /** Unique on the page; ties the label and error to the control. */
  id: string;
  name: string;
  label: string;
  options: { value: string; label: string }[];
  value?: string;
  error?: string;
};

export function Select({ id, name, label, options, value, error }: SelectProps) {
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div class="field">
      <label for={id}>{label}</label>
      <select
        id={id}
        name={name}
        aria-describedby={errorId}
        aria-invalid={error ? "true" : undefined}
      >
        {options.map((o) => (
          <option value={o.value} selected={o.value === value}>
            {o.label}
          </option>
        ))}
      </select>
      {error ? (
        <p class="error" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
