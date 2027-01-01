// Copyright 1822 LACROSSE LLC
// GET /app/hours/rules/:id: edit or end one weekly rule (AC-5.1).
import { PostForm } from "../components/post-form.tsx";
import { RuleFields } from "./app-hours-forms.tsx";
import { appPage, FormNotice, type FormState } from "./app-parts.tsx";

export function appRuleEditPage(
  nonce: string,
  v: { csrf: string; id: string; zone: string; form: FormState; rejected?: boolean },
): string {
  return appPage(
    nonce,
    "Edit weekly hours",
    <>
      {v.rejected ? <FormNotice form={v.form} /> : null}
      <p>Times are in {v.zone}.</p>
      <PostForm action={`/app/hours/rules/${v.id}`} csrf={v.csrf} submit="Save">
        <RuleFields form={v.form} />
      </PostForm>
      <h2>End</h2>
      <p>Ending stops these hours from today. Hours that have not started yet are deleted.</p>
      <PostForm action={`/app/hours/rules/${v.id}/end`} csrf={v.csrf} submit="End these hours" />
    </>,
  );
}
