/* ==============================================================
   overall.js — Overall tab: variant comparison vs ORIGINAL.
   ============================================================== */

(function () {
  const state = { all: null, filtered: null, charts: {}, view: "chart" };

  function bootKpi(label, value, sub) {
    return `
      <div class="kpi">
        <div class="label">${label}</div>
        <div class="val">${value}</div>
        <div class="sub">${sub || ""}</div>
      </div>
    `;
  }

  function renderStoryFilter(stories, log) {
    const sel = document.getElementById("storyFilter");
    const expIds = [...new Set(log.map((r) => r.exp_id))];
    sel.innerHTML = `<option value="">All experiments / stories</option>` +
      expIds.map((exp) => {
        const story = log.find((r) => r.exp_id === exp);
        const dim = stories.find((s) => s.story_id === story?.story_id);
        const title = dim?.title_hn || dim?.title || story?.story_id || exp;
        return `<option value="${exp}">${exp} — ${title}</option>`;
      }).join("");
  }

  function applyFilters() {
    const { feed, log, stories } = state.all;
    const expId = document.getElementById("storyFilter").value;
    const rows = expId ? feed.filter((r) => r.exp_id === expId) : feed;
    const logRows = expId ? log.filter((r) => r.exp_id === expId) : log;
    state.filtered = { feed: rows, log: logRows, stories };

    const { min, max } = AUData.expRange(logRows);
    const dateRange = min && max
      ? `${min.toISOString().slice(0, 10)} → ${max.toISOString().slice(0, 10)}`
      : "—";
    document.getElementById("dateRange").textContent = dateRange;

    render();
  }

  function render() {
    const { feed, log } = state.filtered;
    if (!feed.length) {
      document.getElementById("kpis").innerHTML = "";
      document.getElementById("variantTableWrap").innerHTML =
        `<div class="state">No data for this selection. Run form.html → GH Actions to pull. <div class="hint">If you just pulled, give the Sheet a minute to re-publish.</div></div>`;
      return;
    }

    const labels = [...new Set(log.map((r) => r.variant_label))];
    const originalLabel = log.find((r) => r.is_original)?.variant_label || "ORIGINAL";

    // Aggregates per variant
    const perVariant = {};
    labels.forEach((v) => {
      const rows = feed.filter((r) => r.variant_label === v);
      const agg = AUData.aggregate(rows);
      perVariant[v] = AUData.deriveMetrics(agg);
    });

    // Overall (all non-original variants combined) vs original
    const nonOrig = labels.filter((l) => l !== originalLabel);
    const allVar = AUData.deriveMetrics(AUData.aggregate(
      feed.filter((r) => r.variant_label !== originalLabel)
    ));
    const orig = perVariant[originalLabel] || {};

    renderKpis(allVar, orig);
    renderVariantTable(perVariant, labels, originalLabel, log);
    renderCharts(perVariant, labels, originalLabel, feed, log);
  }

  function deltaHtml(cur, base) {
    const d = AUData.fmtDeltaPct(cur, base);
    return `<span class="delta ${d.cls}">${d.text}</span>`;
  }

  function renderKpis(all, orig) {
    const el = document.getElementById("kpis");
    el.innerHTML =
      bootKpi("Feed CTR (variants)", AUData.fmtPct(all.feed_ctr_pct),
        `vs original ${AUData.fmtPct(orig.feed_ctr_pct)} ${deltaHtml(all.feed_ctr_pct, orig.feed_ctr_pct)}`) +
      bootKpi("Feed impressions", AUData.fmtInt(all.feed_impressions),
        `Reach ${AUData.fmtInt(all.reach_impression)} users`) +
      bootKpi("Feed clicks", AUData.fmtInt(all.feed_clicks),
        `Reach ${AUData.fmtInt(all.reach_click)} users`) +
      bootKpi("Paywall views", AUData.fmtInt(all.paywall_views),
        `From feed ${AUData.fmtPct(all.imp_to_pv_pct)}`) +
      bootKpi("Paywall CTR", AUData.fmtPct(all.paywall_ctr_pct),
        `vs original ${AUData.fmtPct(orig.paywall_ctr_pct)} ${deltaHtml(all.paywall_ctr_pct, orig.paywall_ctr_pct)}`);
  }

  function renderVariantTable(perVariant, labels, originalLabel, log) {
    const orig = perVariant[originalLabel] || {};
    const ordered = [originalLabel, ...labels.filter((l) => l !== originalLabel)];
    const headlineByVariant = {};
    log.forEach((r) => { headlineByVariant[r.variant_label] = r.variant_title_display || ""; });

    const rowsHtml = ordered.map((v) => {
      const m = perVariant[v];
      if (!m) return "";
      const isOrig = v === originalLabel;
      return `
        <tr class="${isOrig ? "original" : ""}">
          <td>
            <span class="variant-pill ${isOrig ? "orig" : ""}">${v}</span>
          </td>
          <td class="headline-cell">
            <div class="h-title hindi">${headlineByVariant[v] || "—"}</div>
          </td>
          <td class="num">${AUData.fmtInt(m.feed_impressions)}<br><span style="color:var(--ink-3);font-size:11px">${AUData.fmtInt(m.reach_impression)} users</span></td>
          <td class="num">${AUData.fmtInt(m.feed_clicks)}<br><span style="color:var(--ink-3);font-size:11px">${AUData.fmtInt(m.reach_click)} users</span></td>
          <td class="num"><b>${AUData.fmtPct(m.feed_ctr_pct)}</b><br>${isOrig ? "<span style='color:var(--ink-3);font-size:11px'>baseline</span>" : deltaHtml(m.feed_ctr_pct, orig.feed_ctr_pct)}</td>
          <td class="num">${AUData.fmtInt(m.paywall_views)}<br><span style="color:var(--ink-3);font-size:11px">${AUData.fmtInt(m.reach_paywall_view)} users</span></td>
          <td class="num">${AUData.fmtInt(m.paywall_clicks)}</td>
          <td class="num"><b>${AUData.fmtPct(m.paywall_ctr_pct)}</b><br>${isOrig ? "" : deltaHtml(m.paywall_ctr_pct, orig.paywall_ctr_pct)}</td>
          <td class="num">${AUData.fmtPct(m.imp_to_pv_pct)}</td>
        </tr>
      `;
    }).join("");

    document.getElementById("variantTableWrap").innerHTML = `
      <div class="table-wrap">
        <table class="editorial">
          <thead>
            <tr>
              <th>Variant</th>
              <th>Headline</th>
              <th class="num">Feed impr.</th>
              <th class="num">Feed clicks</th>
              <th class="num">Feed CTR</th>
              <th class="num">Paywall views</th>
              <th class="num">Paywall clicks</th>
              <th class="num">Paywall CTR</th>
              <th class="num">Impr → PV</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  function destroyChart(k) { if (state.charts[k]) { state.charts[k].destroy(); delete state.charts[k]; } }

  function renderCharts(perVariant, labels, originalLabel, feed, log) {
    const ordered = [originalLabel, ...labels.filter((l) => l !== originalLabel)];
    const ctrChart = document.getElementById("chartCtr");
    const pvChart = document.getElementById("chartPV");
    const hrChart = document.getElementById("chartHourly");

    const section = document.getElementById("chartsSection");
    const tableView = document.getElementById("chartsTableView");

    if (state.view === "chart") {
      section.style.display = "";
      tableView.style.display = "none";

      destroyChart("ctr"); destroyChart("pv"); destroyChart("hr");

      state.charts.ctr = AUCharts.variantBar(
        ctrChart,
        ordered,
        [{ label: "Feed CTR %", unit: "pct", values: ordered.map((v) => perVariant[v]?.feed_ctr_pct ?? 0) }]
      );
      state.charts.pv = AUCharts.variantBar(
        pvChart,
        ordered,
        [{ label: "Impressions → Paywall View %", unit: "pct", values: ordered.map((v) => perVariant[v]?.imp_to_pv_pct ?? 0) }]
      );

      // Hourly CTR timeline — one line per variant, hours sorted
      const hourSet = new Set(feed.map((r) => `${r.date_ist} ${String(r.hour_ist).padStart(2, "0")}`));
      const hours = [...hourSet].sort();
      const hourLabels = hours.map((h) => h.slice(5)); // MM-DD HH

      const byVariant = {};
      ordered.forEach((v) => { byVariant[v] = hours.map(() => null); });
      hours.forEach((hkey, idx) => {
        const [date, hr] = hkey.split(" ");
        ordered.forEach((v) => {
          const rows = feed.filter((r) => r.variant_label === v && r.date_ist === date && +r.hour_ist === +hr);
          if (rows.length) {
            const m = AUData.deriveMetrics(AUData.aggregate(rows));
            byVariant[v][idx] = m.feed_ctr_pct;
          }
        });
      });
      state.charts.hr = AUCharts.hourlyLine(hrChart, hourLabels, byVariant, "pct");
    } else {
      section.style.display = "none";
      tableView.style.display = "";
      const rows = ordered.map((v) => ({
        variant: v,
        feed_ctr: AUData.fmtPct(perVariant[v]?.feed_ctr_pct),
        paywall_ctr: AUData.fmtPct(perVariant[v]?.paywall_ctr_pct),
        imp_to_pv: AUData.fmtPct(perVariant[v]?.imp_to_pv_pct),
      }));
      tableView.innerHTML = `
        <table class="editorial" style="width:100%">
          <thead><tr><th>Variant</th><th class="num">Feed CTR</th><th class="num">Paywall CTR</th><th class="num">Impr → PV</th></tr></thead>
          <tbody>${rows.map((r) => `<tr><td>${r.variant}</td><td class="num">${r.feed_ctr}</td><td class="num">${r.paywall_ctr}</td><td class="num">${r.imp_to_pv}</td></tr>`).join("")}</tbody>
        </table>
      `;
    }
  }

  function bindToggles() {
    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-view]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.view = btn.dataset.view;
        render();
      });
    });
    document.getElementById("downloadCsv").addEventListener("click", () => {
      const { feed } = state.filtered;
      AUData.downloadCsv("feed_metrics_filtered.csv", feed, [
        "exp_id", "story_id", "variant_label", "date_ist", "hour_ist",
        "position", "feed_version_id", "event_type", "event_count",
      ]);
    });
    document.getElementById("downloadPng").addEventListener("click", () => {
      if (state.charts.ctr) AUCharts.downloadChart(state.charts.ctr.canvas, "feed_ctr.png");
      if (state.charts.pv) AUCharts.downloadChart(state.charts.pv.canvas, "impr_to_paywall.png");
      if (state.charts.hr) AUCharts.downloadChart(state.charts.hr.canvas, "hourly_ctr.png");
    });
  }

  async function boot() {
    try {
      state.all = await AUData.loadAll();
      renderStoryFilter(state.all.stories, state.all.log);
      document.getElementById("storyFilter").addEventListener("change", applyFilters);
      document.getElementById("sampleBanner").style.display = state.all.isSample ? "" : "none";
      bindToggles();
      applyFilters();
    } catch (e) {
      console.error(e);
      document.getElementById("kpis").innerHTML =
        `<div class="state error">Could not load data: ${e.message}<div class="hint">Check AU_CONFIG URLs in this file or the console.</div></div>`;
    }
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
