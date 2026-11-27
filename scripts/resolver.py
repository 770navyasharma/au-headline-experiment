"""
Resolve a premium story URL to its storyId via the spiderjsapi.
Bearer token is read from env (SPIDERJS_TOKEN).

Note: because the endpoint is get-premium-stories, every matched story is
premium by construction. If the URL is not found, either it's not premium
or the trailing date in the URL doesn't match createdAt.
"""
from __future__ import annotations
import os
import re
import time
from datetime import datetime, timedelta
from typing import Optional
from urllib.parse import urlparse
import requests

API_URL = "https://spiderjsapi.amarujala.com/api/get-premium-stories"
PROPERTY_ID = "57398d264f1c1b0016ac7a02"


def _log(msg: str) -> None:
    t = time.strftime("%H:%M:%S")
    print(f"[{t}]   resolver · {msg}", flush=True)


def extract_date_from_url(url: str) -> Optional[str]:
    """AU URLs typically end with -YYYY-MM-DD; grab it."""
    m = re.search(r"-(\d{4}-\d{2}-\d{2})(?:[./]|$)", url or "")
    return m.group(1) if m else None


def _normalize(u: str) -> str:
    try:
        p = urlparse(u)
        path = p.path.rstrip("/").lower()
        return (p.netloc.lower() + path) if p.netloc else path
    except Exception:
        return (u or "").rstrip("/").lower()


def _path_only(u: str) -> str:
    try:
        return urlparse(u).path.rstrip("/").lower()
    except Exception:
        return ""


def _fetch(start: str, end: str, token: str) -> list:
    headers = {"Authorization": f"Bearer {token}"}
    params = {"startDate": start, "endDate": end, "propertyId": PROPERTY_ID}
    _log(f"GET {API_URL}?startDate={start}&endDate={end}&propertyId={PROPERTY_ID[:8]}... (timeout=45s)")
    t0 = time.time()
    r = requests.get(API_URL, headers=headers, params=params, timeout=45)
    r.raise_for_status()
    data = r.json()
    if isinstance(data, list):
        items = data
    else:
        items = []
        for k in ("data", "stories", "result", "items"):
            if isinstance(data.get(k), list):
                items = data[k]
                break
    _log(f"API returned {len(items)} stories in {time.time()-t0:.1f}s")
    return items


def resolve_story(url: str, token: Optional[str] = None,
                  lookback_days: int = 2) -> dict:
    """URL → {storyId, storyUrl, storyTitle, createdAt, updatedAt}.

    Strategy:
      1. If URL contains -YYYY-MM-DD, query that date ±lookback_days.
      2. Otherwise fall back to last 30 days.
      3. Match by full URL, then by path-only (host-insensitive).
    """
    token = token or os.environ.get("SPIDERJS_TOKEN", "")
    if not token:
        raise RuntimeError("SPIDERJS_TOKEN env var not set")

    date_str = extract_date_from_url(url)
    if date_str:
        dt = datetime.strptime(date_str, "%Y-%m-%d")
        start = (dt - timedelta(days=lookback_days)).strftime("%Y-%m-%d")
        end = (dt + timedelta(days=lookback_days)).strftime("%Y-%m-%d")
        _log(f"URL contains date {date_str} → window {start} to {end} (±{lookback_days}d)")
    else:
        now = datetime.utcnow()
        start = (now - timedelta(days=30)).strftime("%Y-%m-%d")
        end = now.strftime("%Y-%m-%d")
        _log(f"no date in URL → fallback window {start} to {end} (last 30d)")

    stories = _fetch(start, end, token)

    target_full = _normalize(url)
    _log(f"matching against {len(stories)} stories (target normalized: {target_full[:80]})")
    for s in stories:
        if _normalize(s.get("storyUrl", "")) == target_full:
            _log(f"MATCH by full URL · storyId={s.get('storyId')}")
            return s

    target_path = _path_only(url)
    if target_path:
        for s in stories:
            if _path_only(s.get("storyUrl", "")) == target_path:
                _log(f"MATCH by path-only · storyId={s.get('storyId')}")
                return s

    _log("NO MATCH found in returned window")
    raise ValueError(
        f"URL not found in get-premium-stories between {start} and {end}. "
        "Either the story isn't premium, or the date in the URL doesn't match createdAt."
    )
