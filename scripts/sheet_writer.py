"""
Google Sheet writer. Three tabs: experiment_log, feed_metrics, stories_dim.

Upsert semantics for feed_metrics: all rows with matching (exp_id, variant_label)
are deleted before new rows are written. This makes re-runs idempotent.
"""
from __future__ import annotations
import json
import os
from typing import Iterable
import gspread
from google.oauth2.service_account import Credentials

SCOPES = [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive",
]

FEED_METRICS_HEADER = [
    "exp_id", "story_id", "variant_label", "date_ist", "hour_ist",
    "position", "feed_version_id", "event_type", "event_count", "user_ids",
]
EXPERIMENT_LOG_HEADER = [
    "exp_id", "story_id", "story_url", "variant_label", "variant_title_display",
    "start_ts_ist", "end_ts_ist", "is_original", "submitted_at",
    "run_status", "last_run_at", "error_msg",
]
STORIES_DIM_HEADER = [
    "story_id", "title", "title_hn", "full_slug", "is_premium", "first_seen_at",
]


def _client() -> gspread.Client:
    sa_json = os.environ.get("GSHEETS_SA_JSON", "")
    if not sa_json:
        raise RuntimeError("GSHEETS_SA_JSON env var not set")
    info = json.loads(sa_json)
    creds = Credentials.from_service_account_info(info, scopes=SCOPES)
    return gspread.authorize(creds)


def open_sheet(spreadsheet_id: str) -> gspread.Spreadsheet:
    return _client().open_by_key(spreadsheet_id)


def ensure_tab(sh: gspread.Spreadsheet, name: str, header: list[str]) -> gspread.Worksheet:
    try:
        ws = sh.worksheet(name)
    except gspread.WorksheetNotFound:
        ws = sh.add_worksheet(title=name, rows=2, cols=max(len(header), 10))
    existing = ws.row_values(1)
    if existing != header:
        ws.update(range_name="A1", values=[header])
    return ws


def _read_all(ws: gspread.Worksheet) -> list[list[str]]:
    rows = ws.get_all_values()
    return rows[1:] if rows else []


def upsert_experiment_log(sh: gspread.Spreadsheet, log_rows: list[dict]) -> None:
    ws = ensure_tab(sh, "experiment_log", EXPERIMENT_LOG_HEADER)
    existing = _read_all(ws)
    keyset = {(r["exp_id"], r["variant_label"]) for r in log_rows}
    kept = [r for r in existing if (r[0], r[3]) not in keyset] if existing else []
    new = [[r.get(c, "") for c in EXPERIMENT_LOG_HEADER] for r in log_rows]
    body = [EXPERIMENT_LOG_HEADER, *kept, *new]
    ws.clear()
    ws.update(range_name="A1", values=body)


def upsert_feed_metrics(sh: gspread.Spreadsheet, exp_id: str,
                        variant_labels: Iterable[str],
                        new_rows: list[dict]) -> None:
    ws = ensure_tab(sh, "feed_metrics", FEED_METRICS_HEADER)
    existing = _read_all(ws)
    keyset = {(exp_id, v) for v in variant_labels}
    kept = [r for r in existing if (r[0], r[2]) not in keyset] if existing else []
    new = [[str(r.get(c, "")) for c in FEED_METRICS_HEADER] for r in new_rows]
    body = [FEED_METRICS_HEADER, *kept, *new]
    ws.clear()
    ws.update(range_name="A1", values=body)


def upsert_stories_dim(sh: gspread.Spreadsheet, story_rows: list[dict]) -> None:
    ws = ensure_tab(sh, "stories_dim", STORIES_DIM_HEADER)
    existing = _read_all(ws)
    keyset = {r["story_id"] for r in story_rows}
    kept = [r for r in existing if r[0] not in keyset] if existing else []
    new = [[str(r.get(c, "")) for c in STORIES_DIM_HEADER] for r in story_rows]
    body = [STORIES_DIM_HEADER, *kept, *new]
    ws.clear()
    ws.update(range_name="A1", values=body)
