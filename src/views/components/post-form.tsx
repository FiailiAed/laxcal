// Copyright 1822 LACROSSE LLC
// A POST form with the session's CSRF token (P5).
import type { Child } from "hono/jsx";

export function PostForm(props: {
  action: string;
  csrf: string;
  submit: string;
  children?: Child;
}) {
  return (
    <form method="post" action={props.action}>
      <input type="hidden" name="_csrf" value={props.csrf} />
      {props.children}
      <button type="submit">{props.submit}</button>
    </form>
  );
}
