// Copyright 1822 LACROSSE LLC
export type ButtonProps = {
  label: string;
  type?: "submit" | "button" | "reset";
  name?: string;
  value?: string;
};

export function Button({ label, type = "submit", name, value }: ButtonProps) {
  return (
    <button type={type} name={name} value={value}>
      {label}
    </button>
  );
}
