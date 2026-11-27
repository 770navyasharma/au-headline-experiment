"""
Orchestrator.

Input (either path to JSON file as argv[1], or JSON on stdin):

{
  "spreadsheet_id": "1AbCdEf...",
  "exp_id": "E001",
  "story_id": "77XX",
  "story_url": "/news/.../some-slug",
  "windows": [
    {"variant_label": "ORIGINAL", "variant_title": "...", "is_original": true,
     "start_ts_ist": "2026-11-02 00:00", "end_ts_ist": "2026-11-02 13:00"},
    {"variant_label": "A", "variant_title": "...", "is_original": false,
     "start_ts_ist": "2026-11-02 13:00", "end_ts_ist": "2026-11-02 16:00"},
    {"variant_label": "B", "variant_title": "...", "is_original": false,
     "start_ts_ist": "2026-11-02 16:00", "end_ts_ist": "2026-11-02 20:00"}
  ]
}
"""
from __future__ import annotations
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from pinot_client import run_query, quote
from sheet_writer import (
    open_sheet, upsert_experiment_log,
    upsert_feed_metrics, upsert_stories_dim,
)
from validators import (
    ValidationError, validate_config,
    resolve_premium_story, to_epoch_ms_ist,
)

EVENT_TYPES = ("FEED_IMPRESSION", "FEED_CLICK", "PAYWALL_VIEW", "PAYWALL_CLICK")
FEED_ID = 1838


def log(msg: str) -> None:
    """Timestamped log line, always flushed. Shows seconds since job start."""
    t = time.strftime("%H:%M:%S")
    print(f"[{t}] {msg}", flush=True)


def _load_config(argv: list[str]) -> dict:
    if len(argv) > 1 and argv[1] not in ("-", "--stdin"):
        return json.loads(Path(argv[1]).read_text())
    return json.loads(sys.stdin.read())


def pull_window(story_id: str, start_ms: int, end_ms: int) -> pd.DataFrame:
    """Finest-grain pull: one row per (date, hour, position, version, event, user)."""
    event_list = ",".join(quote(e) for e in EVENT_TYPES)
    sql = f"""
        SELECT
          event_date_ist AS date_ist,
          MOD(CAST((event_timestamp + 19800000) / 3600000 AS LONG), 24) AS hour_ist,
          feed_position AS position,
          feed_version_id,
          event_type,
          user_id,
          COUNT(*) AS event_count
        FROM events
        WHERE story_id = {quote(story_id)}
          AND feed_id = {FEED_ID}
          AND event_type IN ({event_list})
          AND event_timestamp BETWEEN {start_ms} AND {end_ms}
        GROUP BY date_ist, hour_ist, position, feed_version_id, event_type, user_id
        LIMIT 1000000
    """
    return run_query(sql, timeout_s=120)


def fold_to_cells(df: pd.DataFrame, exp_id: str, story_id: str,
                  variant_label: str) -> list[dict]:
    """Collapse user-grain to cell grain: user_ids pipe-joined, event_count summed."""
    if df.empty:
        return []
    df = df.copy()
    for c in ("date_ist", "event_type"):
        df[c] = df[c].astype(str)
    for c in ("hour_ist", "position", "feed_version_id", "event_count"):
        df[c] = pd.to_numeric(df[c], errors="coerce").fillna(0).astype(int)
    df["user_id"] = df["user_id"].astype(str).replace({"nan": "", "None": ""})

    grp_cols = ["date_ist", "hour_ist", "position", "feed_version_id", "event_type"]
    folded = (
        df.groupby(grp_cols, dropna=False)
          .agg(event_count=("event_count", "sum"),
               user_ids=("user_id", lambda s: "|".join(sorted({u for u in s if u}))))
          .reset_index()
    )
    out = []
    for _, r in folded.iterrows():
        out.append({
            "exp_id": exp_id,
            "story_id": story_id,
            "variant_label": variant_label,
            "date_ist": r["date_ist"],
            "hour_ist": int(r["hour_ist"]),
            "position": int(r["position"]),
            "feed_version_id": int(r["feed_version_id"]),
            "event_type": r["event_type"],
            "event_count": int(r["event_count"]),
            "user_ids": r["user_ids"],
        })
    return out


def _window_hours(start_ms: int, end_ms: int) -> float:
    return round((end_ms - start_ms) / 3_600_000, 2)


def _unique_users(df: pd.DataFrame) -> int:
    if df.empty or "user_id" not in df.columns:
        return 0
    s = df["user_id"].astype(str)
    return int(s[s.str.len() > 0].nunique())


