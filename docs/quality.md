# Quality bars

The marketing site, the docs and the dashboard are held to four bars: accessibility, translation,
dark mode and performance. Each is checked by a test that runs in CI on every push to `main`, and
each can be run on its own machine with one command. This page states the bars and how to check
them (#130).

| Bar | Held by | Runs in CI |
|---|---|---|
| WCAG 2.1 A and AA on every page | `tests/a11y/pages.test.ts` | `test` job |
| English and German, nothing left untranslated | `tests/i18n/locales.test.ts` | `test` job |
| Every colour right in light and dark mode | `tests/unit/dark-mode.test.ts` | `test` job |
| JavaScript budget per route | `tests/perf/budgets.test.ts` | `test` and `performance` jobs |
| Web vitals on a mid-range phone | `tests/perf/budgets.test.ts` with `PERF_LIGHTHOUSE=1` | `performance` job |

## Accessibility

Every page under `resources/views` (marketing, legal, auth, dashboard and admin) is rendered and
audited against WCAG 2.1 levels A and AA: labels, accessible names, alt text, landmarks, heading
order, unique ids, the title and the document language. A new page is audited from the moment it
exists. Rendering is strict, so a server script that throws fails the test instead of leaving an
empty page that passes.

```bash
env DB_DATABASE_PATH=database/agent-settings.sqlite bun test --isolate ./tests/a11y/pages.test.ts
```

The page audits wait on three upstream fixes that are merged but not yet released: stx 478c9e4
(the theme toggle's name in server HTML), Stacks 974e368 (server-rendered names on the dashboard
fields) and Stacks fd18ed01 (the audit skipping cloaked templates). Until a release past
`@stacksjs/components` 0.2.1020 and `@stacksjs/testing` and `@stacksjs/defaults` 0.75.800 is
installed, the audits are skipped. buddy-bot's bump turns them on.

Automated audits do not cover everything. Before a release, also do the demo, signup, key creation
and billing flows with the keyboard alone and with one screen reader (VoiceOver or NVDA). File what
you find in the repository that owns it: the combobox in stx, the autocomplete in ts-maps, the rest
here.

## Translation

Every user-facing string lives in `locales/en.yml` and `locales/de.yml`. Views read strings
through `translator()` in `app/Support/i18n.ts`, which also formats numbers, money, country names
and sorting for the request's locale. The locale comes from the URL (`/de/…`), and the switcher in
the site header moves between the two. The test checks:

- both files have the same keys;
- every `{placeholder}` survives translation;
- every key the code uses exists;
- the German home and pricing pages have no English left, in their text or in the names a screen
  reader reads (`aria-label`, `title`, `alt`, `placeholder`);
- the German coverage pages show the release's counts, dates and country names in German
  (`tests/feature/coverage-page.test.ts`, which has a release to render).

The coverage pages render the coverage report, and what the report says in words (a country's
known gaps, a region's note, a source's name and credit line) is the API's data: it shows as the
report gives it, in English. Credit lines are worded by the licensors and are never translated.

Sentences with inline markup (a `<code>`, a link) use `tr.rich(key, html)`: the translation is
escaped, and each `{name}` is replaced by markup the view builds, so a translator moves the link
without touching HTML. The pricing calculator writes a few words in the browser; the view passes
those and the locale's `Intl` tag through the client payload.

stx components that write words of their own take them as props. The page passes them all, but a
prop newer than the installed stx release is ignored and its English default shows. The check
reads the installed components and skips those strings until the release that takes them is
installed: the pricing table's `labels` (stx 34957ec4808) and the theme toggle's `label` and
`themeLabel` (stx 478c9e4, b0c1f05e372).

```bash
env DB_DATABASE_PATH=database/agent-settings.sqlite bun test --isolate ./tests/i18n/locales.test.ts
```

The home page, the pricing page, the coverage pages, and the layout, header and footer every
marketing page shares are translated. The rest are written in English only for now and say so:
a page declares `englishOnly`, and on another locale the layout puts "Diese Seite gibt es nur auf
Englisch." above the content and marks the content `lang="en"`, so a screen reader reads it in
English. That covers the comparison pages (dated, sourced claims about other companies), the legal
documents (the English text is the one in force), the blog, the changelog, security, data sources,
the CLI connect page, and the sign-in, sign-up and password pages, which are the framework's and wait on
stacksjs/stacks#3661. A page on the marketing layout that neither translates nor declares
`englishOnly` fails the test. Further pages are being moved over one at a time.

## Dark mode

Every colour comes from a token in `resources/assets/styles/tokens.css`, which defines it once for
light and once for dark. Views use the ts-css utilities that point at those tokens (`bg-panel`,
`text-fg-muted`, `bg-danger-soft`, `text-accent-ink`). The test holds that:

- every token has a light and a dark value;
- the contrast pairs the token file promises meet WCAG AA in both modes: body text on every
  background, `*-ink` on `*-solid`, `*-soft-ink` on `*-soft`, and control borders at 3:1;
- a fixed palette colour in a view (`text-red-700`) has a `dark:` partner, or appears in the test's
  short list of colours that must not change, each listed with its reason;
- every `bg-*` utility names a real token (an unknown one, such as `bg-canvas` was, draws
  nothing);
- both maps draw the dark basemap when the page is dark, and switch when the visitor does.

```bash
env DB_DATABASE_PATH=database/agent-settings.sqlite bun test --isolate ./tests/unit/dark-mode.test.ts
```

## Performance

The budgets are measured on what the production servers send. The test starts the site and the
API itself with `NODE_ENV=production`, on free ports, as `config/cloud.ts` runs them, unless
`PERF_BASE_URL` names a site that is already running. They use the suite's own throwaway database,
which the test migrates first. `NODE_ENV=production` also makes Bun read `.env.production`. Without
that file's private key every value in it stays encrypted and unused, and the test refuses to start
where the key is available. The servers run as `APP_ENV=staging`, a deployed environment that isn't
production. The `.env` a checkout or CI job has says `development`, and the stx server treats either
variable naming a development environment as development. It would then serve the development page,
with the hot-reload client and unfingerprinted assets, instead of the page a visitor receives.

**JavaScript per route.** For each public route and each dashboard page, the test fetches every script the page loads and
gzips it, as a browser with an empty cache would receive it. It reports two numbers: the script
that blocks the first paint (a classic `<script src>` in the head) and the total. The stx runtime,
65 KB, is the floor on every page. Each budget is set about 10 per cent over the route's measured
weight, so any growth is a deliberate choice.

| Routes | Blocking | Total |
|---|---|---|
| Marketing, legal, coverage | 72 KB | 110 KB |
| Sign in, register, password reset | 77 KB | 117 KB |
| Dashboard pages | 76 KB | 131 KB |
| Dashboard overview | 86 KB | 140 KB |
| API keys | 85 KB | 143 KB |
| Usage | 92 KB | 150 KB |
| Playground | 80 KB | 145 KB |

For the dashboard, the test registers a member through the real sign-up form and weighs each page
with that session.

Import stx composables from their own module (`@stacksjs/stx/composables/use-keyboard`), not from
the barrel. A page's module registry serves an imported module whole, and the barrel added 38 KB of
blocking script to every dashboard page (stacksjs/stx#2333).

The playground's map follows the page's state, so it can't be a deferred island. It is meant to
load ts-maps with `await import('ts-maps')` once the page is up, which stx c1962bc39af serves as a
separate file (stacksjs/stx#2332). stx 0.2.1020 and earlier leave that call unbundled, so until a
later release is installed the map imports ts-maps statically. While it does, the playground is held
to 395 KB blocking and 460 KB in total.

The coverage map is a `client="visible"` island, so ts-maps (288 KB) loads when the map scrolls
into view. stx 38194788653 makes that work. Until a release with that change is installed, the
coverage page still loads ts-maps in the head and has a higher budget of 390 KB blocking and 425 KB
in total.

**Web vitals.** With `PERF_LIGHTHOUSE=1` the test runs Lighthouse's mobile profile (a mid-range
phone on a throttled connection) on every public route above, and on one dashboard page of each
kind: billing (the shell alone), the overview (charts), API keys (a table), profile settings (a form)
and the playground (the map). The dashboard pages are audited signed in: the test starts Chrome
with the member's session cookie and points Lighthouse at it. Each route must stay under these bars:

| Metric | Bar |
|---|---|
| Largest contentful paint | 2.5 s |
| Total blocking time (the lab measure of interaction latency) | 200 ms |
| Cumulative layout shift | 0.1 |

Five pages are over a bar for a reason fixed upstream. Until the release with the fix is installed,
each is held to its CI measurement plus about 10 per cent, so it can't get worse. Each hold lifts
on its own once the upgrade is installed (`HELD_VITALS` in the test):

| Page | Held to | Fixed by |
|---|---|---|
| `/` | TBT 1.7 s | stx c95d1a5b72a: color mode no longer forces a layout on load |
| `/coverage` | LCP 3.5 s | stx 38194788653: the map's modules load with the island |
| `/login`, `/register` | CLS 1 and 0.16 | stacks e9a232713e: the forms render complete from the server, reaching the app with `buddy upgrade` |
| `/dashboard/playground` | LCP 4 s | stx c1962bc39af, then the map's switch to `import()` |

```bash
bun test ./tests/perf/budgets.test.ts
```

```bash
PERF_LIGHTHOUSE=1 bun test ./tests/perf/budgets.test.ts
```

Lighthouse needs Chrome or Chromium. The helper finds an installed copy, or uses `CHROME_PATH`.
Reports go to `storage/framework/testing/lighthouse/`; CI keeps them as the `lighthouse` artifact.
With `PERF_TRACES=1`, each load's trace and screenshots are kept beside its report. That shows what
a slow page spends its time on. Run the CI workflow by hand with **traces** ticked to get them from
the runner.

With `PERF_PROFILE=/pricing,/dashboard`, the test records a CPU profile of each named route's load,
with the CPU slowed four times as in Lighthouse's mobile profile, and saves it beside the reports.
A trace shows how long a task ran; the `.cpuprofile` shows which functions ran in it. Open it in
Chrome's Performance panel. Dashboard routes load signed in. A manual CI run takes the routes in
its `profile` input.

## In CI

`.github/workflows/ci.yml` runs the accessibility, translation, dark-mode and JavaScript checks in
the `test` job. The `performance` job starts the production servers and runs the budgets with
Lighthouse. A failing check turns the commit on `main` red and notifies its author.
