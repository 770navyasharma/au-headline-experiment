/* ==============================================================
   breakdown.js — multi-dim pivot with honest uniques.
   ============================================================== */

(function () {
  const DIMS = [
    { key: "variant_label", label: "Variant" },
    { key: "date_ist", label: "Date" },
    { key: "hour_ist", label: "Hour" },
    { key: "position", label: "Position" },
    { key: "feed_version_id", label: "Feed version" },
    { key: "story_id", label: "Story" },
  ];
  const state = { all: null, selected: ["variant_label"], view: "chart", chart: null };

  function renderStoryFilter(stories, log) {
    const sel = document.getElementById("storyFilter");
    const expIds = [...new Set(log.map((r) => r.exp_id))];
    sel.innerHTML = `<option value="">All experiments</option>` +
      expIds.map((exp) => {
        const story = log.find((r) => r.exp_id === exp);
        const dim = stories.find((s) => s.story_id === story?.story_id);
        const title = dim?.title_hn || dim?.title || story?.story_id || exp;
        return `<option value="${exp}">${exp} — ${title}</option>`;
      }).join("");
  }

  function renderPills() {
    const el = document.getElementById("dimPills");
    el.innerHTML = DIMS.map((d, i) => {
      const active = state.selected.includes(d.key);
      const n = active ? state.selected.indexOf(d.key) + 1 : "";
      return `<button class="dim-pill ${active ? "active" : ""}" data-dim="${d.key}">
        ${d.label}${n ? `<span class="n">#${n}</span>` : ""}
      </button>`;
    }).join("");
    el.querySelectorAll(".dim-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.dim;
        if (state.selected.includes(k)) {
          state.selected = state.selected.filter((x) => x !== k);
        } else if (state.selected.length < 3) {
          state.selected = [...state.selected, k];
        } else {
          state.selected = [...state.selected.slice(1), k];
        }
        if (!state.selected.length) state.selected = ["variant_label"];
        renderPills();
        render();
      });
    });
  }

  function currentRows() {
    const expId = document.getElementById("storyFilter").value;
    const { feed } = state.all;
    return expId ? feed.filter((r) => r.exp_id === expId) : feed;
  }

  function render() {
    const rows = currentRows();
    if (!rows.length) {
      document.getElementById("pivotWrap").innerHTML =
        `<div class="state">No data for this selection.</div>`;
      document.getElementById("chartCardWrap").style.display = "none";
      return;
    }
    const groups = AUData.groupBy(rows, state.selected).sort((a, b) =>
      (b.feed_impressions || 0) - (a.feed_impressions || 0)
    );
    renderTable(groups);
    renderChart(groups);
  }

  function labelFor(key, val) {
    if (key === "hour_ist") return String(val).padStart(2, "0") + ":00";
    return String(val);
  }

  function renderTable(groups) {
    const dims = state.selected;
    const header = dims.map((k) => `<th>${DIMS.find((d) => d.key === k).label}</th>`).join("") + `
      <th class="num">Feed impr.</th>
      <th class="num">Reach</th>
      <th class="num">Feed clicks</th>
      <th class="num">Feed CTR</th>
      <th class="num">Paywall views</th>
      <th class="num">Paywall CTR</th>
      <th class="num">Impr → PV</th>
    `;
    const body = groups.map((g) => {
      const dcols = dims.map((k) => `<td>${labelFor(k, g[k])}</td>`).join("");
      return `<tr>${dcols}
        <td class="num">${AUData.fmtInt(g.feed_impressions)}</td>
        <td class="num">${AUData.fmtInt(g.reach_impression)}</td>
        <td class="num">${AUData.fmtInt(g.feed_clicks)}</td>
        <td class="num"><b>${AUData.fmtPct(g.feed_ctr_pct)}</b></td>
        <td class="num">${AUData.fmtInt(g.paywall_views)}</td>
        <td class="num">${AUData.fmtPct(g.paywall_ctr_pct)}</td>
        <td class="num">${AUData.fmtPct(g.imp_to_pv_pct)}</td>
      </tr>`;
    }).join("");
    document.getElementById("pivotWrap").innerHTML = `
      <div class="table-wrap">
        <table class="editorial">
          <thead><tr>${header}</tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>
    `;
  }

  function renderChart(groups) {
    const cardWrap = document.getElementById("chartCardWrap");
    const canvas = document.getElementById("pivotChart");
    if (state.view !== "chart") { cardWrap.style.display = "none"; return; }
    cardWrap.style.display = "";

    if (state.chart) { state.chart.destroy(); state.chart = null; }

    const dims = state.selected;
    const primary = dims[dims.length - 1]; // innermost
    const outer = dims.slice(0, -1);

    if (!outer.length) {
      const labels = groups.map((g) => labelFor(primary, g[primary]));
      state.chart = AUCharts.variantBar(canvas, labels,
        [{ label: "Feed CTR %", unit: "pct", values: groups.map((g) => g.feed_ctr_pct ?? 0) }]);
      return;
    }
    const seriesKey = outer.join("||");
    const outerVals = [...new Set(groups.map((g) => outer.map((k) => labelFor(k, g[k])).join(" · ")))];
    const innerVals = [...new Set(groups.map((g) => labelFor(primary, g[primary])))];

    const series = {};
    outerVals.forEach((ov) => {
      series[ov] = innerVals.map((iv) => {
        const match = groups.find((g) =>
          outer.map((k) => labelFor(k, g[k])).join(" · ") === ov &&
          labelFor(primary, g[primary]) === iv
        );
        return match ? (match.feed_ctr_pct ?? 0) : 0;
      });
    });
    state.chart = AUCharts.groupedBar(canvas, innerVals, series, "pct");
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
      const rows = currentRows();
      const g = AUData.groupBy(rows, state.selected);
      const headers = [...state.selected, "feed_impressions", "feed_clicks", "feed_ctr_pct",
        "paywall_views", "paywall_clicks", "paywall_ctr_pct", "imp_to_pv_pct",
        "reach_impression", "reach_click", "reach_paywall_view"];
      AUData.downloadCsv("breakdown.csv", g, headers);
    });
    document.getElementById("downloadPng").addEventListener("click", () => {
      if (state.chart) AUCharts.downloadChart(state.chart.canvas, "breakdown.png");
    });
    document.getElementById("storyFilter").addEventListener("change", render);
  }

  async function boot() {
    try {
      state.all = await AUData.loadAll();
      document.getElementById("sampleBanner").style.display = state.all.isSample ? "" : "none";
      renderStoryFilter(state.all.stories, state.all.log);
      renderPills();
      bindToggles();
      render();
    } catch (e) {
      console.error(e);
      document.getElementById("pivotWrap").innerHTML =
        `<div class="state error">Could not load data: ${e.message}</div>`;
    }
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
