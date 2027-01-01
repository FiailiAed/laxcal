# Reference page

A design reference only. It is not part of the app. Nothing in `src/` loads it, no Worker serves it,
and no deploy uploads it.

- `landing-laxcal.html`: a landing page idea for LAXCAL. It describes some features that are not
  built yet.
- `logos/`: the original logo files. The page already has them embedded.

Download the page and open it in a browser. It is a single file with its styles, script and logos
inside, so it works offline.

Before using it for real:

- It is far over the 14,000 byte page limit in `PLAN.md` and needs JavaScript for its logos and
  motion. Rebuild it in `src/`; do not copy it in.
- The Google, Apple, Microsoft and Stripe names and logos belong to their owners.
- Layout and motion are adapted from the T3 Code marketing site (MIT). The notice is inside the page
  and has to stay there.

`biome.json` skips this folder, because the page contains bundled third-party code.
