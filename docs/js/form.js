/* ==============================================================
   form.js — generate workflow_dispatch JSON for Actions.
   ============================================================== */

(function () {
  const SHEET_ID = "1y-MJyp2G4RrikVzVq9P1lq6fYbVf_KhOKIAqLRniYls";
  const state = { variants: [] };

  function urlLooksValid(url) {
    if (!url) return false;
    return /^https?:\/\/[^/]*amarujala\.com\//i.test(url.trim());
  }
  function extractUrlDate(url) {
    const m = String(url || "").match(/-(\d{4}-\d{2}-\d{2})(?:[./]|$)/);
    return m ? m[1] : "";
  }

  function uid() { return "v" + Math.random().toString(36).slice(2, 7); }

  function blankVariant(isOriginal = false) {
    return {
      id: uid(),
      variant_label: isOriginal ? "ORIGINAL" : "A",
      variant_title: "",
      is_original: isOriginal,
      start_ts_ist: "",
      end_ts_ist: "",
    };
  }

  function nextLabel() {
    const used = new Set(state.variants.map((v) => v.variant_label));
    for (const c of "ABCDEFGH") {
      if (!used.has(c)) return c;
    }
    return "X";
  }

  function addVariant(isOriginal = false) {
    const v = blankVariant(isOriginal);
    if (!isOriginal) v.variant_label = nextLabel();
    state.variants.push(v);
    renderVariants();
  }

  function removeVariant(id) {
    state.variants = state.variants.filter((v) => v.id !== id);
    renderVariants();
  }

  function renderVariants() {
    const host = document.getElementById("variantsHost");
    host.innerHTML = state.variants.map((v) => `
      <div class="variant-row" data-id="${v.id}">
        <div class="vrow-head">
          <span class="tag ${v.is_original ? "orig" : ""}">${v.is_original ? "ORIGINAL (baseline)" : "VARIANT " + v.variant_label}</span>
          <button class="rm" type="button" data-rm="${v.id}" title="Remove">✕</button>
        </div>
        <div class="form-grid">
          ${v.is_original ? "" : `
            <div class="field">
              <label>Variant label</label>
              <input type="text" data-k="variant_label" value="${v.variant_label}" maxlength="4">
              <div class="hint">Short tag: A, B, C…</div>
            </div>
          `}
          <div class="field ${v.is_original ? "" : ""}" style="${v.is_original ? "grid-column: 1 / -1" : ""}">
            <label>Headline shown on home feed</label>
            <textarea data-k="variant_title" rows="2" class="hindi" placeholder="पूरा title paste karo…">${v.variant_title}</textarea>
          </div>
          <div class="field">
            <label>Start (IST)</label>
            <input type="datetime-local" data-k="start_ts_ist" value="${v.start_ts_ist}">
          </div>
          <div class="field">
            <label>End (IST)</label>
            <input type="datetime-local" data-k="end_ts_ist" value="${v.end_ts_ist}">
          </div>
        </div>
      </div>
    `).join("");

    host.querySelectorAll("[data-id]").forEach((row) => {
      const id = row.dataset.id;
      row.querySelectorAll("[data-k]").forEach((inp) => {
        inp.addEventListener("input", () => {
          const v = state.variants.find((x) => x.id === id);
          v[inp.dataset.k] = inp.value;
        });
      });
    });
    host.querySelectorAll("[data-rm]").forEach((btn) => {
      btn.addEventListener("click", () => removeVariant(btn.dataset.rm));
    });
  }

  function toIstString(local) {
    // input type=datetime-local gives "YYYY-MM-DDTHH:MM" without tz; we treat as IST literal
    if (!local) return "";
    return local.replace("T", " ").slice(0, 16);
  }

  function buildConfig() {
    const spreadsheet_id = SHEET_ID;
    const exp_id = document.getElementById("expId").value.trim();
    const story_url = document.getElementById("storyUrl").value.trim();
    if (!exp_id) return { error: "exp_id is required." };
    if (!story_url) return { error: "Story URL is required." };
    if (!urlLooksValid(story_url)) return { error: "URL should start with https://…amarujala.com/" };
    if (!extractUrlDate(story_url)) return { error: "URL end me -YYYY-MM-DD missing. AU URLs me by default hota hai — full URL copy karo." };
    if (!state.variants.length) return { error: "Add at least one variant and one ORIGINAL baseline." };
    const origs = state.variants.filter((v) => v.is_original);
    if (origs.length !== 1) return { error: "Exactly one variant must be marked ORIGINAL (baseline). Found " + origs.length + "." };

    const windows = state.variants.map((v) => ({
      variant_label: v.variant_label.trim().toUpperCase(),
      variant_title: v.variant_title.trim(),
      is_original: !!v.is_original,
      start_ts_ist: toIstString(v.start_ts_ist),
      end_ts_ist: toIstString(v.end_ts_ist),
    }));
    for (const w of windows) {
      if (!w.start_ts_ist || !w.end_ts_ist) return { error: `Window ${w.variant_label} missing start/end.` };
      if (w.end_ts_ist <= w.start_ts_ist) return { error: `Window ${w.variant_label}: end must be after start.` };
    }
    return { config: { spreadsheet_id, exp_id, story_url, windows } };
  }

  function updatePreview() {
    const r = buildConfig();
    const box = document.getElementById("jsonBox");
    const copyBtn = document.getElementById("copyBtn");
    const actionsLink = document.getElementById("actionsLink");
    if (r.error) {
      box.textContent = "⚠ " + r.error;
      copyBtn.disabled = true;
      return;
    }
    const json = JSON.stringify(r.config, null, 2);
    box.textContent = json;
    copyBtn.disabled = false;
    copyBtn.onclick = () => {
      navigator.clipboard.writeText(json);
      copyBtn.textContent = "Copied ✓";
      setTimeout(() => (copyBtn.textContent = "Copy JSON"), 1400);
    };
    const repo = document.getElementById("repoSlug").value.trim();
    if (repo) {
      actionsLink.href = `https://github.com/${repo}/actions/workflows/run-experiment.yml`;
      actionsLink.textContent = `→ Open Actions for ${repo}`;
      actionsLink.style.display = "";
    } else {
      actionsLink.style.display = "none";
    }
  }

  function boot() {
    addVariant(true);  // ORIGINAL by default
    addVariant(false); // Variant A
    ["expId", "storyUrl", "repoSlug"].forEach((id) => {
      document.getElementById(id).addEventListener("input", updatePreview);
    });
    document.getElementById("addVariant").addEventListener("click", () => {
      addVariant(false); updatePreview();
    });
    document.getElementById("variantsHost").addEventListener("input", updatePreview);
    document.getElementById("regen").addEventListener("click", updatePreview);
    updatePreview();
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
