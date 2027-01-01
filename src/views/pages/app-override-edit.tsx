// Copyright 1822 LACROSSE LLC
// GET /app/hours/overrides/:id: edit or delete one date change (AC-5.1).
import { PostForm } from "../components/post-form.tsx";
import { OverrideFields } from "./app-hours-forms.tsx";
import { appPage, FormNotice, type FormState } from "./app-parts.tsx";

export function appOverrideEditPage(
  nonce: string,
  v: { csrf: string; id: string; zone: string; form: FormState; rejected?: boolean },
): string {
  return appPage(
    nonce,
    "Edit date change",
    <>
      {v.rejected ? <FormNotice form={v.form} /> : null}
      <PostForm action={`/app/hours/overrides/${v.id}`} csrf={v.csrf} submit="Save">
        <OverrideFields form={v.form} zone={v.zone} />
      </PostForm>
      <h2>Delete</h2>
      <PostForm
        action={`/app/hours/overrides/${v.id}/delete`}
        csrf={v.csrf}
        submit="Delete date change"
      />
    </>,
  );
}
