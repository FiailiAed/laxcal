// Copyright 1822 LACROSSE LLC
// GET /app/locations/:id: edit or delete one location (AC-5.1).
import { PostForm } from "../components/post-form.tsx";
import { appPage, FormNotice, type FormState } from "./app-parts.tsx";
import { LocationFields } from "./app-session-forms.tsx";

export function appLocationEditPage(
  nonce: string,
  v: { csrf: string; id: string; form: FormState; rejected?: boolean },
): string {
  return appPage(
    nonce,
    "Edit location",
    <>
      {v.rejected ? <FormNotice form={v.form} /> : null}
      <PostForm action={`/app/locations/${v.id}`} csrf={v.csrf} submit="Save">
        <LocationFields form={v.form} />
      </PostForm>
      <h2>Delete</h2>
      <p>Only a location that no session type uses can be deleted.</p>
      <PostForm action={`/app/locations/${v.id}/delete`} csrf={v.csrf} submit="Delete location" />
    </>,
  );
}
