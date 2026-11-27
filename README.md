# AU Headline Experiment — form-driven performance dashboard

Form-driven, on-demand dashboard that measures what alternative headlines do on the Amar Ujala app home feed (feedId **1838**), premium stories only.

```
form.html  →  copy JSON  →  GH Actions (workflow_dispatch)
                                 ↓
          Pinot (events + stories)  →  Google Sheet (3 tabs)
                                 ↓
                 GitHub Pages dashboard (index / breakdown / logic)
```

- **index.html** — Overall tab: KPI tiles, variant comparison table, Feed CTR bar, Impr→Paywall bar, hourly CTR line
- **breakdown.html** — multi-dimension pivot (variant, date, hour, position, feed version, story) with honest unique-user counts via Set union
- **form.html** — builds the workflow_dispatch JSON; copy → paste into Actions
- **logic.html** — editorial-facing plain-English method note

---

## Setup (one-time)

### 1. Repo

Create a new GitHub repo `au-headline-experiment` and push this scaffold.

### 2. Google Sheet

Create one empty Sheet. Share it with the service account email (from `GSHEETS_SA_JSON` below) as **Editor**. Copy the long ID from the URL (`.../spreadsheets/d/<THIS_PART>/edit`) — you'll paste it in the form.

The three tabs (`experiment_log`, `feed_metrics`, `stories_dim`) are **auto-created** by the runner on the first pull.

### 3. Publish the tabs as CSV for the dashboard

File → Share → Publish to web. One at a time, publish each tab as CSV. Copy the three URLs. Rename `docs/js/config.example.js` → `docs/js/config.js` and paste them in.

### 4. Secrets + variables

In the repo settings:

**Actions secrets:**
- `PINOT_PASSWORD` — your Pinot broker password
- `GSHEETS_SA_JSON` — full JSON of a service account with Sheets + Drive scope

**Actions variables:**
- `PINOT_CONFIG_JSON` — JSON like:
  ```json
  { "broker_url": "http://46.62.191.123:8099", "user": "admin" }
  ```

### 5. Enable GitHub Pages

Settings → Pages → source **Deploy from branch**, branch **main**, folder **/docs**.

---

## Daily use

1. Open `form.html` (served from Pages or opened locally — both work).
2. Fill in: Sheet ID, exp_id, story_id, story URL. Add one **ORIGINAL** row (editor's headline window) and 1–3 **variant** rows (the alternatives you ran) with exact IST start/end timestamps.
3. **Copy JSON**.
4. **Open Actions** link → *Run workflow* → paste JSON → Run.
5. Wait 1–3 minutes. Refresh `index.html`.

Re-running the same `exp_id` is safe: all rows with matching `(exp_id, variant_label)` are upserted.

---

## Data correctness decisions baked in

- **Premium hard-stop.** The runner refuses if `stories.is_premium != 'true'`. No silent half-runs.
- **Per-window queries, not one big window.** Each variant window is queried separately so a single variant_label is stamped on every row — no cross-contamination at boundary hours.
- **Finest-grain storage.** `feed_metrics` row = (exp_id, story_id, variant_label, date, hour, position, feed_version_id, event_type) with the full pipe-joined `user_ids` list of readers who took that action in that cell.
- **Honest uniques at every breakdown.** `DISTINCTCOUNT`s are never pre-aggregated. The dashboard unions user_id sets in JS at display time, so position-5 unique ∪ position-13 unique = true union, not sum.
- **CTR = events ÷ events.** Never events ÷ uniques. Reach (uniques) is shown next to it for context, never conflated.
- **Feed version as a dim.** The 85/15 traffic split across versions is a known confound; the breakdown tab lets you isolate same-version comparisons.

See `docs/logic.html` for the editorial version of this.

---

## Local run (optional, bypass Actions)

```bash
cd scripts
pip install -r requirements.txt
cp ../config/pinot_config.json.example ../config/pinot_config.json
# edit broker_url / user if needed
export PINOT_PASSWORD='…'
export GSHEETS_SA_JSON="$(cat path/to/sa.json)"
python run_experiment.py path/to/config.json
```

---

## Schema reference

### `experiment_log`
`exp_id | story_id | story_url | variant_label | variant_title_display | start_ts_ist | end_ts_ist | is_original | submitted_at | run_status | last_run_at | error_msg`

### `feed_metrics`
`exp_id | story_id | variant_label | date_ist | hour_ist | position | feed_version_id | event_type | event_count | user_ids`

### `stories_dim`
`story_id | title | title_hn | full_slug | is_premium | first_seen_at`
