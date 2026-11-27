"""
Pinot query client — Basic auth, single query entry point, returns a DataFrame.
Host / user / endpoint path come from config file; password from env (PINOT_PASSWORD).

Config shape (config/pinot_config.json):
    {
      "broker_url": "http://46.62.191.123:9000",
      "endpoint":   "/sql",
      "user": "admin"
    }

Endpoint auto-detection if "endpoint" key missing:
  - port 9000  → "/sql"        (Pinot Controller — reachable from public)
  - port 8099  → "/query/sql"  (Pinot Broker — often internal only)
  - anything else → "/sql"
"""
from __future__ import annotations
import json
import os
import re
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
import pandas as pd
import requests

HERE = Path(__file__).resolve().parent
CONFIG_PATH = HERE.parent / "config" / "pinot_config.json"


def _log(msg: str) -> None:
    t = time.strftime("%H:%M:%S")
    print(f"[{t}]   pinot · {msg}", flush=True)


def _load_config() -> dict:
    if not CONFIG_PATH.exists():
        raise FileNotFoundError(
            f"Missing {CONFIG_PATH}. Copy pinot_config.json.example and fill it."
        )
    return json.loads(CONFIG_PATH.read_text())


def _default_endpoint(broker_url: str) -> str:
    """Pick the right path based on port — controller uses /sql, broker uses /query/sql."""
    try:
        port = urlparse(broker_url).port
    except Exception:
        port = None
    if port == 8099:
        return "/query/sql"
    return "/sql"  # controller (9000) and anything else default to /sql


def _sql_preview(sql: str) -> str:
    """Single-line squash of a multi-line SQL, first ~220 chars, for log safety."""
    one = re.sub(r"\s+", " ", sql).strip()
    return (one[:220] + "...") if len(one) > 220 else one


def run_query(sql: str, timeout_s: int = 60, retries: int = 2) -> pd.DataFrame:
    """Run a Pinot SQL query. Returns a tidy DataFrame.

    Raises RuntimeError with the server's own exception text on failure.
    """
    cfg = _load_config()
    base = cfg["broker_url"].rstrip("/")
    endpoint = cfg.get("endpoint") or _default_endpoint(base)
    url = base + endpoint
    host = urlparse(base).netloc or base
    password = os.environ.get("PINOT_PASSWORD", "")
    if not password:
        raise RuntimeError("PINOT_PASSWORD env var not set")

    payload = {"sql": sql, "queryOptions": "useMultistageEngine=false"}
    headers = {"Content-Type": "application/json"}
    auth = (cfg["user"], password)

    _log(f"url={url} user={cfg['user']} timeout={timeout_s}s retries={retries}")
    _log(f"SQL: {_sql_preview(sql)}")

    last_err: Exception | None = None
    for attempt in range(retries + 1):
        t0 = time.time()
        try:
            _log(f"attempt {attempt+1}/{retries+1}: POST {endpoint} ...")
            r = requests.post(
                url, json=payload, headers=headers, auth=auth, timeout=timeout_s
            )
            r.raise_for_status()
            data = r.json()
            if data.get("exceptions"):
                raise RuntimeError(
                    "Pinot exceptions: " + json.dumps(data["exceptions"])[:1500]
                )
            rows = data.get("resultTable", {}).get("rows", []) or []
            cols = data.get("resultTable", {}).get("dataSchema", {}).get(
                "columnNames", []
            ) or []
            stats = data.get("numDocsScanned", "?")
            _log(f"attempt {attempt+1}: OK in {time.time()-t0:.1f}s · "
                 f"{len(rows):,} rows · docsScanned={stats}")
            return pd.DataFrame(rows, columns=cols)
        except Exception as e:
            last_err = e
            _log(f"attempt {attempt+1}: FAIL after {time.time()-t0:.1f}s · {str(e)[:200]}")
            if attempt < retries:
                wait = 2 * (attempt + 1)
                _log(f"waiting {wait}s before retry...")
                time.sleep(wait)
            else:
                break
    raise RuntimeError(f"Pinot query failed after retries: {last_err}")


def quote(s: Any) -> str:
    """Safe single-quote wrap for SQL literals (for IDs / short strings)."""
    return "'" + str(s).replace("'", "''") + "'"
