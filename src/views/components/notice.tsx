// Copyright 1822 LACROSSE LLC
export type NoticeProps = { message: string; kind?: "info" | "error" };

export function Notice({ message, kind = "info" }: NoticeProps) {
  return (
    <p class="notice" role={kind === "error" ? "alert" : "status"}>
      {message}
    </p>
  );
}
