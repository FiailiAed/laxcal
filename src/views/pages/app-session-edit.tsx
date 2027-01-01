// Copyright 1822 LACROSSE LLC
// GET /app/sessions/:id: edit, activate and deactivate one session type (AC-5.1, AC-5.2).
import { Notice } from "../components/notice.tsx";
import { PostForm } from "../components/post-form.tsx";
import { appPage, FormNotice, type FormState } from "./app-parts.tsx";
import { type LocationOption, SessionTypeFields } from "./app-session-forms.tsx";

export type SessionEditView = {
  csrf: string;
  id: string;
  active: number;
  /** Why it cannot be active, or null (AC-5.2). */
  blocked: string | null;
  /** The stored values, or what was submitted. */
  form: FormState;
  rejected?: boolean;
  locations: LocationOption[];
};

export function appSessionEditPage(nonce: string, v: SessionEditView): string {
  return appPage(
    nonce,
    "Edit session type",
    <>
      {v.rejected ? <FormNotice form={v.form} /> : null}
      {v.blocked && !v.form.message ? <Notice message={v.blocked} /> : null}
      <PostForm action={`/app/sessions/${v.id}`} csrf={v.csrf} submit="Save">
        <SessionTypeFields form={v.form} locations={v.locations} />
      </PostForm>
      <h2>{v.active ? "Active" : "Inactive"}</h2>
      <p>{v.active ? "People can book this." : "People cannot book this."}</p>
      <PostForm
        action={`/app/sessions/${v.id}/active`}
        csrf={v.csrf}
        submit={v.active ? "Deactivate" : "Activate"}
      >
        <input type="hidden" name="active" value={v.active ? "0" : "1"} />
      </PostForm>
    </>,
  );
}
