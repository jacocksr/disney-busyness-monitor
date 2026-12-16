# Disney World Park Pulse

### Live wait times, historical patterns, weather, and ride-closure context for Walt Disney World.

Disney World Park Pulse is an independent dashboard for exploring reported attraction wait times and operating conditions across all four Walt Disney World theme parks.

The project brings current waits, comparisons with historical patterns, park hours, weather, special-event information, and recorded ride interruptions into one responsive interface.

Its goal is straightforward: help visitors understand what is happening now, how it compares with recorded history, and what deserves a closer look before choosing their next attraction or park.

> Posted waits and operating statuses are third-party observations, not guarantees. Park Pulse is not affiliated with or endorsed by Disney.

---

## Explore the dashboard

The dashboard covers:

| Park | Internal key |
|---|---|
| Magic Kingdom | `magic_kingdom` |
| EPCOT | `epcot` |
| Disney’s Hollywood Studios | `hollywood_studios` |
| Disney’s Animal Kingdom | `animal_kingdom` |

Use the park icons to switch the selected park across the dashboard. Expand the wait-time, weather, event, and closure sections for additional context.

The frontend is a static, multi-file website served from `public/`: [`public/index.html`](public/index.html) defines the page structure and loads the JavaScript in [`public/assets/js/`](public/assets/js/) and the stylesheets in [`public/assets/css/`](public/assets/css/). Park images are in [`public/images/`](public/images/). No frontend build step is required.

### Current release

Releases are merged into `main` through pull requests. PR #2 (multi-file frontend, October 19, 2026) through PR #6 (October 22, 2026) delivered the monthly history calendar (PR #3), card score animation (PR #4) and the Animations preference and park-icon effects (PR #5). Later work added the park-card expansion and artwork (PR #17), the redesigned score gauge (PR #20), and card art, styling and cleanup (PR #21).