def main() -> int:
    job_start = time.time()
    log("========== HEADLINE EXPERIMENT PULL ==========")

    # ---- step 1: load config ----
    log("step 1/5 · loading config from argv/stdin...")
    cfg = _load_config(sys.argv)
    windows = cfg.get("windows", [])
    log(f"         exp_id={cfg.get('exp_id')}")
    log(f"         story_url={cfg.get('story_url')}")
    log(f"         spreadsheet_id={cfg.get('spreadsheet_id','(missing)')[:12]}...")
    log(f"         windows in config: {len(windows)}")
    for i, w in enumerate(windows):
        log(f"           [{i}] {w.get('variant_label')} "
            f"{w.get('start_ts_ist')} → {w.get('end_ts_ist')} "
            f"{'(ORIGINAL)' if w.get('is_original') else ''}")

    # ---- step 2: validate ----
    log("step 2/5 · validating config...")
    try:
        validate_config(cfg)
    except ValidationError as e:
        log(f"         FAIL: {e}")
        return 2
    log("         OK — config shape clean")

    # ---- step 3: resolve story URL → story_id via spiderjsapi ----
    log("step 3/5 · resolving story_url via spiderjsapi (premium check)...")
    t0 = time.time()
    try:
        story_dim = resolve_premium_story(cfg["story_url"])
        cfg["story_id"] = story_dim["story_id"]
    except ValidationError as e:
        log(f"         FAIL ({time.time()-t0:.1f}s): {e}")
        return 3
    log(f"         OK ({time.time()-t0:.1f}s) · story_id={cfg['story_id']}")
    log(f"         title: {(story_dim.get('title_hn') or story_dim.get('title') or '')[:80]}")

    # ---- step 4: per-window Pinot pulls ----
    log(f"step 4/5 · pulling Pinot for {len(windows)} window(s)...")
    submitted_at = datetime.now(tz=timezone.utc).isoformat()
    log_rows: list[dict] = []
    all_cells: list[dict] = []
    variant_labels: list[str] = []
    errors: list[str] = []

    for idx, w in enumerate(windows, start=1):
        label = w["variant_label"]
        variant_labels.append(label)
        start_ms = to_epoch_ms_ist(w["start_ts_ist"])
        end_ms = to_epoch_ms_ist(w["end_ts_ist"])
        log(f"  -- window {idx}/{len(windows)} · label={label} · "
            f"{w['start_ts_ist']} → {w['end_ts_ist']} ({_window_hours(start_ms,end_ms)}h)")
        status, err = "done", ""
        t_w = time.time()
        try:
            log(f"     · querying Pinot (story_id={cfg['story_id']}, feed_id={FEED_ID}, "
                f"events={len(EVENT_TYPES)}, timeout=120s)...")
            raw = pull_window(cfg["story_id"], start_ms, end_ms)
            q_sec = time.time() - t_w
            uniq = _unique_users(raw)
            log(f"     · Pinot returned {len(raw):,} user-grain rows in {q_sec:.1f}s "
                f"(unique users: {uniq:,})")
            cells = fold_to_cells(raw, cfg["exp_id"], cfg["story_id"], label)
            all_cells.extend(cells)
            log(f"     · folded → {len(cells):,} cell rows (ready for sheet)")
        except Exception as e:
            status, err = "error", str(e)[:400]
            errors.append(f"{label}: {err}")
            log(f"     · FAIL after {time.time()-t_w:.1f}s: {err}")

        log_rows.append({
            "exp_id": cfg["exp_id"],
            "story_id": cfg["story_id"],
            "story_url": cfg.get("story_url", ""),
            "variant_label": label,
            "variant_title_display": w.get("variant_title", ""),
            "start_ts_ist": w["start_ts_ist"],
            "end_ts_ist": w["end_ts_ist"],
            "is_original": "true" if w.get("is_original") else "false",
            "submitted_at": submitted_at,
            "run_status": status,
            "last_run_at": submitted_at,
            "error_msg": err,
        })

    log(f"  -- windows done · total cell rows gathered: {len(all_cells):,}")

    # ---- step 5: Google Sheet upserts ----
    log("step 5/5 · writing to Google Sheet...")
    t_s = time.time()
    log("         opening sheet via service account...")
    sh = open_sheet(cfg["spreadsheet_id"])
    log(f"         sheet opened ({time.time()-t_s:.1f}s) · title='{sh.title}'")

    log(f"         · stories_dim: upserting 1 row (story_id={cfg['story_id']})...")
    upsert_stories_dim(sh, [{
        "story_id": cfg["story_id"],
        "title": story_dim.get("title", ""),
        "title_hn": story_dim.get("title_hn", ""),
        "full_slug": story_dim.get("full_slug", ""),
        "is_premium": story_dim.get("is_premium", ""),
        "first_seen_at": submitted_at,
    }])
    log(f"         · experiment_log: upserting {len(log_rows)} row(s)...")
    upsert_experiment_log(sh, log_rows)
    log(f"         · feed_metrics: upserting {len(all_cells):,} cell row(s) "
        f"for exp_id={cfg['exp_id']}, labels={variant_labels}...")
    upsert_feed_metrics(sh, cfg["exp_id"], variant_labels, all_cells)
    log(f"         sheet writes done in {time.time()-t_s:.1f}s")

    total = time.time() - job_start
    if errors:
        log(f"========== DONE WITH {len(errors)} WINDOW ERROR(S) · total {total:.1f}s ==========")
        for e in errors:
            log(f"  !! {e}")
        return 1
    log(f"========== ALL WINDOWS OK · total {total:.1f}s ==========")
    return 0


if __name__ == "__main__":
    sys.exit(main())
