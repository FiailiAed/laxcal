// Copyright 1822 LACROSSE LLC
// POST /auth/logout with the session's CSRF token (P5).
export function SignOut({ csrf }: { csrf: string }) {
  return (
    <form method="post" action="/auth/logout">
      <input type="hidden" name="_csrf" value={csrf} />
      <button type="submit">Sign out</button>
    </form>
  );
}
