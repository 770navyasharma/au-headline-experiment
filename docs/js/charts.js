/* ==============================================================
   charts.js — Chart.js defaults tuned for editorial light theme.
   ============================================================== */

(function () {
  Chart.defaults.font.family = '"Inter", system-ui, sans-serif';
  Chart.defaults.font.size = 14;
  Chart.defaults.color = "#3D3D3D";

  const PALETTE = {
    original: "#6E6A61",
    variantA: "#C8161D",
    variantB: "#1F4A7A",
    variantC: "#2E7D4F",
    variantD: "#B8822E",
    variantE: "#8B4A9E",
    pos: "#2E7D4F",
    neg: "#B8392F",
    gridline: "#E3DED4",
    axis: "#6E6A61",
  };

  function variantColor(label, idx) {
    if (!label) return PALETTE["variant" + String.fromCharCode(65 + (idx % 5))];
    const up = String(label).toUpperCase();
    if (up === "ORIGINAL" || up === "BASELINE" || up === "BASELINE_1HR") return PALETTE.original;
    const map = { A: PALETTE.variantA, B: PALETTE.variantB, C: PALETTE.variantC, D: PALETTE.variantD, E: PALETTE.variantE };
    return map[up[0]] || PALETTE["variant" + String.fromCharCode(65 + (idx % 5))];
  }

  function baseOpts() {
    return {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 6, right: 8, bottom: 2, left: 2 } },
      plugins: {
        legend: {
          position: "bottom",
          align: "start",
          labels: {
            usePointStyle: true,
            boxWidth: 10, boxHeight: 10,
            padding: 18, font: { size: 13 },
          },
        },
        tooltip: {
          backgroundColor: "#141414",
          titleColor: "#FCFBF8",
          bodyColor: "#FCFBF8",
          titleFont: { weight: 600, size: 13 },
          bodyFont: { size: 13 },
          padding: 12, cornerRadius: 3, displayColors: false,
        },
      },
    };
  }

  function axisOpts(unit) {
    return {
      border: { color: PALETTE.axis, width: 1 },
      grid: { color: PALETTE.gridline, drawTicks: false, drawBorder: true },
      ticks: {
        color: PALETTE.axis, font: { size: 12 }, padding: 8,
        callback: unit === "pct"
          ? (v) => v + "%"
          : (v) => (Math.abs(v) >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + "k" : v),
      },
    };
  }

  /** Bar chart: variants on x axis, one or two measures as series. */
  function variantBar(canvas, variantLabels, series) {
    const data = {
      labels: variantLabels,
      datasets: series.map((s) => ({
        label: s.label,
        data: s.values,
        backgroundColor: s.values.map((_, i) => variantColor(variantLabels[i], i)),
        borderRadius: 2,
        barThickness: 42,
        maxBarThickness: 60,
      })),
    };
    const opts = baseOpts();
    opts.plugins.legend.display = series.length > 1;
    opts.scales = {
      x: { ...axisOpts(), grid: { display: false } },
      y: { ...axisOpts(series[0].unit), beginAtZero: true },
    };
    opts.plugins.tooltip.callbacks = {
      label: (ctx) => {
        const v = ctx.parsed.y;
        const u = series[ctx.datasetIndex].unit;
        return ` ${ctx.dataset.label}: ${u === "pct" ? v.toFixed(2) + "%" : Math.round(v).toLocaleString("en-IN")}`;
      },
    };
    return new Chart(canvas, { type: "bar", data, options: opts });
  }

  /** Line chart for hourly timeline. One dataset per variant. */
  function hourlyLine(canvas, hourLabels, datasetsByVariant, unit = "pct") {
    const data = {
      labels: hourLabels,
      datasets: Object.entries(datasetsByVariant).map(([label, values], i) => {
        const col = variantColor(label, i);
        return {
          label,
          data: values,
          borderColor: col,
          backgroundColor: col + "22",
          borderWidth: 2.5,
          pointRadius: 3,
          pointHoverRadius: 5,
          tension: 0.25,
          spanGaps: true,
        };
      }),
    };
    const opts = baseOpts();
    opts.scales = {
      x: { ...axisOpts(), grid: { display: false }, title: { display: true, text: "Hour (IST)", color: PALETTE.axis, font: { size: 12 } } },
      y: { ...axisOpts(unit), beginAtZero: true },
    };
    opts.plugins.tooltip.callbacks = {
      label: (ctx) => {
        const v = ctx.parsed.y;
        return ` ${ctx.dataset.label}: ${unit === "pct" ? (v == null ? "—" : v.toFixed(2) + "%") : Math.round(v).toLocaleString("en-IN")}`;
      },
    };
    return new Chart(canvas, { type: "line", data, options: opts });
  }

  /** Grouped bar for position-wise metric by variant. */
  function groupedBar(canvas, categoryLabels, seriesByVariant, unit = "pct") {
    const data = {
      labels: categoryLabels,
      datasets: Object.entries(seriesByVariant).map(([label, values], i) => ({
        label,
        data: values,
        backgroundColor: variantColor(label, i),
        borderRadius: 2,
        barThickness: 26,
        maxBarThickness: 36,
      })),
    };
    const opts = baseOpts();
    opts.scales = {
      x: { ...axisOpts(), grid: { display: false } },
      y: { ...axisOpts(unit), beginAtZero: true },
    };
    opts.plugins.tooltip.callbacks = {
      label: (ctx) => {
        const v = ctx.parsed.y;
        return ` ${ctx.dataset.label}: ${unit === "pct" ? v.toFixed(2) + "%" : Math.round(v).toLocaleString("en-IN")}`;
      },
    };
    return new Chart(canvas, { type: "bar", data, options: opts });
  }

  /** Download a canvas as PNG. */
  function downloadChart(canvas, filename) {
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png", 1.0);
    a.download = filename || "chart.png";
    a.click();
  }

  window.AUCharts = { variantBar, hourlyLine, groupedBar, downloadChart, variantColor, PALETTE };
})();
