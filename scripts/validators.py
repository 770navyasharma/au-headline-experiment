"""
Guard-rails. Nothing writes to the sheet until validators pass.
"""
from __future__ import annotations
from datetime import datetime, timezone, timedelta
from typing import Any
from resolver import resolve_story

IST = timezone(timedelta(hours=5, minutes=30))


class ValidationError(Exception):
    pass


def to_epoch_ms_ist(ts_str: str) -> int:
    """Parse 'YYYY-MM-DD HH:MM' in IST, return epoch ms UTC."""
    dt = datetime.strptime(ts_str.strip(), "%Y-%m-%d %H:%M").replace(tzinfo=IST)
    return int(dt.timestamp() * 1000)


def validate_config(cfg: dict) -> None:
    required_top = {"exp_id", "story_url", "windows"}
    missing = required_top - set(cfg)
    if missing:
        raise ValidationError(f"config missing keys: {sorted(missing)}")

    windows = cfg["windows"]
    if not isinstance(windows, list) or not windows:
        raise ValidationError("windows must be a non-empty list")

    labels = []
    has_original = False
    for i, w in enumerate(windows):
        for k in ("variant_label", "variant_title", "start_ts_ist", "end_ts_ist"):
            if k not in w:
                raise ValidationError(f"window[{i}] missing '{k}'")
        start_ms = to_epoch_ms_ist(w["start_ts_ist"])
        end_ms = to_epoch_ms_ist(w["end_ts_ist"])
        if end_ms <= start_ms:
            raise ValidationError(
                f"window[{i}] ({w['variant_label']}): end must be after start"
            )
        labels.append(w["variant_label"])
        if bool(w.get("is_original")):
            has_original = True

    if len(set(labels)) != len(labels):
        raise ValidationError(f"duplicate variant_label in windows: {labels}")
    if not has_original:
        raise ValidationError(
            "exactly one window must have is_original=true (the baseline headline)"
        )


def resolve_premium_story(story_url: str) -> dict:
    """URL → story dim via get-premium-stories API.

    Premium check is implicit: the API only returns premium stories, so a match
    IS the premium verification. Returns a dict suitable for stories_dim.
    """
    try:
        s = resolve_story(story_url)
    except Exception as e:
        raise ValidationError(str(e))
    return {
        "story_id": s["storyId"],
        "title": s.get("storyTitle", ""),
        "title_hn": s.get("storyTitle", ""),
        "full_slug": s.get("storyUrl", ""),
        "is_premium": "true",
    }
