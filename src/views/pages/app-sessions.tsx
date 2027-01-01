// Copyright 1822 LACROSSE LLC
// GET /app/sessions: session types and locations, each with a create form (AC-5.1).
import { PostForm } from "../components/post-form.tsx";
import { appPage, FormNotice, type FormState, type PageInfo, Pages, short } from "./app-parts.tsx";
import {
  LocationFields,
  type LocationOption,
  NEW_SESSION_TYPE,
  SessionTypeFields,
} from "./app-session-forms.tsx";

export type SessionRow = {
  id: string;
  name: string;
  minutes: number;
  priceCents: number;
  capacity: number;
  locationName: string | null;
  active: number;
};

export const price = (cents: number) => (cents === 0 ? "Free" : `$${(cents / 100).toFixed(2)}`);

export type SessionsView = {
  csrf: string;
  sessionTypes: SessionRow[];
  sessionPages: PageInfo;
  /** Every location (the create form offers all of them). */
  locations: LocationOption[];
  /** The page of `locations` to list. */
  listedLocations: LocationOption[];
  locationPages: PageInfo;
  sessionForm?: FormState;
  locationForm?: FormState;
};

export function appSessionsPage(nonce: string, v: SessionsView): string {
  return appPage(
    nonce,
    "Session types",
    <>
      <FormNotice form={v.sessionForm ?? v.locationForm} />
      {v.sessionTypes.length === 0 ? <p>No session types here yet.</p> : null}
      <ul>
        {v.sessionTypes.map((s) => (
          <li>
            <a href={`/app/sessions/${s.id}`}>{short(s.name)}</a>
            <br />
            {[
              `${s.minutes} min`,
              price(s.priceCents),
              `places: ${s.capacity}`,
              s.locationName ? short(s.locationName) : null,
              s.active ? "Active" : "Inactive",
            ]
              .filter(Boolean)
              .join(", ")}
          </li>
        ))}
      </ul>
      <Pages {...v.sessionPages} />
      <h2>New session type</h2>
      <PostForm action="/app/sessions" csrf={v.csrf} submit="Add session type">
        <SessionTypeFields
          form={v.sessionForm ?? { values: NEW_SESSION_TYPE, errors: {} }}
          locations={v.locations}
        />
      </PostForm>
      <h2>Locations</h2>
      {v.listedLocations.length === 0 ? <p>No locations here yet.</p> : null}
      <ul>
        {v.listedLocations.map((l) => (
          <li>
            <a href={`/app/locations/${l.id}`}>{short(l.name)}</a>
          </li>
        ))}
      </ul>
      <Pages {...v.locationPages} />
      <h2>New location</h2>
      <PostForm action="/app/locations" csrf={v.csrf} submit="Add location">
        <LocationFields form={v.locationForm ?? { values: {}, errors: {} }} />
      </PostForm>
    </>,
  );
}
