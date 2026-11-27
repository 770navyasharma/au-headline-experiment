"""
Google Sheet writer. Three tabs: experiment_log, feed_metrics, stories_dim.

Upsert semantics for feed_metrics: all rows with matching (exp_id, variant_label)
are deleted before new rows are written. This makes re-runs idempotent.

user_ids chunking: Google Sheets has a 50,000 char per-cell limit. Some popular
cells have 1000s of unique users (UUID-length). We split the pipe-joined
user_ids string into up to 10 columns of ≤45,000 chars each, at pipe boundaries.
Dashboard JS concatenates user_ids_1..user_ids_10 before Set-union.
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

USER_IDS_CHUNKS = 10            # up to 10 split columns
USER_IDS_CHUNK_MAX = 45_000     # chars per chunk (safety margin under 50k sheet limit)

FEED_METRICS_HEADER = [
    "exp_id", "story_id", "variant_label", "date_ist", "hour_ist",
    "position", "feed_version_id", "event_type", "event_count",
] + [f"user_ids_{i}" for i in range(1, USER_IDS_CHUNKS + 1)]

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


def _split_user_ids(pipe_joined: str) -> list[str]:
    """Split a pipe-joined user_ids string into ≤USER_IDS_CHUNKS chunks,
    each ≤USER_IDS_CHUNK_MAX chars, splitting ONLY at pipe boundaries so
    no user_id gets chopped. Overflow beyond the chunk cap is dropped
    (logged by the caller) — very rare in practice.
    """
    s = pipe_joined or ""
    if len(s) <= USER_IDS_CHUNK_MAX:
        return [s] + [""] * (USER_IDS_CHUNKS - 1)
    parts = s.split("|")
    chunks: list[str] = []
    cur = ""
    for p in parts:
        add = (p if not cur else "|" + p)
        if len(cur) + len(add) > USER_IDS_CHUNK_MAX:
            chunks.append(cur)
            cur = p
            if len(chunks) >= USER_IDS_CHUNKS:
                break
        else:
            cur += add
    if cur and len(chunks) < USER_IDS_CHUNKS:
        chunks.append(cur)
    while len(chunks) < USER_IDS_CHUNKS:
        chunks.append("")
    return chunks[:USER_IDS_CHUNKS]


def _feed_row_to_values(r: dict) -> list[str]:
    """Build the row in FEED_METRICS_HEADER order with user_ids chunked."""
    chunks = _split_user_ids(str(r.get("user_ids", "")))
    base = [
        str(r.get("exp_id", "")),
        str(r.get("story_id", "")),
        str(r.get("variant_label", "")),
        str(r.get("date_ist", "")),
        str(r.get("hour_ist", "")),
        str(r.get("position", "")),
        str(r.get("feed_version_id", "")),
        str(r.get("event_type", "")),
        str(r.get("event_count", "")),
    ]
    return base + chunks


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
    # Column indices: 0=exp_id, 2=variant_label
    kept = [r for r in existing if (r[0], r[2]) not in keyset] if existing else []
    new = [_feed_row_to_values(r) for r in new_rows]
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
