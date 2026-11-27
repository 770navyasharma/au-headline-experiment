/* ==============================================================
   data.js — load CSVs, parse, aggregate with honest unique counts.
   Globals: AUData
   Config: window.AU_CONFIG = { feedMetricsUrl, experimentLogUrl, storiesDimUrl }
   If any URL is missing, falls back to local sample files in data/.
   ============================================================== */

(function () {
  const SAMPLE = {
    feed_metrics: "data/sample_feed_metrics.csv",
    experiment_log: "data/sample_experiment_log.csv",
    stories_dim: "data/sample_stories_dim.csv",
  };

  async function fetchCsv(url) {
    const res = await fetch(url, { cache: "no-cache" });
    if (!res.ok) throw new Error(`Fetch failed: ${url} (${res.status})`);
    const text = await res.text();
    return new Promise((resolve, reject) => {
      Papa.parse(text, {
        header: true,
        skipEmptyLines: true,
        complete: (r) => resolve(r.data),
        error: reject,
      });
    });
  }

  async function loadAll() {
    const cfg = window.AU_CONFIG || {};
    const src = {
      feed_metrics: cfg.feedMetricsUrl || SAMPLE.feed_metrics,
      experiment_log: cfg.experimentLogUrl || SAMPLE.experiment_log,
      stories_dim: cfg.storiesDimUrl || SAMPLE.stories_dim,
    };
    const [feed, log, stories] = await Promise.all([
      fetchCsv(src.feed_metrics),
      fetchCsv(src.experiment_log),
      fetchCsv(src.stories_dim),
    ]);

    feed.forEach((r) => {
      r.hour_ist = +r.hour_ist || 0;
      r.position = +r.position || 0;
      r.feed_version_id = +r.feed_version_id || 0;
      r.event_count = +r.event_count || 0;
      // user_ids chunked across user_ids_1..user_ids_10 (Google Sheets 50k/cell limit)
      let _uidStr = r.user_ids || "";
      for (let i = 1; i <= 10; i++) {
        const c = r["user_ids_" + i];
        if (c) _uidStr += (_uidStr ? "|" : "") + c;
      }
      r._users = _uidStr.split("|").filter(Boolean);
    });
    log.forEach((r) => {
      r.is_original = String(r.is_original).toLowerCase() === "true";
    });

    const isSample = !cfg.feedMetricsUrl;
    return { feed, log, stories, isSample };
  }

  /**
   * Filter feed rows by an object {story_id, variant_label, date_ist, position, feed_version_id, hour_ist, event_type}
   * Each key is optional; array values treated as "in".
   */
  function filterFeed(feed, filt = {}) {
    const keys = Object.keys(filt);
    if (!keys.length) return feed;
    return feed.filter((r) => {
      for (const k of keys) {
        const want = filt[k];
        if (want == null) continue;
        if (Array.isArray(want)) {
          if (!want.map(String).includes(String(r[k]))) return false;
        } else {
          if (String(r[k]) !== String(want)) return false;
        }
      }
      return true;
    });
  }

  /** Aggregate a set of rows into {event_counts: {TYPE: n}, uniques: {TYPE: n}} */
  function aggregate(rows) {
    const counts = { FEED_IMPRESSION: 0, FEED_CLICK: 0, PAYWALL_VIEW: 0, PAYWALL_CLICK: 0 };
    const sets = { FEED_IMPRESSION: new Set(), FEED_CLICK: new Set(), PAYWALL_VIEW: new Set(), PAYWALL_CLICK: new Set() };
    for (const r of rows) {
      if (counts[r.event_type] === undefined) continue;
      counts[r.event_type] += r.event_count;
      for (const u of r._users) sets[r.event_type].add(u);
    }
    const uniques = {};
    for (const k of Object.keys(sets)) uniques[k] = sets[k].size;
    return { counts, uniques };
  }

  /** From {counts, uniques}, derive display metrics. */
  function deriveMetrics(agg) {
    const { counts, uniques } = agg;
    const imp = counts.FEED_IMPRESSION, clk = counts.FEED_CLICK;
    const pv = counts.PAYWALL_VIEW, pc = counts.PAYWALL_CLICK;
    const pct = (num, den) => (den > 0 ? (num / den) * 100 : null);
    return {
      feed_impressions: imp,
      feed_clicks: clk,
      feed_ctr_pct: pct(clk, imp),
      paywall_views: pv,
      paywall_clicks: pc,
      paywall_ctr_pct: pct(pc, pv),
      imp_to_pv_pct: pct(pv, imp),
      reach_impression: uniques.FEED_IMPRESSION,
      reach_click: uniques.FEED_CLICK,
      reach_paywall_view: uniques.PAYWALL_VIEW,
      reach_paywall_click: uniques.PAYWALL_CLICK,
    };
  }

  /** Group rows by a composite key, aggregating each group. */
  function groupBy(rows, dims) {
    const groups = new Map();
    for (const r of rows) {
      const key = dims.map((d) => r[d]).join("||");
      if (!groups.has(key)) {
        groups.set(key, { _key: key, _dims: Object.fromEntries(dims.map((d) => [d, r[d]])), _rows: [] });
      }
      groups.get(key)._rows.push(r);
    }
    const out = [];
    for (const g of groups.values()) {
      const agg = aggregate(g._rows);
      out.push({ ...g._dims, ...deriveMetrics(agg) });
    }
    return out;
  }

  /** Ranges from experiment_log: min/max date across all windows for an exp_id (or all). */
  function expRange(log, expId) {
    const rows = expId ? log.filter((r) => r.exp_id === expId) : log;
    const parse = (s) => new Date(s.replace(" ", "T") + ":00+05:30");
    let min = null, max = null;
    for (const r of rows) {
      const a = parse(r.start_ts_ist), b = parse(r.end_ts_ist);
      if (!min || a < min) min = a;
      if (!max || b > max) max = b;
    }
    return { min, max };
  }

  /** Format helpers */
  function fmtInt(n) {
    if (n == null || !isFinite(n)) return "—";
    return Math.round(n).toLocaleString("en-IN");
  }
  function fmtPct(p, digits = 2) {
    if (p == null || !isFinite(p)) return "—";
    return p.toFixed(digits) + "%";
  }
  function fmtDeltaPct(cur, base) {
    if (base == null || !isFinite(base) || base === 0 || cur == null) return { text: "—", cls: "flat" };
    const d = ((cur - base) / base) * 100;
    const sign = d > 0 ? "+" : "";
    const cls = Math.abs(d) < 0.5 ? "flat" : d > 0 ? "pos" : "neg";
    return { text: `${sign}${d.toFixed(1)}%`, cls };
  }

  /** CSV-escape a value for download. */
  function toCsv(rows, headers) {
    const esc = (v) => {
      const s = v == null ? "" : String(v);
      return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [headers.join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))].join("\n");
  }
  function downloadCsv(filename, rows, headers) {
    const blob = new Blob([toCsv(rows, headers)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    URL.revokeObjectURL(a.href);
  }

  window.AUData = {
    loadAll, filterFeed, aggregate, deriveMetrics, groupBy, expRange,
    fmtInt, fmtPct, fmtDeltaPct, downloadCsv, toCsv,
  };
})();