The December 2026 update (PR #22) adds special-event badges and an **All parks** view to the history calendar, and removes leftover code from the cleanup (the old `body::before` star specks, the pre-redesign gauge code in `effects.js`, and an unused gauge selector).

The site was moved into `public/` on November 22, 2026 (commit `24d3293`) for Cloudflare Workers static assets; [`wrangler.jsonc`](wrangler.jsonc) points the assets directory at `./public`. The frontend now has 17 scripts and 11 stylesheets under `public/assets/`; see the [architecture](docs/ARCHITECTURE.md) and [changelog](docs/CHANGELOG.md) for older stages. Create a fresh task branch from `main` for future site revisions.

---

## Contents

- [Features](#features)
- [How to read the data](#how-to-read-the-data)
- [Project continuity](#project-continuity)
- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [API integration](#api-integration)
- [Run the frontend locally](#run-the-frontend-locally)
- [Deployment and configuration](#deployment-and-configuration)
- [Data quality and limitations](#data-quality-and-limitations)
- [Development and validation](#development-and-validation)
- [Roadmap](#roadmap)
- [Data sources and acknowledgments](#data-sources-and-acknowledgments)
- [Contributing](#contributing)
- [License and affiliation](#license-and-affiliation)

---

## Features

### Park overview cards

Each park card provides a compact overview of the available operating picture:

- Reported general operating hours.
- Early Entry information before general opening.
- A wait-based crowd-score indicator.
- Average and longest qualifying posted waits.
- Comparison with the available historical baseline.
- Temporary-closure and refurbishment context.
- A condensed current-weather display.
- Expandable event and festival information.

The wait-time area opens a larger park-wide trend chart. Weather and event controls reveal their own details without requiring visitors to leave the dashboard.

### Searchable attraction waits

The attraction table supports searching and sorting, with attraction and land information alongside reported wait times or operating status.

Individual attraction details include available wait-history charts and summary statistics.

Special or scheduled experiences are handled separately from standard ride downtime so that experiences with limited schedules do not automatically inflate temporary-closure counts.

### Observed versus typical wait trends

Park-wide charts compare today’s recorded positive waits with available historical weekday/hour patterns.

The charts are intended to answer questions such as:

- Are reported waits higher or lower than the available baseline?
- Which parts of the day have been busier?
- How much observation coverage supports a comparison?

Historical averages are context—not forecasts or promises about the next hour.

### Trends: Today and History

- **Today:** the hourly ride-wait heatmap, with mobile scrolling and closure context.
- **History:** a monthly calendar with park-average or qualifying-attraction selection, bounded month navigation, park synchronization, special-event badges and an **All parks** switch (see the next section).

Calendar colors are stable absolute average-minute bands across months, not attendance, crowd-score tiers, predictions or a typical-relative ranking. Cells display whole minutes while calculations keep their precision. Today is partial; a dash means no qualifying summary, not zero waits. Future dates are not forecasts.

Selecting a park date opens a queue-style attraction list with search and sorting. Selecting an attraction and date opens the standard ride-history modal and closure-aware graph for that exact date. Summary-only dates keep their date and summary values; the interface never silently substitutes today.

The dated Last Seven Days and weekday-pattern views remain in a secondary disclosure. Months are fetched on demand and reused across park and attraction changes; there is no five-minute monthly-history polling loop.

### History calendar: event badges and All parks

- **Special-event badges:** a seasonal icon in the top-right of a day cell marks a ticketed party or after-hours night for the selected park (🎃 August–October, 🎄 November–December, ✨ otherwise). The schedule feed labels every such night "Special Ticketed Event", so the icon comes from the date. Early Entry, Extended Evening and festivals included with admission (such as Food & Wine) are not badged. The queue Worker records events and returns them as `special_events` in the monthly calendar response; earlier months were backfilled from the ThemeParks.wiki schedule.
- **All parks switch:** an On/Off switch, styled like the Animations switch, beside **Refresh history**. When on, each day shows the equal-weight average of the four park averages, in the same absolute minute bands. A day with fewer than four parks of data is marked (for example "3 of 4 parks"), and today stays "partial". Tapping a day lists the four park averages. Event badges are hidden in this view because an event belongs to one park.
- **Explore dropdown with All parks on:** the dropdown stays in place and lists "All parks average" followed by every qualifying attraction grouped by park. Choosing an attraction shows its daily averages for the month; tapping a day shows its average and peak with a **View graph** button that opens the standard ride-history graph. Turning the switch off, or choosing a park icon, restores the normal park dropdown and calendar.

This behavior lives in [`public/assets/js/special-events.js`](public/assets/js/special-events.js) and [`public/assets/css/special-events.css`](public/assets/css/special-events.css). The calendar in `history.js` owns the month request and cache. Both features render from that same validated response.

### Compare park days

**Park waits** appears after comparing with no favorites. Each row shows typical morning, midday and evening waits for the chosen weekday, including when looking back at past dates. These use the Trends hourly summary. Only positive hourly averages meeting the feed’s reliability threshold qualify. Hours are weighted by sample count within each standard attraction, then attractions are weighted equally. Each period requires at least three attractions. Teal marks the lowest wait when all periods are available and the spread is at least three minutes.

**Park Hopper preview** appears when comparing different parks. Without favorites it compares typical waits for one ride per park. Add favorites in both parks for a personalized plan. Turn it on to compare both orders for a pair of parks on one date. Select a second stop at midday or in the evening. The plan sums each favorite once in its assigned time window and checks the reverse order using the same rides. Differences under three minutes count as similar. Both windows need coverage for every favorite. Travel, admission, operating hours and whether the rides will fit in the window are outside this estimate. The preview uses the same recorded and estimated periods as the ride rows, with no additional AI requests. Date and pair choices here are local to the preview.

**Single Day** compares two to four parks on one shared date. Tap park cards to include or remove parks. Older links with different dates retain the original editor. The previous layouts are available with `?layout=compact#/compare` and `?layout=classic#/compare`.

Without favorites, the shared date comparison ranks parks by percentage change from their own median daily waits. A lead under five percentage points counts as similar. Each baseline uses at least 21 observed days from the 56 days before the first included date or today, whichever is earlier. A smaller ride lineup carries no automatic advantage or penalty. The cards still show unadjusted posted waits and the number of rides tracked (rounded average on forecast dates).

**Multiple Days** shows park-wide averages for one to four parks over a span of 2–14 consecutive days. Tap dates to skip or restore them, keeping at least two. Tap a heatmap cell to see daily coverage, typical weekday periods, priority ride waits and available schedule information. Future cells require four matching weekdays from the last eight weeks. The same future weekday uses the same history across weeks. When comparing multiple parks, turn on Park Hopper in a cell’s details. The date and selected park stay fixed while you choose a partner park and time window. Both visit orders are compared. Selecting favorites at only one stop gives a labeled park-wide preview. Exploring routes leaves the suggested trip and share link unchanged. Share links preserve the parks, range, skipped dates and favorites.

**Suggested park days** minimizes the sum of relative wait changes over distinct park visits. It fills as many dates as there are parks or available days, whichever is smaller. A park with favorites uses the mean of those rides’ daily estimates against the mean of their historical medians. Other parks use park averages. The plan identifies exact ties and withholds suggestions for mixed, partial or insufficient data. Tap a stop to check that park’s lowest dates. Hours and events are informational. Verify admission and opening times separately.

**Evening coverage** starts at 5 pm Eastern. Park tables require two consecutive reliable hours with at least three rides per hour. Each ride needs two qualifying hours and at least half its average midday sample count per hour. Confirmed regular closing times cap coverage. Only evenings with at least three qualifying hours can earn the park table highlight. Individual ride evening estimates need readings spanning at least an hour.

Selecting a ride adds it immediately. Tap a ride row to compare Morning (before 11 am), Midday (11 am to 5 pm) and Evening (5 pm onward) in Eastern time. Each period needs three positive readings from the selected day. Future estimates take the median of those period averages from at least four matching weekdays in the last eight weeks. A dash means insufficient coverage. The breakdown loads on demand from the shared History cache. The shortest period is highlighted when all three have coverage and the spread is at least three minutes. Recorded dates show their own positive standby-wait summaries. Future dates use the median of available same-weekday summaries from the last eight weeks. A recommendation requires all options to have comparable data, with at least four samples per future date and any priority ride. A warning appears when evidence is insufficient. Choose up to 20 favorites before or after comparing, with at least one per park. The lowest mean wait per selected ride wins if it leads the runner-up by at least three minutes. Each ride has equal weight within its park. Repeated parks reuse the same favorites. Legacy links with separate dates compare park-wide averages when no rides are selected. **Reset** restores the default dates and clears priority rides. **Share** opens the native share menu or falls back to copying the comparison URL. Opening a link recalculates the evidence from the available archive. The **How Compare works** button in the header explains what goes into a recommendation.

The planner uses the same cached monthly calendar data as History. It shows dated schedule details when supplied and identifies missing or partial observations. The browser calculates comparisons locally and uses the existing History API.

### What should I ride next?

Attractions considers open standby rides with positive waits reported within 20 minutes during regular hours. With no favorites, search narrows the choices. With favorites, the recommendation looks across the park. Known film screenings stay available by explicit search or favorite selection.

The ranking starts with posted minutes. A saved ride receives a 12-point preference. If a wait is at least 10 minutes below the same weekday and hour’s average (three or more samples), 40% of that gap counts toward the ranking, capped at 12 points. These weights affect the order only. Visitors see actual posted minutes and a reason, plus an alternative when it offers a favorite, a wait at least five minutes shorter, or another meaningful dip.

The browser supplies the names, land, waits and comparisons. On the preview, Granite can phrase the lead suggestion in the selected voice using a placeholder and waits grouped into five-minute bands. Search text, ride names and IDs stay local. Invalid or repeated wording falls back to local, half-hourly variations.

### Pulse Insights in Compare and Overview

Choose **Settings → Pulse Insights personality** and drag the slider, tap a label or use the arrow keys to choose Direct, Friendly Guide, Pixie Dust, Dry Wit or Full Chaos. The browser saves the choice locally and updates the open comparison without another AI request. All voices share the same recommendation, evidence and time estimates. A close comparison can highlight the park-wide advantage or a priority ride worth checking. Park Hopper rotates its route and close-call commentary every half hour for all five voices, even when Pulse Insights is collapsed. The inline card and expanded explanation share the same wording. Refreshing it preserves the selected route, totals and ride breakdown without another model call.

**Waits by ride** in Park Hopper shows both routes side by side. Each stop adds one period average per selected ride. The calculation keeps full precision until it displays the totals and difference. Transfer time is excluded.

Open **Pulse Insights** below a comparison to see the average wait difference and, when comparing the same park, the estimated total difference for one visit to each priority ride. Cross-park comparisons use per-ride differences because the rides and list sizes may differ. The browser and [site Worker](src/index.js) share [the same analytics](public/assets/js/pulse-analytics.js). Today's partial data, mixed dates, and insufficient coverage receive local explanations. The card is collapsed by default. Opening it or changing the ride list while it is open requests an explanation when the data is sufficient.

On a shared day without favorites, the explanation uses the same relative wait ranking as the recommendation pill. The lowest average in minutes can belong to a different park. For trips, the explanation compares a suggested stop with the same park on other included dates. It can highlight a ride, a scheduling conflict, a backup date or an event. Park Hopper uses the selected date, parks and time windows locally, so changing the route or the voice updates the wording without an extra model call.

On Overview, expanding **Best Park Right Now** can request a short original line from Granite. Only the selected voice and a fixed situation (quiet, normal, busy, close or tied) are used in the prompt. The browser supplies the ranking, percentages, runner-up and hours. Delayed reports and single-park results stay local. For fresh comparisons the local line rotates every half hour, including on production. The preview varies the writing prompt on cache misses. If Granite repeats its previous line after a half hour, the browser keeps the rotating local line when storage is available. The browser shows a local explanation immediately and labels a generated line only after validation.

The `pp-update-park-pulse.jacocksr.workers.dev` preview permits same-origin POSTs to `/api/insights`. Compare accepts the original two to four park/date options or a planner grid of up to four parks over a fourteen-day span with optional ride IDs and `useAI: true`. The Worker loads history independently and asks Granite 4.0 H Micro to choose the most relevant supporting sentence for the calculated summary. Short detail codes keep generation times down. Both sides verify the selected text against the evidence. Timeouts, mismatches, invalid replies and unavailable services use the locally calculated explanation. The AI label appears only for validated model responses. Optional votes send a boolean to `/api/insights/feedback` for Worker logs.

The preview rate limiter permits six requests per minute per IP at each Cloudflare location, including feedback. Same-origin checks are not authentication. The prior optional private token still supports manual testing. Browser memory and Cloudflare edge caches reuse verified explanations until the next hour or half hour, keyed by facts and time window. Visible, expanded cards refresh in place. Hidden tabs catch up when they return. Compare varies the wording while preserving the calculated ranking and numbers. If the same model detail repeats on refresh and another verified fact is available, the browser uses that alternative with local attribution. Warnings about insufficient evidence remain stable. Compare has a three-second browser deadline. Attractions displays its local recommendation immediately and allows up to 7.5 seconds for optional wording in the background. Workers Free enforces the account's daily neuron allowance. The rate limiter is not an account-wide spending cap. Revisit usage controls before enabling additional hosts or changing plans.

Run `node --test tests/insights.test.mjs` (Node 24), `python tests/check_dashboard.py`, and `npx wrangler deploy --dry-run` to check the preview locally. Wrangler supplies the AI, rate-limit and assets bindings. The preview reads monthly history through a service binding to the existing `wdw-queue-probe` Worker. Static hosting gives the calculated experience.

### Ride-closure history

The Ride closures card separates the current reported operating picture from recorded historical interruptions.

Its collapsed view provides useful summary information before expansion. The expanded view supports:

- Today.
- This week, beginning Monday.
- Last seven days, including today.
- Park selection through the four park icons.
- Per-attraction interruption timelines.
- Links to the standard ride-history popup.
- Separate treatment of refurbishments and uncertain-start records.

Individual ride charts can show closure intervals as vertical shaded bands. Park-wide graphs group closure activity to avoid placing a separate annotation over every observation.

The park-wide chart's **Show Closures** checkbox controls marker visibility. A full-width **Ride interruptions today** disclosure provides access to readable details even when the markers are hidden. Its count is the number of distinct affected rides—not the number of dots, interruption episodes, or rides currently closed.

Tapping a marker opens the same panel filtered to that marker's hour and highlights the selection. **Show all today** clears the filter. Ride rows distinguish current reported status from historical interruption timing, expand multiple recorded interruptions, and link to ride-history charts.

The park-wide popup is bounded to the viewport, with a visible header and scrolling body. Main and nested interruption details expand and collapse smoothly, retain same-park/day state during re-renders, support keyboard focus restoration, and respect Reduced Motion. The interruption interface uses neutral interiors with red outer frames; current open/closed badges retain their semantic colors.

Missing observations are not treated as proof that an attraction was open or closed.

### Weather at a glance

The weather interface includes:

- Current reported conditions.
- Temperature and available feels-like information.
- Wind and humidity when available.
- Observation timestamps.
- Five compact hourly forecast snapshots.
- Expanded hourly forecast information.
- Weather-alert information when returned by the weather service.
- Delayed-data and unavailable-data states.

Weather observations may come from nearby stations rather than sensors inside each park. They should not be interpreted as precise measurements at every attraction.

### Event and festival information

Expandable event pills combine reported schedule hours with a maintained frontend catalog of verified event information.

The catalog distinguishes:

- Paid, separately ticketed events.
- Complimentary member events requiring eligibility and registration.
- Festivals included with regular park admission.
- Unidentified events with unconfirmed admission requirements.

Examples supported by the maintained catalog include Mickey’s Not-So-Scary Halloween Party, Mickey’s Very Merry Christmas Party, Disney Jollywood Nights, selected Disney Vacation Club Moonlight Magic dates, and EPCOT’s Food & Wine Festival.

Identification uses explicit park/date matches and available schedule information. A month or season alone is not sufficient to identify an event.

The expanded view keeps information concise and links to the official Disney page. Ticket inventory, registration availability, prices, and entertainment showtimes are not checked live by this catalog.

### Responsive presentation

The frontend includes:

- Light and dark themes.
- Saved theme and display-time preferences.
- Responsive park cards and tables.
- Mobile heatmap scrolling controls.
- Keyboard-accessible controls and visible focus states.
- Reduced-motion handling.
- Expandable information panels.
- Explicit loading, unavailable, and delayed-data messaging.

These are implemented interface features, not a claim of a completed accessibility certification.

---

## How to read the data

### Crowd score versus historical comparison

The crowd score and the comparison-to-typical message are different measures.

| Measure | What it represents |
|---|---|
| Crowd score | A normalized indicator derived from reported attraction waits |
| Comparison to typical | The current qualifying wait picture compared with an available historical baseline for the relevant time |
| Posted wait | The provider’s reported standby wait for an attraction |
| Operating status | Whether the provider currently reports the attraction as open |

The crowd score is not a direct measurement of attendance, pedestrian density, park capacity, or the number of people inside the park.

The comparison messaging uses a ±10% band for typical conditions. A park can be close to its usual pattern and still have substantial waits.

### Which waits contribute?

The live park-card average and park-wide comparison focus on qualifying standard attractions that are open and reporting positive standby waits.

Single Rider, Lightning Lane, and separately classified scheduled experiences are not intended to be interchangeable with ordinary standby observations.

Different views may use different observation windows and inclusion rules. In particular, an attraction’s rolling-history summary may include open zero-minute readings, while positive-wait historical rollups exclude them.

Consult the labels and methodology notes in the relevant view rather than assuming every displayed average has the same denominator.

### All-parks calendar average

The All parks number for a day is the mean of the available park averages, each of which is already an equal-weight mean of qualifying attraction-day means. Parks are weighted equally regardless of how many attractions they have, and the figure is not an attendance or crowd measure. If a park has no summary for a day, the average uses the remaining parks and says how many.

### Closure timing

A closure episode is reconstructed from sampled operating-status observations.

For example:

```text
10:00 — reported open
10:05 — reported closed
10:10 — reported closed
10:15 — reported open
```

The observations establish a change between samples. They do not establish the exact physical moment at which the attraction stopped or resumed operation.

Important distinctions:

- Open with a zero-minute wait is not a closure.
- Missing observations are not closed observations.
- An attraction already closed when tracking starts has an uncertain start.
- An interrupted observation sequence does not establish a reopening time.
- Refurbishment records are not ordinary temporary interruptions.
- A single closed sample can represent a brief interruption; it should not be interpreted as zero downtime.

The dashboard does not establish the cause of a closure. A reported interruption is not proof of a mechanical problem, staffing issue, or weather-related shutdown.

A label such as **Reported Open 2:30 PM** uses the ride feed's `last_updated` timestamp, formatted in the selected display time zone. It means that the feed reported the ride open at that time—not that the ride reopened then. Stale or missing reports must not be interpreted as confirmed current operation. Changing the display time zone refreshes the closure labels without requiring another data fetch.

### Dates and time zones

Dashboard day-based views use Eastern park-calendar dates.

The display-time selector controls supported timestamp presentation. Some schedule information is explicitly labeled Eastern because it originates as park operating hours.

“This week” means Monday through the current Eastern park day. “Last seven days” means today and the preceding six Eastern calendar days—not necessarily a rolling 168-hour window.

---

## Project continuity

Start a new development session by reading:

| Document | Purpose |
|---|---|
| [Project status](docs/PROJECT_STATUS.md) | Current branch, reviewed version, validation, known issues and next task |
| [Architecture](docs/ARCHITECTURE.md) | Source ownership, loading order, APIs, backend boundaries and development workflow |
| [Feature register](docs/FEATURES.md) | Behaviors to preserve and acceptance checks |
| [Changelog](docs/CHANGELOG.md) | Accepted changes and commit/merge/deployment state |
| [Special-events Worker patch](worker/special-events-patch.md) | The v3.10 Worker edit set for special-event capture, its deployed status and the known September 2026 gap |

Some pages in `docs/` describe earlier stages (for example, `PROJECT_STATUS.md` was last rewritten on October 21, 2026). Check them against the repository source before relying on them.

Always identify the actual working branch and current commit before editing. Report any uncommitted local changes. Repository source, rather than old attachments or conversation memory, should determine the implementation being changed.

Preserve existing features unless a behavior change or removal is explicitly approved. Keep structural refactoring separate from calculation fixes and redesigns. Report the exact files changed, tests actually performed, untested scenarios and deployment status.

The initial refactor separates files but deliberately retains existing render wrappers and CSS override order. Deeper internal consolidation and known issues remain separate tasks. Do not reorder assets or change classic scripts to modules/async/defer without compatibility testing.

## Architecture

The dashboard reads from a Cloudflare-backed data path. This repository contains the frontend and notes on Worker changes, not the full backend.

### Cloudflare-backed dashboard

The frontend is configured to consume queue/history data from a queue Worker and weather data from a separate weather Worker.

Conceptually:

```text
Queue-Times / park schedules
             |
             v
    Queue collection Worker
             |
             v
       Cloudflare D1
             |
             v
   Cached API responses
             |
             v
        index.html

Weather providers
       |
       v
Separate weather Worker
       |
       v
Weather API response
       |
       v
  index.html
```

The dashboard JavaScript polls its configured APIs rather than rebuilding the website for every collection. Both `index.html` and its referenced `public/assets/` files are required to run the frontend.

The deployed backend uses cached responses so ordinary page views do not need to reconstruct history or closure episodes from all raw observations.

### Backend source availability

The repository does not include the full deployed queue/weather Worker source or its D1 migration files. It contains [`worker/special-events-patch.md`](worker/special-events-patch.md), the exact edit set from Worker v3.9 to v3.10, and [`wrangler.jsonc`](wrangler.jsonc), which configures the site assets and private Insights Worker.

Consequently:

- Cloning this repository is sufficient to obtain and run the frontend.
- Cloning it is not sufficient to recreate the production Cloudflare backend.
- A self-hosted full deployment needs compatible backend services and their database schema.

---

## Repository layout

```text
disney-busyness-monitor/
├── public/                          # Served as Cloudflare Workers static assets
│   ├── index.html
│   ├── site.webmanifest
│   ├── assets/
│   │   ├── js/                      # 17 scripts, loaded as classic scripts in the order set by index.html
│   │   └── css/                     # 11 stylesheets, loaded in cascade order
│   └── images/
├── worker/
│   └── special-events-patch.md      # Worker v3.9 -> v3.10 edit set
├── docs/
│   ├── PROJECT_STATUS.md
│   ├── ARCHITECTURE.md
│   ├── FEATURES.md
│   └── CHANGELOG.md
├── tests/                           # Frozen original and extraction-verification material
├── source-manifest.json
├── VALIDATION.md
├── wrangler.jsonc
└── README.md
```

| Path | Purpose |
|---|---|
| [`public/index.html`](public/index.html) | Static page structure and ordered references to application assets |
| [`public/assets/js/`](public/assets/js/) | `app-shell`, `boot`, `core`, `easter`, `easter-tilt`, `effects` (fireworks), `history` (calendar and shared ride modal), `nav`, `park-cards`, `park-compare`, `park-expand`, `park-parallax`, `pulse-analytics`, `pulse-insights`, `score-gauge`, `snapshot`, `special-events`; see [architecture](docs/ARCHITECTURE.md) |
| [`public/assets/css/`](public/assets/css/) | `app-shell`, `base`, `dock`, `effects`, `history-calendar`, `park-cards-and-closures`, `park-compare`, `park-expand`, `snapshot`, `special-events`, `weather-and-tables` |
| [`public/images/`](public/images/) | Park icons, logos, favicons and social image |
| [`worker/`](worker/) | Notes on Worker changes that are not otherwise stored in this repository |
| [`docs/`](docs/) | Project continuity, architecture, feature requirements and changelog |
| [`tests/`](tests/) | Frozen original, extraction verification and optional HAR-backed browser comparisons |
| [`wrangler.jsonc`](wrangler.jsonc) | Cloudflare static assets, Worker entry point and AI binding |
| [`source-manifest.json`](source-manifest.json) | Initial extraction mapping and source hashes |
| [`VALIDATION.md`](VALIDATION.md) | Delivered candidate's validation evidence and limitations |

---

## API integration

The frontend uses these queue-service routes:

| Route | Purpose |
|---|---|
| `/api/live-wait-times` | Current park and attraction snapshot |
| `/api/history-24h` | Rolling ride wait observations |
| `/api/historical-summary` | Historical baselines and supported daily summaries |
| `/api/ride-history?ride=<id>` | Available archived day-by-day ride points |
| `/api/closure-events` | Recorded closure episodes and tracking metadata |
| `/api/history-calendar?month=YYYY-MM` | Stored monthly park/attraction daily summaries, metric/coverage, supported-history bounds and `special_events` (per park, per day: name, icon, open, close) |
| `/api/ride-history-day?ride=ID&day=YYYY-MM-DD` | Exact archive date or today's rolling readings; epoch-second points and explicit no-graph state |

Weather is requested separately through the configured weather service’s `/api/weather` route.

Configuration locations:

- `API_BASE` and the main refresh interval: [`public/assets/js/core.js`](public/assets/js/core.js).
- `WEATHER_API`: [`public/assets/js/park-cards.js`](public/assets/js/park-cards.js).
- Closure endpoint integration and monthly history caching: [`public/assets/js/history.js`](public/assets/js/history.js).

The service addresses are:

```js
const API_BASE = 'https://wdw-queue-probe.jacocksr.workers.dev';

const WEATHER_API =
  'https://park-pulse-weather.jacocksr.workers.dev/api/weather';
```

These are public service addresses, not database credentials.

When hosting your own copy, point them to services you operate or are authorized to use. Those services must return the structures expected by the frontend and permit requests from the hosting origin.

The main frontend refresh interval is configured as:

```js
const DATA_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
```

Live waits and the historical baseline load independently. The rolling wait series and closure feed load as the relevant views open. Background tabs pause polling and check for due updates when they become visible. The polling interval does not guarantee new upstream observations. Inspect the source timestamps to assess freshness.

---

## Run the frontend locally

No frontend build step or package installation is required to serve the normal website. On macOS, run the following in the Terminal application, not the browser’s JavaScript Console.

To clone the accepted `main` implementation with Git and Python 3 installed:

```bash
git clone --branch main https://github.com/jacocksr/disney-busyness-monitor.git
cd disney-busyness-monitor
python3 -m http.server 8000 --bind 127.0.0.1 --directory public
```

Open:

```text
http://127.0.0.1:8000/
```

If you already downloaded the repository from `main`, no Git clone is necessary: open Terminal in that folder and run only the `python3 -m http.server 8000 --bind 127.0.0.1 --directory public` command. The `public/` folder must contain `index.html`, `assets/` and `images/`. Open the root page, not `tests/reference.html`. Leave Terminal running; press Control+C to stop the server.

For a browser-only download, select `main` in GitHub, choose **Code → Download ZIP**, and extract it into a clearly labeled working folder. Keep older candidates as separate historical backups; do not copy obsolete scripts over the accepted source.

The local page still requests its configured remote APIs and external browser dependencies. Serving the HTML locally does not start a collector, create a database, or make the dashboard offline-capable.

The frontend loads Chart.js on the first chart view and loads web fonts from external services. Source artwork in `source-art/` is outside the deployed static assets directory. Network or content-security restrictions can affect those resources independently of the queue API.

---

## Deployment and configuration

### Static hosting

The frontend is a set of static files in `public/`. [`wrangler.jsonc`](wrangler.jsonc) configures Cloudflare Workers static assets with `./public` as the assets directory; any static host that serves that folder will also work.

When deploying:

1. Keep `index.html`, the entire `assets/` directory, and `images/` together inside the served folder.
2. Verify the configured queue and weather API addresses.
3. Open the deployment URL and confirm that scripts, fonts, images, and API responses load successfully.

Use document-relative asset paths such as `assets/js/core.js` and `images/MKEmoji_1_1023x1023.png`. Preserve filename capitalization.

For future changes, create a fresh task branch from the actual latest `main`, review its pull request, and merge only after approval. Verify the actual deployment afterward. Do not change Worker bindings, database schema or collection settings merely to deploy a frontend change. Retain the accepted pre-change commit as a rollback reference and preserve unrelated later work when reverting.

Changing `README.md` updates the repository landing page. It does not replace or modify the dashboard in `public/index.html`.

### Full self-hosting

A production-style self-hosted deployment additionally requires compatible queue/history and weather services.

Because the full backend source and migrations are not checked into this repository (only the special-events patch notes are), obtain and review them before attempting to recreate the Cloudflare environment.

Do not publish API secrets, database credentials, or administrative tokens in `index.html`, workflow logs, or committed data.

### Event-catalog maintenance

Edit the `ParkEventCatalog` section of [`public/assets/js/history.js`](public/assets/js/history.js). Expandable event presentation is in the event-details section of the same file.

The catalog contains maintained dates and event metadata. When updating it:

- Use official event information.
- Add explicit park/date matches.
- Keep admission type distinct from the upstream schedule label.
- Keep scraped hours separate from maintained descriptions.
- Update verification dates and official links.
- Do not automatically carry one season’s dates into the next year.
- Preserve conservative behavior when an event cannot be identified.

An upstream `TICKETED_EVENT` label does not establish that the event is publicly sold. Member-registration events and other access restrictions require their own admission wording.

---

## Data quality and limitations

Park Pulse is an observation and planning aid.

It does not provide:

- Official attendance measurements.
- Guaranteed queue lengths or ride access.
- Exact closure-transition timestamps.
- Verified closure causes.
- Complete historical availability for periods that were not observed.
- Live ticket inventory or event-registration status.
- Guaranteed entertainment schedules.
- Attraction-level weather measurements at every park location.

Additional considerations:

- Collection, processing, API caching, and frontend polling can each introduce delay.
- Successful HTTP responses can still contain older observations.
- Daily summaries may lag the current hour because rollups process completed intervals.
- Historical sample counts do not necessarily establish many independent days or weeks of coverage.
- Currently closed rides may stop contributing wait readings, changing which attractions contribute to an average.
- Weather and schedule data can be unavailable independently of wait-time data.
- Refurbishment and scheduled-experience classification rules require maintenance.
- Closure history is limited by the events returned by the endpoint; a seven-day selector does not guarantee seven complete days of observations.

The interface uses unavailable and delayed-data states rather than inventing replacement observations.

For authoritative operating rules, access eligibility, ticketing, attraction availability, and safety information, consult Disney and the relevant official service.

### Known issues

- **September 2026 event icons:** the one-time event backfill failed for September 2026 (HTTP 400 from an unpadded month URL, since fixed) and was skipped, so that month has no event badges. It can be retried by deleting the Worker's `events:v1:backfill` row; see [`worker/special-events-patch.md`](worker/special-events-patch.md).
- **All parks attraction list:** the dropdown lists attractions flagged as eligible for park averages and does not apply the extra name-based check that `history.js` uses for the single-park list, so an attraction can appear in one list and not the other.
- **Desktop Chrome settings gear:** on some desktop Chrome setups, opening Settings briefly paints a neighbouring header element where the gear icon was. It is a cosmetic compositing glitch (likely related to the animated backdrop blur) and was not seen on a phone.

---

## Development and validation

The repository includes historical source-extraction checks and an optional HAR-backed original/candidate comparison harness. No frontend build step is required.

Regression tests were not automatically wired to GitHub Actions for this release; pre-merge PR check runs were zero. Stored result files are local evidence for their identified stage, not a current CI badge or proof that every later commit passed. The Worker deployment and static-asset hosting are separate from a frontend regression-test pipeline.

Subsequent targeted checks covered banner tiers, closure interactions, status-time formatting, mobile popup behavior and smooth disclosures. See [project status](docs/PROJECT_STATUS.md) and [changelog](docs/CHANGELOG.md) for the stage-specific evidence, owner review and remaining limitations.

### Current frontend regression checks

With Python Playwright and Chromium installed, run `python3 tests/check_dashboard.py`. The check serves `public/` in the browser and uses small fixture responses for a predictable calendar, schedule, and feed refresh. It downloads the pinned Chart.js dependency unless a local copy is supplied with `--chart-js`.

### Historical extraction verification

```bash
python3 tests/verify_source.py
```

This check originally verified all 28 extracted source blocks and reconstructed the original HTML byte-for-byte. It is historical extraction evidence, not a current-release regression gate: accepted banner and closure changes now intentionally differ from those hashes.

Preserve `source-manifest.json` and `tests/reference.html` as the original record instead of rewriting them to force a pass. Inspect unexplained differences, and establish a separately named accepted-release baseline with behavior-oriented regression tests for future changes.

### Optional historical browser comparison

Requires Python 3, Playwright, Chromium and the owner's locally retained HAR. Installing these test dependencies is optional; it is not required to view the site.

```bash
python3 -m pip install playwright
python3 -m playwright install chromium
python3 tests/check_candidate.py /path/to/networktest.har
```

Keep the HAR local unless a sanitized fixture set has been separately reviewed. The runner serves HTML/assets in memory, replays captured dependencies/API bodies, fixes the recording clock, blocks missing requests and compares original/candidate behavior. It writes `tests/latest-parity-results.json`; treat this as a local result rather than automatically committing it. `tests/reference.html` is frozen original test input, not a second editable application.

The original extraction scripts reference the old root layout and archived assets. The comparison can also report intentional differences in labels, chart pixels and closure-panel structure. The original 56-checkpoint passing result belongs to the extraction stage, not the final release. Do not update the frozen input simply to make these intended changes disappear. Create a separately named current-release fixture/assertion set for ongoing regression work.

### Historical extraction evidence and limits

- Delivered local comparison suite: 56 matching checkpoints across 390px/1280px and light/dark themes; no page JavaScript exceptions observed in those runs.
- Original park images were absent from automated replay; the owner subsequently reviewed them locally.
- The owner confirmed that the ride popup works and other functionality appears correct; this is manual review, not exhaustive automated coverage.
- Successful archived ride-history responses and active weather alerts were not in the captured fixture.
- CSS motion was disabled for settled-state comparisons; no full-page visual or accessibility certification is claimed.
- A later Git hash review found the 28 uploaded application assets and root entry identical to the expected extraction. That review did not rerun the full browser suite on a downloaded checkout.

[`VALIDATION.md`](VALIDATION.md) preserves that initial candidate's evidence and limits. [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md) records subsequent changes and acceptance.

### Accepted-release checks and remaining gaps

- The best-park banner fix passed 35 controlled logic assertions, including strongly quieter conditions and threshold boundaries; ranking mathematics was retained.
- Marker and inline-panel updates had targeted browser checks for controls, filtering, grouping, state and ride-history access. Later inline-panel checks included physical marker taps/clicks, not only direct handler calls.
- Report-time tests covered selected time zones and freshness safeguards. The time is the source report timestamp, not an inferred reopening time.
- The final smooth-disclosure package passed 35 checks per configuration at mobile/desktop and light/dark, plus a mobile Reduced Motion run, with four extra transition edge checks. Normal-motion runs checked intermediate heights, rapid reversal, cleanup and nested resizing.
- Counts describe repeated assertions within separate test stages. Do not add them together as an exhaustive feature-coverage total.
- The owner reported a clean live check after PR #2 was merged on October 19, 2026. This is owner verification, not an independently executed full production audit by the assistant.
- Successful archived-history/active-alert fixtures, a full accessibility audit, backend concurrency/integration checks and prolonged resource testing remain follow-up work.
- Not all targeted harnesses supplied during development are installed as runnable repository tests; inspect the actual `tests/` directory before relying on a script.

### Future revision workflow

1. Start from the actual latest `main`; create a fresh branch named for the task.
2. Read the status, architecture and feature register; identify the affected files and uncommitted local changes.
3. Make focused edits rather than appending unrelated patches or replacing the whole application.
4. Test the requested behavior and related preservation checks; report untested cases honestly.
5. Review the diff and pull request before an approved merge.
6. Verify the live result, update release/continuity records, and remove the completed task branch when safe.

Keep code refactoring, behavior fixes and backend/schema changes separate unless their relationship is explicit. Do not commit raw HAR logs, credentials, `.DS_Store`, `__pycache__` or other local packaging artifacts.

Before publishing a change, validate at least:

### Dashboard behavior

- All four park selectors work.
- Search and sort controls behave correctly.
- Park-card counts and selected-park details stay synchronized.
- Ride popups open directly and close correctly.
- Light and dark themes remain legible.
- Mobile tables and heatmaps remain usable.
- Keyboard focus remains visible.
- Reduced-motion settings are respected.

### Data states

- Initial loading.
- First-request failure.
- Delayed responses.
- Recovery after a failed refresh.
- No positive wait readings.
- Missing historical baselines.
- Partial-day history.
- Unknown-start or interrupted closure episodes.
- Missing weather or event details.

### Closure presentation

- Repeated refreshes do not duplicate legends or markers.
- Closure-marked cells retain ordinary heatmap dimensions.
- Closed status is not plotted as zero wait.
- Observation gaps are not drawn as continuously observed wait lines.
- Park graph annotations remain grouped.
- Closure hover behavior does not add unnecessary text beneath charts.
- Refurbishment station records do not inflate logical-attraction summaries.

### Backend operations

For backend deployments, inspect actual invocation outcomes and resource usage.

A locally valid script or successful collection does not establish sustained CPU, storage, or database-quota headroom.

Avoid adding unbounded history scans or enrichment scraping to frequent collection work. Prefer bounded processing and cached public responses.

---

## Roadmap

The following remain future or follow-up work rather than guarantees about the current implementation:

- An all-parks line graph (a live all-parks trend line is likely straightforward; a past-day curve needs a new Worker endpoint).
- Retrying the September 2026 event backfill.
- A site-side fix for the desktop Chrome settings-dialog glitch.
- Controlled historical closure backfill with explicit coverage information.
- Further reconciliation of live closure status and historical episodes.
- Continued review of attraction classification and grouping.
- Additional verified event dates and seasonal metadata.
- More reproducible backend setup documentation and versioned deployment assets.
- Expanded regression coverage for data handling and interface behavior, including archive/alert fixtures and future CI integration.
- Incremental consolidation of rendering wrappers and CSS ownership after accepting the structural split.
- Further accessibility and performance validation.

New closure analytics should be added only when observation coverage and classification support a defensible interpretation.

---

## Data sources and acknowledgments

- [Queue-Times](https://queue-times.com/) — reported attraction wait times and operating status.
- [ThemeParks.wiki](https://www.themeparks.wiki/) — park schedule information used by the deployed queue service.
- [National Weather Service](https://www.weather.gov/) — weather information presented through the separate weather service.
- [Walt Disney World](https://disneyworld.disney.go.com/) and [Disney Vacation Club](https://disneyvacationclub.disney.go.com/) — official event information used to maintain the frontend catalog.
- [Chart.js](https://www.chartjs.org/) — browser chart rendering.
- [Cloudflare Workers](https://developers.cloudflare.com/workers/) and [D1](https://developers.cloudflare.com/d1/) — deployed collection, API, and database infrastructure, and static-asset hosting.

Preserve provider attribution and review applicable provider terms before redistributing data or changing collection behavior.

---

## Contributing

Suggestions, bug reports, and focused improvements are welcome through the repository’s Issues and pull requests.

For an interface or data issue, include:

- Park and attraction.
- Date and approximate time.
- Selected display time zone.
- Browser and screen size.
- Expected versus observed behavior.
- A screenshot or relevant console error.
- Source timestamps where available.

Please keep changes focused, explain data assumptions, and avoid combining unrelated calculation, classification, and presentation changes in one patch.

---

## License and affiliation

No license file is currently included in the repository. Do not assume that the code, data, park artwork, or third-party assets are covered by a permissive open-source license.

Disney names, characters, park identities, and other third-party assets remain associated with their respective owners.

Disney World Park Pulse is an independent project and is not affiliated with, sponsored by, or endorsed by The Walt Disney Company.

---

Every Disney day is different. Park Pulse helps put the available observations into context.
