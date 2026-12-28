/* Client-side UI controller for Can I Run It (zero backend, zero external deps). */
(function () {
  "use strict";

  const DATA = window.CIRI_DATA;
  const REAL = window.CIRI_REAL || null;
  const E = window.CIRI_ENGINE;
  E.applyRealData(DATA, REAL);
  const STORAGE_KEY = "ciri_state_v1";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    try {
      const u = new URL(url);
      return u.protocol === "https:" || u.protocol === "http:" ? u.href : "#";
    } catch {
      return "#";
    }
  }

  function getGpu(id) {
    return DATA.GPUS.find((g) => g.id === id) || DATA.GPUS.find((g) => g.id === "rtx-3060") || DATA.GPUS[0];
  }

  function getCpu(id) {
    return DATA.CPUS.find((c) => c.id === id) || DATA.CPUS.find((c) => c.id === "r5-5600") || DATA.CPUS[0];
  }

  function getGame(id) {
    return DATA.GAMES.find((g) => g.id === id) || null;
  }

  function defaultProfile() {
    const osInfo = E.detectOS(navigator.userAgent, navigator.platform);
    const res = E.closestResolution(window.screen ? screen.width : 1920, window.screen ? screen.height : 1080, DATA.RESOLUTIONS);
    return {
      id: "default",
      name: "My PC",
      gpuId: "rtx-3060",
      cpuId: "r5-5600",
      ramGb: 16,
      resId: res.id,
      os: osInfo.os,
      freeStorageGb: null,
      ramProfile: "dual",
      detectionConfidence: "unknown",
    };
  }

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.profiles) || !parsed.profiles.length) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  const initialStore = loadStore();
  const state = {
    profiles: initialStore
      ? initialStore.profiles.map((p) => ({
          ...defaultProfile(),
          ...p,
          gpuId: getGpu(p.gpuId).id,
          cpuId: getCpu(p.cpuId).id,
        }))
      : [defaultProfile()],
    activeProfileId: initialStore && initialStore.activeProfileId ? initialStore.activeProfileId : "default",
    favourites: initialStore && Array.isArray(initialStore.favourites) ? initialStore.favourites.filter((id) => getGame(id)) : [],
    history: initialStore && Array.isArray(initialStore.history) ? initialStore.history.filter((id) => getGame(id)).slice(0, 12) : [],
    theme: initialStore && (initialStore.theme === "light" || initialStore.theme === "dark") ? initialStore.theme : null,

    view: "games",
    activeGameId: null,
    formFilter: "all",
    detection: { gpuRead: "", gpuStatus: "unknown", gpuReason: "Not detected yet.", osInfo: E.detectOS(navigator.userAgent, navigator.platform), detectedMultiGpus: [] },

    filters: {
      query: "",
      genres: new Set(),
      runsOnly: false,
      f2pOnly: false,
      favOnly: false,
      measuredOnly: false,
      mode: "all",
      year: "all",
      sort: "popular",
    },

    options: {
      targetFps: 60,
      resId: null,
      upscale: "off",
      rt: false,
      frameGen: false,
      upgradeBudget: 0,
    },
    previewOverride: null,

    compare: {
      mode: "gpus",
      gameId: DATA.GAMES[0].id,
      preset: "high",
      gpuIds: ["rtx-4060", "rtx-3060", "rx-7600", "rtx-4070"],
      cpuIds: ["r5-5600", "r5-7600", "i5-13600k", "r7-7800x3d"],
      pcBId: null,
    },
    reportScope: "all",
  };

  if (!state.profiles.some((p) => p.id === state.activeProfileId)) {
    state.activeProfileId = state.profiles[0].id;
  }

  function activeProfile() {
    return state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0];
  }

  function currentSpec(profileOverride) {
    const p = profileOverride || activeProfile();
    return {
      gpu: getGpu(p.gpuId),
      cpu: getCpu(p.cpuId),
      ramGb: Number(p.ramGb) || 16,
      resId: p.resId || "1080p",
      os: p.os || "windows",
      freeStorageGb: p.freeStorageGb == null || p.freeStorageGb === "" ? null : Number(p.freeStorageGb),
      ramProfile: p.ramProfile || "dual",
      detectionConfidence: p.detectionConfidence || "unknown",
    };
  }

  function saveStore() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          profiles: state.profiles,
          activeProfileId: state.activeProfileId,
          favourites: state.favourites,
          history: state.history,
          theme: state.theme,
        })
      );
    } catch {
      /* ignore quota/private-mode errors */
    }
  }

  function announce(msg) {
    const el = $("#sr-status");
    if (el) el.textContent = msg;
  }

  let toastTimer;
  function toast(msg) {
    let el = $(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
    announce(msg);
  }

  function applyTheme() {
    if (state.theme) document.documentElement.setAttribute("data-theme", state.theme);
    else document.documentElement.removeAttribute("data-theme");
    const icon = $("#theme-icon");
    if (icon) icon.textContent = state.theme === "dark" ? "☾" : state.theme === "light" ? "☀" : "◐";
  }

  function readWebGLGpu() {
    try {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
      if (!gl) return "";
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    } catch {
      return "";
    }
  }

  function runAutoDetect(applyToProfile) {
    const raw = readWebGLGpu();
    const osInfo = E.detectOS(navigator.userAgent, navigator.platform);
    const match = E.matchGpuString(raw, DATA.GPUS, state.formFilter);
    state.detection = {
      gpuRead: raw,
      gpuStatus: match.confidence,
      gpuReason: match.reason,
      osInfo,
      detectedMultiGpus: state.detection.detectedMultiGpus || [],
    };
    if (applyToProfile) {
      const p = activeProfile();
      if (match.gpu) p.gpuId = match.gpu.id;
      p.os = osInfo.os;
      p.detectionConfidence = match.confidence;
      saveStore();
    }
    renderSpecBar();
  }

  /* Combobox helper (ARIA + keyboard nav) */
  function bindCombobox(inputId, listId, items, getLabel, getMeta, onSelect, filterFn) {
    const input = $(inputId);
    const list = $(listId);
    let shown = [];
    let hi = -1;

    function close() {
      list.hidden = true;
      input.setAttribute("aria-expanded", "false");
      hi = -1;
    }

    function renderList(showAll) {
      const q = showAll ? "" : input.value;
      shown = E.searchItems(items, q, filterFn).slice(0, showAll ? 40 : 16);
      if (!shown.length) {
        list.innerHTML = `<li class="opt-meta" aria-disabled="true">No matching hardware — try another spelling.</li>`;
        list.hidden = false;
        input.setAttribute("aria-expanded", "true");
        hi = -1;
        return;
      }
      hi = Math.min(hi, shown.length - 1);
      list.innerHTML = shown
        .map(
          (item, i) =>
            `<li role="option" data-idx="${i}" aria-selected="${i === hi}"><span>${esc(getLabel(item))}</span><span class="opt-meta">${esc(getMeta(item))}</span></li>`
        )
        .join("");
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
    }

    function choose(item) {
      input.value = getLabel(item);
      close();
      onSelect(item);
    }

    input.addEventListener("focus", () => {
      input.select();
      renderList(true);
    });
    input.addEventListener("input", () => {
      hi = 0;
      renderList(false);
    });
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        if (list.hidden) renderList(false);
        else { hi = Math.min(shown.length - 1, hi + 1); renderList(false); }
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        hi = Math.max(0, hi - 1);
        renderList(false);
      } else if (ev.key === "Enter" && !list.hidden && shown[hi >= 0 ? hi : 0]) {
        ev.preventDefault();
        choose(shown[hi >= 0 ? hi : 0]);
      } else if (ev.key === "Escape" && !list.hidden) {
        ev.stopPropagation();
        close();
      }
    });
    list.addEventListener("mousedown", (ev) => {
      const li = ev.target.closest("li[data-idx]");
      if (!li) return;
      ev.preventDefault();
      const item = shown[Number(li.dataset.idx)];
      if (item) choose(item);
    });
    input.addEventListener("blur", () => setTimeout(close, 150));
  }

  function renderSpecBar() {
    const p = activeProfile();
    const spec = currentSpec(p);
    const resObj = DATA.RESOLUTIONS.find((r) => r.id === spec.resId) || DATA.RESOLUTIONS[3];

    const shortGpu = spec.gpu.name.replace("NVIDIA GeForce ", "").replace("AMD Radeon ", "").replace("Intel ", "");
    const shortCpu = spec.cpu.name.replace("Intel Core ", "").replace("AMD ", "");
    $("#spec-summary-text").innerHTML =
      `<span class="spec-pill"><span>GPU</span>${esc(shortGpu)}</span>` +
      `<span class="spec-pill"><span>CPU</span>${esc(shortCpu)}</span>` +
      `<span class="spec-pill"><span>RAM</span>${spec.ramGb} GB</span>` +
      `<span class="spec-pill"><span>RES</span>${resObj.w}×${resObj.h}</span>` +
      `<span class="spec-pill"><span>OS</span>${esc(spec.os)}</span>`;

    const badge = $("#detect-badge");
    const statusMap = {
      matched: { cls: "badge badge-great", text: "✓ GPU detected" },
      guessed: { cls: "badge badge-playable", text: "◐ Estimated match" },
      manual: { cls: "badge badge-good", text: "● Manual specs" },
      unknown: { cls: "badge badge-neutral", text: "○ Verify specs" },
    };
    const b = statusMap[p.detectionConfidence] || statusMap.unknown;
    badge.className = b.cls;
    badge.textContent = b.text;

    // Profile select
    const ps = $("#profile-select");
    ps.innerHTML = state.profiles
      .map((pr) => `<option value="${esc(pr.id)}"${pr.id === state.activeProfileId ? " selected" : ""}>${esc(pr.name)}</option>`)
      .join("");
    $("#btn-delete-profile").disabled = state.profiles.length <= 1;

    // Editor inputs
    $("#gpu-input").value = spec.gpu.name;
    $("#cpu-input").value = spec.cpu.name;
    $("#ram-select").value = String(spec.ramGb);
    $("#res-select").value = spec.resId;
    $("#os-select").value = spec.os;
    $("#storage-input").value = spec.freeStorageGb == null ? "" : String(spec.freeStorageGb);
    $("#ram-profile").value = spec.ramProfile || "dual";

    $$("[data-form]").forEach((btn) => btn.classList.toggle("active", btn.dataset.form === state.formFilter));

    // Multi-GPU selector (shown when DxDiag parser finds >1 GPU)
    const mgWrap = $("#multi-gpu-wrap");
    if (state.detection.detectedMultiGpus && state.detection.detectedMultiGpus.length > 1) {
      mgWrap.hidden = false;
      $("#multi-gpu-select").innerHTML = state.detection.detectedMultiGpus
        .map((g) => `<option value="${esc(g.id)}"${g.id === p.gpuId ? " selected" : ""}>${esc(g.name)}</option>`)
        .join("");
    } else {
      mgWrap.hidden = true;
    }

    // Transparent detection confidence readout
    const d = state.detection;
    const cpuNote = p.detectionConfidence === "manual" ? "Manual selection" : "Browsers cannot read CPU or RAM reliably — using default/your selection.";
    const blenderNote =
      (spec.gpu.blender ? ` · GPU Blender ${esc(spec.gpu.blender.version)}: ${esc(spec.gpu.blender.score)} (${esc(spec.gpu.blender.backend)}, n=${esc(spec.gpu.blender.samples)})` : "") +
      (spec.cpu.blender ? ` · CPU Blender: ${esc(spec.cpu.blender.score)} (n=${esc(spec.cpu.blender.samples)})` : "");
    $("#detection-details").innerHTML =
      `<div><strong>Read:</strong> <span class="muted">${esc(d.gpuRead || "Nothing exposed by WebGL")}</span> · <strong>OS:</strong> ${esc(d.osInfo.version)} (${esc(d.osInfo.confidence)})</div>` +
      `<div><strong>Status:</strong> ${esc(d.gpuReason)} <span class="muted">${esc(cpuNote)}</span>${blenderNote}</div>`;
  }

  function renderAll() {
    renderSpecBar();
    $$(".nav-btn").forEach((btn) => {
      const active = btn.dataset.nav === state.view || (state.view === "result" && btn.dataset.nav === "games");
      btn.classList.toggle("active", active);
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });

    ["games", "result", "compare", "report", "legal"].forEach((v) => {
      const el = $("#view-" + v);
      if (el) el.hidden = state.view !== v;
    });

    if (state.view === "games") renderCatalogue();
    else if (state.view === "result") renderResult();
    else if (state.view === "compare") renderCompare();
    else if (state.view === "report") renderReport();
    else if (state.view === "legal") renderLegal();
  }

  function navigate(view, gameId) {
    state.view = view;
    if (view !== "result" || (gameId && gameId !== state.activeGameId)) state.previewOverride = null;
    if (view === "result" && gameId) {
      state.activeGameId = gameId;
      state.history = [gameId, ...state.history.filter((id) => id !== gameId)].slice(0, 12);
      saveStore();
      history.replaceState(null, "", "#game/" + encodeURIComponent(gameId));
    } else {
      history.replaceState(null, "", "#" + view);
    }
    renderAll();
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function toggleFav(gameId) {
    const i = state.favourites.indexOf(gameId);
    if (i >= 0) state.favourites.splice(i, 1);
    else state.favourites.push(gameId);
    saveStore();
    toast(i >= 0 ? "Removed from favourites" : "Added to favourites");
    renderAll();
  }

  /* Catalogue */
  function renderGenreChips() {
    $("#genre-chips").innerHTML = DATA.GENRES.map(
      (g) => `<button type="button" class="chip${state.filters.genres.has(g) ? " active" : ""}" data-genre="${esc(g)}">${esc(g)}</button>`
    ).join("");
  }

  function hasActiveFilters() {
    const f = state.filters;
    return Boolean(f.query || f.genres.size || f.runsOnly || f.f2pOnly || f.favOnly || f.measuredOnly || f.mode !== "all" || f.year !== "all");
  }

  function renderCatalogue() {
    renderGenreChips();
    $$("#target-fps-group [data-fps]").forEach((b) =>
      b.classList.toggle("active", Number(b.dataset.fps) === state.options.targetFps)
    );

    const spec = currentSpec();
    const f = state.filters;
    let items = E.searchItems(DATA.GAMES, f.query);

    items = items.filter((g) => {
      if (f.genres.size && !Array.from(f.genres).every((gr) => g.genres.includes(gr))) return false;
      if (f.f2pOnly && !g.f2p) return false;
      if (f.favOnly && !state.favourites.includes(g.id)) return false;
      if (f.measuredOnly && !(REAL && REAL.openml && REAL.openml[g.id])) return false;
      if (f.mode !== "all" && g.mode !== f.mode) return false;
      if (f.year === "2024+" && g.year < 2024) return false;
      if (f.year === "2020-2023" && (g.year < 2020 || g.year > 2023)) return false;
      if (f.year === "before2020" && g.year >= 2020) return false;
      return true;
    });

    let rows = items.map((g) => ({
      game: g,
      result: E.estimateGame(g, spec, { targetFps: state.options.targetFps, resId: spec.resId }, DATA),
    }));

    if (f.runsOnly) {
      rows = rows.filter((r) => r.result.presets.low.avg >= state.options.targetFps);
    }

    if (f.sort === "fps") rows.sort((a, b) => b.result.presets[b.result.bestPreset].avg - a.result.presets[a.result.bestPreset].avg);
    else if (f.sort === "release") rows.sort((a, b) => b.game.releaseDate.localeCompare(a.game.releaseDate));
    else if (f.sort === "name") rows.sort((a, b) => a.game.title.localeCompare(b.game.title));
    else if (!f.query) rows.sort((a, b) => a.game.popularity - b.game.popularity);

    $("#catalogue-count").textContent = `${rows.length} of ${DATA.GAMES.length} games · ${state.options.targetFps} FPS target`;
    $("#btn-clear-filters").hidden = !hasActiveFilters();
    $("#games-empty").hidden = rows.length > 0;

    $("#games-grid").innerHTML = rows
      .map(({ game, result }) => {
        const bp = result.presets[result.bestPreset];
        const isFav = state.favourites.includes(game.id);
        const tag = game.status === "upcoming" ? "Provisional" : game.f2p ? "Free-to-play" : game.edition || game.genres[0];
        const tone = fpsTone(bp.avg, state.options.targetFps);
        const scale = Math.max(120, state.options.targetFps * 1.15);
        const barPct = Math.max(4, Math.min(100, Math.round((bp.avg / scale) * 100)));
        const tick60 = Math.min(100, Math.round((60 / scale) * 100));
        const confCls = result.confidence === "measured" ? "tag-measured" : result.confidence === "interpolated" ? "tag-interp" : "";
        const confLabel = result.confidence === "measured" ? "✓ Measured" : result.confidence === "interpolated" ? "◐ Interpolated" : result.confidence === "provisional" ? "Provisional" : "Estimated";
        return `
          <article class="card game-card" tabindex="0" data-open-game="${esc(game.id)}" aria-label="${esc(game.title)}: ${esc(result.verdictMeta.label)}, ${bp.low} to ${bp.high} FPS on ${esc(bp.label)}">
            <div class="game-card-top">
              <div>
                <div class="game-title">${esc(game.title)}</div>
                <div class="game-meta">${esc(game.year)} · ${esc(tag)} · ${esc(game.mode)}</div>
              </div>
              <button type="button" class="fav-btn${isFav ? " active" : ""}" data-fav="${esc(game.id)}" aria-label="${isFav ? "Remove favourite" : "Add favourite"}" aria-pressed="${isFav}">${isFav ? "★" : "☆"}</button>
            </div>
            <div class="game-card-mid">
              <div class="game-fps">${bp.low}–${bp.high}<small>FPS · ${esc(bp.label)}</small></div>
              <span class="badge badge-${result.verdict}">${esc(result.verdictMeta.icon)} ${esc(result.verdictMeta.label)}</span>
            </div>
            <div class="mini-bar" aria-hidden="true">
              <div class="mini-bar-fill tone-${tone}" style="width:${barPct}%"></div>
              <div class="mini-bar-tick" style="left:${tick60}%"></div>
            </div>
            <div class="game-card-foot">
              <span>${esc(result.bottleneckLabel)}</span>
              <span class="${confCls}">${confLabel}</span>
            </div>
          </article>
        `;
      })
      .join("");
  }

  /* Result Detail View */
  function fpsTone(avg, target) {
    if (avg >= target) return "great";
    if (avg >= target * 0.8) return "good";
    if (avg >= 30) return "playable";
    return "unlikely";
  }

  function statusBadge(status) {
    if (status === "pass") return `<span class="badge badge-great">✓ Pass</span>`;
    if (status === "fail") return `<span class="badge badge-unlikely">✕ Below</span>`;
    if (status === "warn") return `<span class="badge badge-playable">◐ Check</span>`;
    return `<span class="badge badge-neutral">○ Unknown</span>`;
  }

  function drawShareCard(game, spec, result) {
    const c = document.createElement("canvas");
    c.width = 960;
    c.height = 500;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#0b0f17";
    ctx.fillRect(0, 0, 960, 500);
    ctx.strokeStyle = "#253044";
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, 912, 452);

    ctx.fillStyle = "#60a5fa";
    ctx.font = "600 18px system-ui, sans-serif";
    ctx.fillText("CAN I RUN IT  ·  ESTIMATED (" + E.MODEL_VERSION + ")", 56, 74);

    ctx.fillStyle = "#f1f5f9";
    ctx.font = "700 40px system-ui, sans-serif";
    ctx.fillText(game.title.slice(0, 34), 56, 130);

    ctx.fillStyle = "#98a6bb";
    ctx.font = "500 20px system-ui, sans-serif";
    ctx.fillText(`${spec.gpu.name}  ·  ${spec.cpu.name}  ·  ${spec.ramGb} GB  ·  ${result.res.label}`, 56, 168);

    const badgeColor = { great: "#4ade80", good: "#38bdf8", playable: "#fbbf24", unlikely: "#f87171" }[result.verdict];
    ctx.fillStyle = badgeColor;
    ctx.font = "700 28px system-ui, sans-serif";
    ctx.fillText(`${result.verdictMeta.icon} ${result.verdictMeta.label}   (${result.bottleneckLabel})`, 56, 224);

    const maxScale = Math.max(120, ...E.PRESETS.map((p) => result.presets[p].high * 1.1));
    E.PRESETS.forEach((p, idx) => {
      const r = result.presets[p];
      const y = 270 + idx * 44;
      ctx.fillStyle = "#cbd5e1";
      ctx.font = "600 18px system-ui, sans-serif";
      ctx.fillText(r.label, 56, y + 18);

      ctx.fillStyle = "#192234";
      ctx.fillRect(170, y, 520, 24);
      const barW = Math.max(6, Math.min(520, (r.high / maxScale) * 520));
      ctx.fillStyle = badgeColor;
      ctx.fillRect(170, y, barW, 24);

      ctx.fillStyle = "#f1f5f9";
      ctx.font = "700 18px ui-monospace, monospace";
      ctx.fillText(`${r.low}–${r.high} FPS`, 714, y + 18);
    });

    ctx.fillStyle = "#64748b";
    ctx.font = "400 15px system-ui, sans-serif";
    ctx.fillText("Directional estimate only — not a verified benchmark capture.", 56, 452);

    c.toBlob((blob) => {
      if (!blob) return toast("Could not generate image.");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${game.id}-estimate.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Downloaded result card PNG");
    });
  }

  function renderResult() {
    const game = getGame(state.activeGameId) || DATA.GAMES[0];
    state.activeGameId = game.id;
    const baseSpec = currentSpec();
    const spec = state.previewOverride
      ? {
          ...baseSpec,
          gpu: state.previewOverride.type === "GPU" ? getGpu(state.previewOverride.id) : baseSpec.gpu,
          cpu: state.previewOverride.type === "CPU" ? getCpu(state.previewOverride.id) : baseSpec.cpu,
        }
      : baseSpec;
    const resId = state.options.resId || spec.resId;
    const opts = { ...state.options, resId };
    const result = E.estimateGame(game, spec, opts, DATA);
    const bp = result.presets[result.bestPreset];
    const isFav = state.favourites.includes(game.id);

    // Quick-fix actions when below target FPS
    const quickFixes = [];
    if (bp.avg < opts.targetFps) {
      if (opts.rt && game.rt) quickFixes.push({ id: "qf-rt", label: "Turn off Ray Tracing" });
      if (game.upscaling.length && opts.upscale === "off") quickFixes.push({ id: "qf-up", label: "Enable Quality upscaling" });
      else if (game.upscaling.length && opts.upscale === "quality") quickFixes.push({ id: "qf-perf", label: "Switch to Performance upscaling" });
      if (resId !== "1080p" && resId !== "720p" && resId !== "800p") quickFixes.push({ id: "qf-1080", label: "Drop resolution to 1080p" });
    }

    // Raw measured OpenML table rows (if this game has CC-BY measured benchmarks)
    const omlGame = REAL && REAL.openml && REAL.openml[game.id];
    const measuredRows = omlGame
      ? Object.entries(omlGame)
          .slice(0, 12)
          .flatMap(([gpuId, cmap]) => {
            const firstCpu = cmap[spec.cpu.id] ? spec.cpu.id : Object.keys(cmap)[0];
            const pair = firstCpu ? cmap[firstCpu] : null;
            if (!pair) return [];
            return [{ gpu: getGpu(gpuId), cpu: getCpu(firstCpu), med: pair[0], max: pair[1] }];
          })
          .sort((a, b) => (b.max || 0) - (a.max || 0))
      : [];

    const maxFps = Math.max(120, result.targetFps * 1.15, ...E.PRESETS.map((p) => (result.presets[p].fgAvg || result.presets[p].high) * 1.1));
    const pct = (v) => Math.max(0, Math.min(100, (v / maxFps) * 100)).toFixed(1);

    // Resolution matrix rows
    const matrixRows = DATA.RESOLUTIONS.map((r) => {
      const mr = E.estimateGame(game, spec, { ...opts, resId: r.id }, DATA);
      return `<tr${r.id === resId ? ' style="background:var(--accent-soft)"' : ""}>
        <td><strong>${esc(r.label)}</strong></td>
        ${E.PRESETS.map((p) => `<td class="td-num">${mr.presets[p].low}–${mr.presets[p].high}</td>`).join("")}
      </tr>`;
    }).join("");

    // Upgrades
    const upgrades = E.suggestUpgrades(game, spec, { ...opts, preset: result.bestPreset }, DATA, state.options.upgradeBudget);
    const allUpgrades = [...upgrades.gpu, ...upgrades.cpu];

    // Similar lighter games in same genre
    const lighter = DATA.GAMES.filter((g) => g.id !== game.id && g.genres.some((gr) => game.genres.includes(gr)))
      .map((g) => ({ game: g, r: E.estimateGame(g, spec, { targetFps: opts.targetFps, resId }, DATA) }))
      .filter((x) => x.r.presets.medium.avg > result.presets.medium.avg)
      .sort((a, b) => b.r.presets.medium.avg - a.r.presets.medium.avg)
      .slice(0, 3);

    const vramUsed = bp.expectedVram;
    const vramPct = Math.min(100, Math.round((vramUsed / Math.max(1, spec.gpu.vram)) * 100));
    const vramTone = bp.vramRatio > 1 ? "unlikely" : bp.vramRatio > 0.85 ? "playable" : "great";

    const compareRows = ["gpu", "cpu", "ram", "vram", "storage", "os"]
      .map((k) => {
        const label = { gpu: "GPU", cpu: "CPU", ram: "RAM", vram: "VRAM", storage: "Storage", os: "OS" }[k];
        const m = result.comparison.min[k];
        const r = result.comparison.rec[k];
        return `<tr>
          <td><strong>${label}</strong></td>
          <td>${esc(m.actual)}</td>
          <td>${esc(m.required)} ${statusBadge(m.status)}</td>
          <td>${esc(r.required)} ${statusBadge(r.status)}</td>
        </tr>`;
      })
      .join("");

    $("#result-root").innerHTML = `
      <div class="result-top-bar">
        <button class="btn btn-ghost btn-sm" type="button" data-nav="games">← Back to games</button>
        <div class="row-actions">
          <button class="btn btn-secondary btn-sm" type="button" id="btn-fav-detail" aria-pressed="${isFav}">${isFav ? "★ Favourited" : "☆ Favourite"}</button>
          <button class="btn btn-secondary btn-sm" type="button" id="btn-share-link">Copy share link</button>
          <button class="btn btn-secondary btn-sm" type="button" id="btn-share-img">Save PNG card</button>
          <button class="btn btn-secondary btn-sm" type="button" id="btn-copy-specs">Copy specs</button>
          <a class="btn btn-primary btn-sm" href="${esc(safeUrl(game.storeUrl))}" target="_blank" rel="noopener noreferrer">Official store ↗</a>
        </div>
      </div>

      ${
        state.previewOverride
          ? `<div class="alert alert-info">
              <div class="alert-body"><span>i</span><span><strong>Previewing upgrade:</strong> ${esc(state.previewOverride.type === "GPU" ? spec.gpu.name : spec.cpu.name)} (saved PC unchanged).</span></div>
              <div class="row-actions">
                <button class="btn btn-primary btn-sm" type="button" id="btn-apply-preview">Apply to my PC</button>
                <button class="btn btn-secondary btn-sm" type="button" id="btn-cancel-preview">Revert</button>
              </div>
            </div>`
          : ""
      }

      ${
        quickFixes.length
          ? `<div class="alert alert-warn">
              <div class="alert-body"><span>!</span><span><strong>Below ${opts.targetFps} FPS target.</strong> Quick ways to gain headroom:</span></div>
              <div class="row-actions">${quickFixes.map((qf) => `<button class="btn btn-secondary btn-sm" type="button" data-qf="${qf.id}">${esc(qf.label)}</button>`).join("")}</div>
            </div>`
          : ""
      }

      <div class="card result-hero">
        <div>
          <div class="game-meta">${esc(game.year)} · ${esc(game.genres.join(" / "))} · ${esc(game.api)} · ${esc(game.mode)}${game.edition ? " · " + esc(game.edition) : ""}</div>
          <div class="verdict-title">
            <span class="verdict-big">${esc(game.title)}</span>
            <span class="badge badge-${result.verdict}">${esc(result.verdictMeta.icon)} ${esc(result.verdictMeta.label)}</span>
          </div>
          <p class="subtitle">
            Best fit at <strong>${esc(result.res.label)}</strong> for ${result.targetFps} FPS: <strong>${esc(bp.label)}</strong>
            (${bp.low}–${bp.high} FPS estimated, 1% low ~${bp.onePercentLow} FPS).
            ${game.proton ? `<br>Linux / Steam Deck note: <strong>${esc(game.proton)}</strong>.` : ""}
          </p>
        </div>
        <div class="kpi-mini-grid">
          <div class="kpi-mini">
            <div class="kpi-label">Best preset</div>
            <div class="kpi-value">${esc(bp.label)}</div>
          </div>
          <div class="kpi-mini">
            <div class="kpi-label">Bottleneck</div>
            <div class="kpi-value">${esc(result.bottleneckLabel)}</div>
          </div>
          <div class="kpi-mini">
            <div class="kpi-label">Confidence</div>
            <div class="kpi-value">${esc(result.confidence === "measured" ? "✓ Measured" : result.confidence === "interpolated" ? "◐ Interpolated" : result.confidence === "provisional" ? "Provisional" : "Estimated")}</div>
          </div>
          <div class="kpi-mini">
            <div class="kpi-label">Install size</div>
            <div class="kpi-value num">${game.storageGb} GB${game.ssdRequired ? " (SSD)" : ""}</div>
          </div>
        </div>
      </div>

      <div class="card controls-bar">
        <div class="field">
          <label>Target FPS</label>
          <div class="segmented" role="group" aria-label="Result target FPS">
            ${[30, 60, 120, 144, 240].map((f) => `<button type="button" class="seg-btn${opts.targetFps === f ? " active" : ""}" data-res-fps="${f}">${f}</button>`).join("")}
          </div>
        </div>
        <div class="field">
          <label for="opt-res">Resolution</label>
          <select id="opt-res" class="input input-sm">
            ${DATA.RESOLUTIONS.map((r) => `<option value="${esc(r.id)}"${r.id === resId ? " selected" : ""}>${esc(r.label)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="opt-upscale">Upscaling ${game.upscaling.length ? `(${esc(game.upscaling.join("/").toUpperCase())})` : "(n/a)"}</label>
          <select id="opt-upscale" class="input input-sm"${game.upscaling.length ? "" : " disabled"}>
            <option value="off"${opts.upscale === "off" ? " selected" : ""}>Off (native)</option>
            <option value="quality"${opts.upscale === "quality" ? " selected" : ""}>Quality</option>
            <option value="balanced"${opts.upscale === "balanced" ? " selected" : ""}>Balanced</option>
            <option value="performance"${opts.upscale === "performance" ? " selected" : ""}>Performance</option>
          </select>
        </div>
        <label class="toggle-chip">
          <input id="opt-rt" type="checkbox"${opts.rt && game.rt ? " checked" : ""}${game.rt ? "" : " disabled"}>
          <span>Ray tracing${game.rt ? "" : " (n/a)"}</span>
        </label>
        <label class="toggle-chip">
          <input id="opt-fg" type="checkbox"${opts.frameGen && game.frameGen ? " checked" : ""}${game.frameGen ? "" : " disabled"}>
          <span>Frame gen${game.frameGen ? "" : " (n/a)"}</span>
        </label>
      </div>

      ${
        result.warnings.length
          ? `<div class="warnings-list">${result.warnings
              .map((w) => `<div class="alert alert-${w.level === "err" ? "err" : w.level === "warn" ? "warn" : "info"}"><div class="alert-body"><span>${w.level === "err" ? "✕" : w.level === "warn" ? "!" : "i"}</span><span>${esc(w.text)}</span></div></div>`)
              .join("")}</div>`
          : ""
      }

      <div class="card section-card">
        <div class="section-head">
          <h2>${result.confidence === "measured" ? "Measured FPS by preset (1080p)" : "Estimated FPS by preset"}</h2>
          <span class="badge ${result.confidence === "measured" ? "badge-great" : result.confidence === "interpolated" ? "badge-good" : "badge-neutral"}">${esc(result.confidenceSource)}</span>
        </div>
        <div class="preset-list">
          ${E.PRESETS.map((p) => {
            const r = result.presets[p];
            const tone = fpsTone(r.avg, opts.targetFps);
            const aria = `${r.label}: estimated ${r.low} to ${r.high} FPS, average ${r.avg}, 1% low ${r.onePercentLow}${r.fgAvg ? ", with frame generation about " + r.fgAvg : ""}`;
            return `
              <div class="preset-row${p === result.bestPreset ? " is-best" : ""}">
                <div class="preset-name">${esc(r.label)}${p === result.bestPreset ? "<small>Best</small>" : ""}</div>
                <div class="bar-track" role="img" aria-label="${esc(aria)}">
                  <div class="bar-marker" style="left:${pct(30)}%" title="30 FPS"></div>
                  <div class="bar-marker" style="left:${pct(60)}%" title="60 FPS"></div>
                  <div class="bar-fill tone-${tone}" style="width:${pct(r.low)}%"></div>
                  <div class="bar-range tone-${tone}" style="left:${pct(r.low)}%;width:${Math.max(1.5, pct(r.high) - pct(r.low))}%"></div>
                  ${r.fgAvg ? `<div class="bar-fg tone-${tone}" style="left:${pct(r.high)}%;width:${Math.max(1, pct(r.fgAvg) - pct(r.high))}%" title="Frame generation estimate (adds latency)"></div>` : ""}
                </div>
                <div class="preset-nums">
                  ${r.low}–${r.high} FPS
                  <span class="preset-sub">avg ~${r.avg} · 1% low ~${r.onePercentLow}${r.fgAvg ? ` · FG ~${r.fgAvg}` : ""}</span>
                </div>
              </div>
            `;
          }).join("")}
        </div>
        <div class="bar-axis-wrap">
          <div class="bar-axis">
            <span style="left:${pct(30)}%">30</span>
            <span style="left:${pct(60)}%">60</span>
            ${maxFps >= 125 ? `<span style="left:${pct(120)}%">120</span>` : ""}
          </div>
        </div>
        ${opts.frameGen && game.frameGen ? `<p class="field-hint">Dashed bar shows Frame Generation output separately. Frame generation smooths motion but adds input latency and does not improve base responsiveness.</p>` : ""}
      </div>

      <div class="two-col">
        <div class="card section-card">
          <div class="section-head">
            <h2>VRAM usage (${esc(bp.label)})</h2>
            <span class="num field-hint"><strong>${vramUsed} GB</strong> / ${spec.gpu.vram} GB</span>
          </div>
          <div class="meter-track" role="img" aria-label="Expected VRAM ${vramUsed} GB out of ${spec.gpu.vram} GB">
            <div class="meter-fill tone-${vramTone}" style="width:${vramPct}%"></div>
          </div>
          <p class="field-hint">${bp.vramRatio > 1 ? "Exceeds your card's VRAM — reduce texture quality or resolution to avoid stutter." : bp.vramRatio > 0.85 ? "Tight VRAM headroom — background apps may cause occasional hitching." : "Comfortable VRAM headroom at this preset and resolution."}</p>
        </div>

        <div class="card section-card">
          <h2>Settings guide</h2>
          <ul class="tips-list">
            ${game.tips.map((t) => `<li>${esc(t)}</li>`).join("")}
          </ul>
        </div>
      </div>

      <div class="card table-card">
        <div class="section-head" style="padding:14px 16px 10px">
          <h2>Minimum &amp; recommended comparison</h2>
          <span class="field-hint">${game.steam ? "Official Steam Store requirements" : "Part-by-part check"}</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Part</th><th>Your PC</th><th>Minimum</th><th>Recommended</th></tr></thead>
            <tbody>${compareRows}</tbody>
          </table>
        </div>
        ${
          game.steam && ((game.steam.min && (game.steam.min.gpuText || game.steam.min.cpuText)) || (game.steam.rec && (game.steam.rec.gpuText || game.steam.rec.cpuText)))
            ? `<div style="padding:10px 16px 14px;border-top:1px solid var(--border);font-size:12px;color:var(--muted);display:grid;gap:4px">
                ${game.steam.min && game.steam.min.gpuText ? `<div><strong>Official Steam Minimum GPU:</strong> ${esc(game.steam.min.gpuText)}${game.steam.min.cpuText ? ` · <strong>CPU:</strong> ${esc(game.steam.min.cpuText)}` : ""}</div>` : ""}
                ${game.steam.rec && game.steam.rec.gpuText ? `<div><strong>Official Steam Recommended GPU:</strong> ${esc(game.steam.rec.gpuText)}${game.steam.rec.cpuText ? ` · <strong>CPU:</strong> ${esc(game.steam.rec.cpuText)}` : ""}</div>` : ""}
              </div>`
            : ""
        }
      </div>

      <details class="sub-disclosure">
        <summary>Explain this result (inputs &amp; multipliers)</summary>
        <div style="padding:0 14px 14px">
          <ul class="explain-list">${result.explain.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
        </div>
      </details>

      <details class="sub-disclosure">
        <summary>Resolution matrix (all presets × all resolutions)</summary>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Resolution</th><th>Low</th><th>Medium</th><th>High</th><th>Ultra</th></tr></thead>
            <tbody>${matrixRows}</tbody>
          </table>
        </div>
      </details>

      <div class="card section-card">
        <div class="section-head">
          <h2>Upgrade suggestions (${esc(bp.label)}, ${esc(result.res.label)})</h2>
          <label class="field-inline" style="margin:0">
            <span class="field-hint">Max MSRP ($):</span>
            <input id="opt-budget" class="input input-sm" type="number" min="0" step="50" placeholder="Any" value="${opts.upgradeBudget > 0 ? opts.upgradeBudget : ""}" style="width:92px">
          </label>
        </div>
        ${upgrades.note ? `<p class="field-hint">${esc(upgrades.note)}</p>` : ""}
        ${
          allUpgrades.length
            ? `<div class="table-wrap"><table>
                <thead><tr><th>Type</th><th>Part</th><th class="td-num">Est. MSRP</th><th class="td-num">Before</th><th class="td-num">After</th><th class="td-num">Gain</th><th></th></tr></thead>
                <tbody>${allUpgrades
                  .map(
                    (u) => `<tr>
                      <td><span class="badge badge-neutral">${u.type}</span></td>
                      <td><strong>${esc(u.part.name)}</strong> ${u.meetsTarget ? `<span class="badge badge-great">Hits ${opts.targetFps}</span>` : ""}</td>
                      <td class="td-num">${u.part.msrp ? "$" + u.part.msrp : "—"}</td>
                      <td class="td-num">${u.before}</td>
                      <td class="td-num"><strong>${u.after}</strong></td>
                      <td class="td-num" style="color:var(--great)">+${u.gain} FPS</td>
                      <td class="td-num"><button type="button" class="btn btn-ghost btn-sm" data-preview-type="${u.type}" data-preview-id="${esc(u.part.id)}">Preview</button></td>
                    </tr>`
                  )
                  .join("")}</tbody>
              </table></div>`
            : `<p class="field-hint">No higher-tier upgrade in this catalogue adds ≥5 FPS within your selected budget/form factor.</p>`
        }
      </div>

      ${
        measuredRows.length
          ? `<details class="sub-disclosure">
              <summary>Measured 1080p benchmarks (${measuredRows.length} GPU samples · OpenML 44992, CC BY)</summary>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>GPU</th><th>CPU</th><th class="td-num">Medium FPS</th><th class="td-num">Max FPS</th></tr></thead>
                  <tbody>${measuredRows
                    .map(
                      (mr) => `<tr>
                        <td><strong>${esc(mr.gpu.name)}</strong></td>
                        <td>${esc(mr.cpu.name)}</td>
                        <td class="td-num">${mr.med}</td>
                        <td class="td-num">${mr.max}</td>
                      </tr>`
                    )
                    .join("")}</tbody>
                </table>
              </div>
            </details>`
          : ""
      }

      ${
        lighter.length
          ? `<div class="card section-card">
              <h2>Lighter similar games</h2>
              <div class="chip-row">${lighter
                .map(
                  (x) => `<button type="button" class="chip" data-open-game="${esc(x.game.id)}">${esc(x.game.title)} · ~${x.r.presets.medium.avg} FPS Med</button>`
                )
                .join("")}</div>
            </div>`
          : ""
      }

      <details class="sub-disclosure">
        <summary>Glossary: FPS, 1% low, VRAM, upscaling &amp; frame gen</summary>
        <dl class="glossary-grid" style="padding:0 12px 12px;margin:0">
          ${DATA.GLOSSARY.map((it) => `<div class="glossary-item"><dt>${esc(it.term)}</dt><dd>${esc(it.def)}</dd></div>`).join("")}
        </dl>
      </details>
    `;

    // Bind detail controls
    $("#btn-fav-detail").addEventListener("click", () => toggleFav(game.id));
    $("#btn-copy-specs").addEventListener("click", () => copyText(E.formatSpecsSummary(spec, game, result), "Specs & result copied"));
    $("#btn-share-link").addEventListener("click", () => {
      const q = E.encodeShareQuery(spec, opts, game.id);
      const url = location.href.split("?")[0].split("#")[0] + q + "#game/" + encodeURIComponent(game.id);
      copyText(url, "Share link copied");
    });
    $("#btn-share-img").addEventListener("click", () => drawShareCard(game, spec, result));

    $$("[data-res-fps]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.options.targetFps = Number(btn.dataset.resFps);
        renderResult();
      })
    );
    $("#opt-res").addEventListener("change", (ev) => { state.options.resId = ev.target.value; renderResult(); });
    $("#opt-upscale").addEventListener("change", (ev) => { state.options.upscale = ev.target.value; renderResult(); });
    $("#opt-rt").addEventListener("change", (ev) => { state.options.rt = ev.target.checked; renderResult(); });
    $("#opt-fg").addEventListener("change", (ev) => { state.options.frameGen = ev.target.checked; renderResult(); });
    $("#opt-budget").addEventListener("change", (ev) => {
      state.options.upgradeBudget = Math.max(0, Number(ev.target.value) || 0);
      renderResult();
    });
    const applyBtn = $("#btn-apply-preview");
    if (applyBtn) {
      applyBtn.addEventListener("click", () => {
        const p = activeProfile();
        if (state.previewOverride.type === "GPU") p.gpuId = state.previewOverride.id;
        else p.cpuId = state.previewOverride.id;
        p.detectionConfidence = "manual";
        state.previewOverride = null;
        saveStore();
        renderAll();
        toast("Upgrade applied to saved PC");
      });
    }
    const cancelBtn = $("#btn-cancel-preview");
    if (cancelBtn) {
      cancelBtn.addEventListener("click", () => { state.previewOverride = null; renderResult(); });
    }
    $$("[data-preview-id]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.previewOverride = { type: btn.dataset.previewType, id: btn.dataset.previewId };
        renderResult();
        window.scrollTo({ top: 0, behavior: "auto" });
      })
    );
    $$("[data-qf]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const id = btn.dataset.qf;
        if (id === "qf-rt") state.options.rt = false;
        else if (id === "qf-up") state.options.upscale = "quality";
        else if (id === "qf-perf") state.options.upscale = "performance";
        else if (id === "qf-1080") state.options.resId = "1080p";
        renderResult();
      })
    );
  }

  /* Compare View */
  function renderCompare() {
    $$("[data-compare]").forEach((b) => b.classList.toggle("active", b.dataset.compare === state.compare.mode));
    const gameSel = $("#compare-game");
    gameSel.innerHTML = DATA.GAMES.map(
      (g) => `<option value="${esc(g.id)}"${g.id === state.compare.gameId ? " selected" : ""}>${esc(g.title)}</option>`
    ).join("");
    $("#compare-preset").value = state.compare.preset;

    const game = getGame(state.compare.gameId) || DATA.GAMES[0];
    const preset = state.compare.preset;
    const spec = currentSpec();
    const extra = $("#compare-extra-controls");
    const out = $("#compare-output");

    function groupedOptions(items, labelFn) {
      const groups = {};
      items.forEach((it) => {
        const key = (it.vendor || "other").toUpperCase();
        (groups[key] = groups[key] || []).push(it);
      });
      return Object.entries(groups)
        .map(([k, list]) => `<optgroup label="${esc(k)}">${list.map((it) => `<option value="${esc(it.id)}">${esc(labelFn(it))}</option>`).join("")}</optgroup>`)
        .join("");
    }

    if (state.compare.mode === "gpus") {
      const selectedGpus = state.compare.gpuIds.map((id) => getGpu(id));
      const addGpuOpts = groupedOptions(
        DATA.GPUS.filter((g) => !state.compare.gpuIds.includes(g.id)),
        (g) => `${g.name} (${g.vram} GB, ${g.form})`
      );
      extra.innerHTML = `<div class="field-inline" style="margin:0 0 8px;justify-content:space-between">
          <span class="field-hint">Comparing GPUs on <strong>${esc(game.title)}</strong> (${esc(preset)} preset, ${esc(spec.cpu.name)}):</span>
          <select id="compare-add-gpu" class="input input-sm" aria-label="Add GPU to comparison"><option value="">+ Add any GPU…</option>${addGpuOpts}</select>
        </div>
        <div class="chip-row">${selectedGpus
          .map((g) => `<button type="button" class="chip active" data-cgpu="${esc(g.id)}" title="Remove from comparison">${esc(g.name.replace("NVIDIA GeForce ", "").replace("AMD Radeon ", ""))} ×</button>`)
          .join("")}</div>`;
      const rows = selectedGpus.map((gpu) => {
        const r = E.estimateGame(game, { ...spec, gpu }, { targetFps: state.options.targetFps, resId: spec.resId }, DATA);
        return { label: gpu.name, meta: `${gpu.vram} GB · ${gpu.form}`, pr: r.presets[preset], r };
      }).sort((a, b) => b.pr.avg - a.pr.avg);
      out.innerHTML = renderCompareTable(rows, state.options.targetFps);
      $("#compare-add-gpu").addEventListener("change", (ev) => {
        if (ev.target.value && !state.compare.gpuIds.includes(ev.target.value)) {
          state.compare.gpuIds.push(ev.target.value);
          renderCompare();
        }
      });
      $$("[data-cgpu]").forEach((btn) => btn.addEventListener("click", () => {
        if (state.compare.gpuIds.length > 1) {
          state.compare.gpuIds = state.compare.gpuIds.filter((x) => x !== btn.dataset.cgpu);
          renderCompare();
        }
      }));
    } else if (state.compare.mode === "cpus") {
      const selectedCpus = state.compare.cpuIds.map((id) => getCpu(id));
      const addCpuOpts = groupedOptions(
        DATA.CPUS.filter((c) => !state.compare.cpuIds.includes(c.id)),
        (c) => `${c.name} (${c.cores}C, ${c.form})`
      );
      extra.innerHTML = `<div class="field-inline" style="margin:0 0 8px;justify-content:space-between">
          <span class="field-hint">Comparing CPUs on <strong>${esc(game.title)}</strong> (${esc(preset)} preset, ${esc(spec.gpu.name)}):</span>
          <select id="compare-add-cpu" class="input input-sm" aria-label="Add CPU to comparison"><option value="">+ Add any CPU…</option>${addCpuOpts}</select>
        </div>
        <div class="chip-row">${selectedCpus
          .map((c) => `<button type="button" class="chip active" data-ccpu="${esc(c.id)}" title="Remove from comparison">${esc(c.name.replace("Intel Core ", "").replace("AMD ", ""))} ×</button>`)
          .join("")}</div>`;
      const rows = selectedCpus.map((cpu) => {
        const r = E.estimateGame(game, { ...spec, cpu }, { targetFps: state.options.targetFps, resId: spec.resId }, DATA);
        return { label: cpu.name, meta: `${cpu.cores} cores · ${cpu.form}`, pr: r.presets[preset], r };
      }).sort((a, b) => b.pr.avg - a.pr.avg);
      out.innerHTML = renderCompareTable(rows, state.options.targetFps);
      $("#compare-add-cpu").addEventListener("change", (ev) => {
        if (ev.target.value && !state.compare.cpuIds.includes(ev.target.value)) {
          state.compare.cpuIds.push(ev.target.value);
          renderCompare();
        }
      });
      $$("[data-ccpu]").forEach((btn) => btn.addEventListener("click", () => {
        if (state.compare.cpuIds.length > 1) {
          state.compare.cpuIds = state.compare.cpuIds.filter((x) => x !== btn.dataset.ccpu);
          renderCompare();
        }
      }));
    } else {
      const other = state.profiles.find((p) => p.id === state.compare.pcBId) || state.profiles.find((p) => p.id !== state.activeProfileId) || state.profiles[0];
      state.compare.pcBId = other.id;
      extra.innerHTML = `<div class="field" style="max-width:280px"><label for="compare-pcb">Compare against profile</label>
        <select id="compare-pcb" class="input input-sm">${state.profiles.map((p) => `<option value="${esc(p.id)}"${p.id === other.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
        ${state.profiles.length < 2 ? `<span class="field-hint">Save a second PC profile in "Edit specs" to compare two builds.</span>` : ""}</div>`;
      const rows = [activeProfile(), other].map((pr, i) => {
        const sp = currentSpec(pr);
        const r = E.estimateGame(game, sp, { targetFps: state.options.targetFps, resId: sp.resId }, DATA);
        return { label: `${pr.name}${i === 0 ? " (active)" : ""}`, meta: `${sp.gpu.name} · ${sp.cpu.name} · ${sp.ramGb} GB`, pr: r.presets[preset], r };
      });
      out.innerHTML = renderCompareTable(rows, state.options.targetFps);
      $("#compare-pcb").addEventListener("change", (ev) => { state.compare.pcBId = ev.target.value; renderCompare(); });
    }
  }

  function renderCompareTable(rows, target) {
    const maxAvg = Math.max(60, ...rows.map((r) => r.pr.high));
    return `<div class="table-wrap"><table>
      <thead><tr><th>Configuration</th><th>Range</th><th style="width:200px">Bar</th><th class="td-num">1% Low</th><th>Bottleneck</th><th>Verdict</th></tr></thead>
      <tbody>${rows
        .map((row) => {
          const tone = fpsTone(row.pr.avg, target);
          const w = Math.max(4, Math.min(100, Math.round((row.pr.avg / maxAvg) * 100)));
          return `<tr>
            <td><strong>${esc(row.label)}</strong><div class="field-hint">${esc(row.meta)}</div></td>
            <td class="num"><strong>${row.pr.low}–${row.pr.high} FPS</strong></td>
            <td><div class="inline-bar"><div class="inline-bar-track"><div class="inline-bar-fill tone-${tone}" style="width:${w}%"></div></div></div></td>
            <td class="td-num">~${row.pr.onePercentLow}</td>
            <td>${esc(row.r.bottleneckLabel)}</td>
            <td><span class="badge badge-${row.r.verdict}">${esc(row.r.verdictMeta.icon)} ${esc(row.r.verdictMeta.label)}</span></td>
          </tr>`;
        })
        .join("")}</tbody>
    </table></div>`;
  }

  /* Bulk Report View */
  let lastCsv = "";
  function renderReport() {
    $$("[data-report]").forEach((b) => b.classList.toggle("active", b.dataset.report === state.reportScope));
    const spec = currentSpec();
    const list = state.reportScope === "fav" ? DATA.GAMES.filter((g) => state.favourites.includes(g.id)) : DATA.GAMES;
    const rows = list.map((g) => ({ game: g, r: E.estimateGame(g, spec, { targetFps: state.options.targetFps, resId: spec.resId }, DATA) }));

    const counts = { great: 0, good: 0, playable: 0, unlikely: 0 };
    rows.forEach((x) => { counts[x.r.verdict]++; });

    $("#report-summary").innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Runs great</div><div class="kpi-big" style="color:var(--great)">${counts.great}</div></div>
      <div class="kpi-card"><div class="kpi-label">Runs well</div><div class="kpi-big" style="color:var(--good)">${counts.good}</div></div>
      <div class="kpi-card"><div class="kpi-label">Playable</div><div class="kpi-big" style="color:var(--playable)">${counts.playable}</div></div>
      <div class="kpi-card"><div class="kpi-label">Unlikely</div><div class="kpi-big" style="color:var(--unlikely)">${counts.unlikely}</div></div>
    `;

    lastCsv = ["Game,Verdict,Best Preset,Low FPS,High FPS,Avg FPS,Bottleneck,Confidence"]
      .concat(rows.map(({ game, r }) => {
        const bp = r.presets[r.bestPreset];
        return [game.title, r.verdictMeta.label, bp.label, bp.low, bp.high, bp.avg, r.bottleneckLabel, r.confidence]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",");
      }))
      .join("\n");

    if (!rows.length) {
      $("#report-table-wrap").innerHTML = `<div class="empty-state" style="border:0"><p><strong>No favourite games yet.</strong></p><p class="field-hint">Star games in the catalogue to build a custom report.</p></div>`;
      return;
    }

    $("#report-table-wrap").innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Game</th><th>Verdict</th><th>Best preset</th><th class="td-num">Est. FPS</th><th>Bottleneck</th></tr></thead>
      <tbody>${rows
        .map(({ game, r }) => {
          const bp = r.presets[r.bestPreset];
          return `<tr>
            <td><span class="td-click" tabindex="0" role="button" data-open-game="${esc(game.id)}">${esc(game.title)}</span></td>
            <td><span class="badge badge-${r.verdict}">${esc(r.verdictMeta.icon)} ${esc(r.verdictMeta.label)}</span></td>
            <td>${esc(bp.label)}</td>
            <td class="td-num">${bp.low}–${bp.high}</td>
            <td>${esc(r.bottleneckLabel)}</td>
          </tr>`;
        })
        .join("")}</tbody>
    </table></div>`;
  }

  /* Legal / About View */
  function renderLegal() {
    $("#legal-model-version").textContent = E.MODEL_VERSION;
    $("#history-count").textContent = String(state.history.length);
    $("#history-list").innerHTML = state.history
      .map((id) => getGame(id))
      .filter(Boolean)
      .map((g) => `<button type="button" class="chip" data-open-game="${esc(g.id)}">${esc(g.title)}</button>`)
      .join("");
  }

  function copyText(text, message) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(message)).catch(() => fallbackCopy(text, message));
    } else {
      fallbackCopy(text, message);
    }
  }

  function fallbackCopy(text, message) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); toast(message); } catch { toast("Copy failed — select manually"); }
    ta.remove();
  }

  /* Init & event wiring */
  function init() {
    applyTheme();

    // Populate resolution select
    $("#res-select").innerHTML = DATA.RESOLUTIONS.map((r) => `<option value="${esc(r.id)}">${esc(r.label)}</option>`).join("");

    // Handheld preset buttons
    $("#handheld-presets").innerHTML = DATA.HANDHELD_PRESETS.map(
      (h) => `<button type="button" class="chip" data-handheld="${esc(h.id)}">${esc(h.label)}</button>`
    ).join("");

    // Check URL share params before auto-detect
    const shared = E.decodeShareQuery(location.search, DATA);
    if (shared) {
      const p = activeProfile();
      if (shared.gpuId) p.gpuId = shared.gpuId;
      if (shared.cpuId) p.cpuId = shared.cpuId;
      if (shared.ramGb) p.ramGb = shared.ramGb;
      if (shared.resId) p.resId = shared.resId;
      if (shared.os) p.os = shared.os;
      p.detectionConfidence = "manual";
      if (shared.targetFps) state.options.targetFps = shared.targetFps;
      if (shared.upscale) state.options.upscale = shared.upscale;
      if (shared.rt) state.options.rt = true;
      if (shared.frameGen) state.options.frameGen = true;
      if (shared.gameId) {
        state.view = "result";
        state.activeGameId = shared.gameId;
      }
      state.detection.gpuReason = "Loaded specs from shared link (no personal data included).";
    } else if (!initialStore) {
      runAutoDetect(true);
    } else {
      runAutoDetect(false);
    }

    // Check URL hash
    const hash = location.hash;
    if (hash.startsWith("#game/")) {
      const id = decodeURIComponent(hash.slice(6));
      if (getGame(id)) { state.view = "result"; state.activeGameId = id; }
    } else if (["#compare", "#report", "#legal"].includes(hash)) {
      state.view = hash.slice(1);
    }

    // Comboboxes
    bindCombobox(
      "#gpu-input", "#gpu-listbox", DATA.GPUS,
      (g) => g.name,
      (g) => `${g.vram} GB · ${g.form}`,
      (g) => {
        const p = activeProfile();
        p.gpuId = g.id;
        p.detectionConfidence = "manual";
        saveStore();
        renderAll();
      },
      (g) => state.formFilter === "all" || g.form === state.formFilter
    );
    bindCombobox(
      "#cpu-input", "#cpu-listbox", DATA.CPUS,
      (c) => c.name,
      (c) => `${c.cores}C · ${c.form}`,
      (c) => {
        const p = activeProfile();
        p.cpuId = c.id;
        p.detectionConfidence = "manual";
        saveStore();
        renderAll();
      },
      (c) => state.formFilter === "all" || c.form === state.formFilter
    );

    // Navigation & global delegation
    document.addEventListener("click", (ev) => {
      const navBtn = ev.target.closest("[data-nav]");
      if (navBtn) { ev.preventDefault(); navigate(navBtn.dataset.nav); return; }

      const favBtn = ev.target.closest("[data-fav]");
      if (favBtn) { ev.stopPropagation(); toggleFav(favBtn.dataset.fav); return; }

      const gameEl = ev.target.closest("[data-open-game]");
      if (gameEl && !ev.target.closest("button:not([data-open-game])")) { navigate("result", gameEl.dataset.openGame); return; }

      const genreBtn = ev.target.closest("[data-genre]");
      if (genreBtn) {
        const g = genreBtn.dataset.genre;
        if (state.filters.genres.has(g)) state.filters.genres.delete(g);
        else state.filters.genres.add(g);
        renderCatalogue();
        return;
      }

      const handBtn = ev.target.closest("[data-handheld]");
      if (handBtn) {
        const h = DATA.HANDHELD_PRESETS.find((x) => x.id === handBtn.dataset.handheld);
        if (h) {
          const p = activeProfile();
          Object.assign(p, { gpuId: h.gpuId, cpuId: h.cpuId, ramGb: h.ramGb, resId: h.resId, os: h.os, detectionConfidence: "manual" });
          state.formFilter = h.form;
          saveStore();
          renderAll();
          toast("Applied " + h.label + " preset");
        }
        return;
      }
    });

    document.addEventListener("keydown", (ev) => {
      if ((ev.key === "Enter" || ev.key === " ") && ev.target.matches("[data-open-game]")) {
        ev.preventDefault();
        navigate("result", ev.target.dataset.openGame);
      } else if (ev.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
        if (state.view !== "games") navigate("games");
        ev.preventDefault();
        $("#game-search").focus();
      } else if (ev.key === "Escape" && state.view === "result" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
        state.previewOverride = null;
        navigate("games");
      }
    });

    // Header / theme / spec bar
    $("#theme-toggle").addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : state.theme === "light" ? null : "dark";
      applyTheme();
      saveStore();
      toast(state.theme ? `Theme: ${state.theme}` : "Theme: system default");
    });

    $("#spec-toggle").addEventListener("click", (ev) => {
      const editor = $("#spec-editor");
      const open = editor.hidden;
      editor.hidden = !open;
      ev.currentTarget.setAttribute("aria-expanded", String(open));
      ev.currentTarget.textContent = open ? "Hide editor" : "Edit specs";
    });

    $("#profile-select").addEventListener("change", (ev) => {
      state.activeProfileId = ev.target.value;
      state.options.resId = null;
      state.previewOverride = null;
      saveStore();
      renderAll();
    });

    $("#btn-save-profile").addEventListener("click", () => {
      const box = $("#save-profile-box");
      box.hidden = false;
      const inp = $("#new-profile-name");
      inp.value = "PC " + (state.profiles.length + 1);
      inp.focus();
      inp.select();
    });
    const commitSaveProfile = () => {
      const name = $("#new-profile-name").value.trim().slice(0, 32);
      if (!name) return toast("Enter a profile name first");
      const np = { ...activeProfile(), id: "p-" + Date.now(), name };
      state.profiles.push(np);
      state.activeProfileId = np.id;
      $("#save-profile-box").hidden = true;
      saveStore();
      renderAll();
      toast("Saved profile: " + np.name);
    };
    $("#btn-confirm-save-profile").addEventListener("click", commitSaveProfile);
    $("#btn-cancel-save-profile").addEventListener("click", () => { $("#save-profile-box").hidden = true; });
    $("#new-profile-name").addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); commitSaveProfile(); }
      else if (ev.key === "Escape") { ev.stopPropagation(); $("#save-profile-box").hidden = true; }
    });

    $("#btn-delete-profile").addEventListener("click", () => {
      if (state.profiles.length <= 1) return;
      const name = activeProfile().name;
      state.profiles = state.profiles.filter((p) => p.id !== state.activeProfileId);
      state.activeProfileId = state.profiles[0].id;
      saveStore();
      renderAll();
      toast("Deleted profile: " + name);
    });

    $("#btn-copy-specs-top").addEventListener("click", () => copyText(E.formatSpecsSummary(currentSpec()), "Specs copied"));

    $("#btn-export-profiles").addEventListener("click", () => {
      const payload = JSON.stringify({
        profiles: state.profiles,
        activeProfileId: state.activeProfileId,
        favourites: state.favourites,
      }, null, 2);
      const blob = new Blob([payload], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "can-i-run-it-profiles.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Exported profiles JSON");
    });

    $("#btn-import-profiles").addEventListener("click", () => $("#import-file-input").click());
    $("#import-file-input").addEventListener("change", (ev) => {
      const file = ev.target.files && ev.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result || ""));
          if (!parsed || !Array.isArray(parsed.profiles) || !parsed.profiles.length) throw new Error("invalid");
          state.profiles = parsed.profiles.map((p) => ({
            ...defaultProfile(),
            ...p,
            gpuId: getGpu(p.gpuId).id,
            cpuId: getCpu(p.cpuId).id,
          }));
          state.activeProfileId = state.profiles.some((p) => p.id === parsed.activeProfileId)
            ? parsed.activeProfileId
            : state.profiles[0].id;
          if (Array.isArray(parsed.favourites)) state.favourites = parsed.favourites.filter((id) => getGame(id));
          saveStore();
          renderAll();
          toast("Imported " + state.profiles.length + " profile(s)");
        } catch {
          toast("Invalid profiles JSON file");
        }
      };
      reader.readAsText(file);
      ev.target.value = "";
    });

    $("#btn-autodetect").addEventListener("click", () => {
      runAutoDetect(true);
      renderAll();
      toast("Re-ran browser GPU & OS detection");
    });

    $$("[data-form]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.formFilter = btn.dataset.form;
        renderSpecBar();
      })
    );

    $("#multi-gpu-select").addEventListener("change", (ev) => {
      activeProfile().gpuId = ev.target.value;
      activeProfile().detectionConfidence = "manual";
      saveStore();
      renderAll();
    });

    $("#ram-select").addEventListener("change", (ev) => { activeProfile().ramGb = Number(ev.target.value); saveStore(); renderAll(); });
    $("#res-select").addEventListener("change", (ev) => { activeProfile().resId = ev.target.value; state.options.resId = ev.target.value; saveStore(); renderAll(); });
    $("#os-select").addEventListener("change", (ev) => { activeProfile().os = ev.target.value; saveStore(); renderAll(); });
    $("#storage-input").addEventListener("input", (ev) => {
      const v = ev.target.value.trim();
      activeProfile().freeStorageGb = v === "" ? null : Math.max(0, Number(v) || 0);
      saveStore();
      if (state.view === "result") renderResult();
    });
    $("#ram-profile").addEventListener("change", (ev) => { activeProfile().ramProfile = ev.target.value; saveStore(); renderAll(); });

    // Paste DxDiag / systeminfo parser
    $("#btn-parse-report").addEventListener("click", () => {
      const txt = $("#report-text").value;
      const parsed = E.parseSystemReport(txt, DATA.GPUS, DATA.CPUS);
      const found = [];
      const p = activeProfile();
      if (parsed.gpus.length) {
        p.gpuId = parsed.gpus[0].id;
        state.detection.detectedMultiGpus = parsed.gpus;
        found.push(parsed.gpus.length > 1 ? `${parsed.gpus.length} GPUs` : parsed.gpus[0].name);
      }
      if (parsed.cpu) { p.cpuId = parsed.cpu.id; found.push(parsed.cpu.name); }
      if (parsed.ramGb) { p.ramGb = parsed.ramGb; found.push(parsed.ramGb + " GB RAM"); }
      if (parsed.res) {
        const res = E.closestResolution(parsed.res.w, parsed.res.h, DATA.RESOLUTIONS);
        p.resId = res.id;
        found.push(res.label);
      }
      if (parsed.os) { p.os = parsed.os; found.push(parsed.os); }
      if (parsed.freeStorageGb != null) { p.freeStorageGb = parsed.freeStorageGb; found.push(parsed.freeStorageGb + " GB free"); }
      if (found.length) {
        p.detectionConfidence = "manual";
        saveStore();
        renderAll();
        $("#parse-status").textContent = "Extracted: " + found.join(" · ");
      } else {
        $("#parse-status").textContent = "Could not match any parts — try selecting them manually above.";
      }
    });

    // Catalogue filters
    $("#game-search").addEventListener("input", (ev) => { state.filters.query = ev.target.value; renderCatalogue(); });
    $("#filter-runs").addEventListener("change", (ev) => { state.filters.runsOnly = ev.target.checked; renderCatalogue(); });
    $("#filter-f2p").addEventListener("change", (ev) => { state.filters.f2pOnly = ev.target.checked; renderCatalogue(); });
    $("#filter-fav").addEventListener("change", (ev) => { state.filters.favOnly = ev.target.checked; renderCatalogue(); });
    $("#filter-measured").addEventListener("change", (ev) => { state.filters.measuredOnly = ev.target.checked; renderCatalogue(); });
    $("#filter-mode").addEventListener("change", (ev) => { state.filters.mode = ev.target.value; renderCatalogue(); });
    $("#filter-year").addEventListener("change", (ev) => { state.filters.year = ev.target.value; renderCatalogue(); });
    $("#sort-select").addEventListener("change", (ev) => { state.filters.sort = ev.target.value; renderCatalogue(); });
    $$("#target-fps-group [data-fps]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.options.targetFps = Number(btn.dataset.fps);
        renderCatalogue();
      })
    );

    const resetFilters = () => {
      state.filters.query = "";
      state.filters.genres.clear();
      state.filters.runsOnly = false;
      state.filters.f2pOnly = false;
      state.filters.favOnly = false;
      state.filters.measuredOnly = false;
      state.filters.mode = "all";
      state.filters.year = "all";
      $("#game-search").value = "";
      $("#filter-runs").checked = false;
      $("#filter-f2p").checked = false;
      $("#filter-fav").checked = false;
      $("#filter-measured").checked = false;
      $("#filter-mode").value = "all";
      $("#filter-year").value = "all";
      renderCatalogue();
    };
    $("#btn-clear-filters").addEventListener("click", resetFilters);
    $("#btn-empty-reset").addEventListener("click", resetFilters);

    // Compare controls
    $$("[data-compare]").forEach((btn) =>
      btn.addEventListener("click", () => { state.compare.mode = btn.dataset.compare; renderCompare(); })
    );
    $("#compare-game").addEventListener("change", (ev) => { state.compare.gameId = ev.target.value; renderCompare(); });
    $("#compare-preset").addEventListener("change", (ev) => { state.compare.preset = ev.target.value; renderCompare(); });

    // Report controls
    $$("[data-report]").forEach((btn) =>
      btn.addEventListener("click", () => { state.reportScope = btn.dataset.report; renderReport(); })
    );
    $("#btn-export-csv").addEventListener("click", () => copyText(lastCsv, "Report CSV copied"));

    // Clear saved data
    $("#btn-reset-local").addEventListener("click", () => {
      try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
      state.profiles = [defaultProfile()];
      state.activeProfileId = "default";
      state.favourites = [];
      state.history = [];
      state.theme = null;
      state.options.resId = null;
      state.previewOverride = null;
      applyTheme();
      runAutoDetect(true);
      renderAll();
      toast("Cleared all saved browser data");
    });

    window.addEventListener("hashchange", () => {
      const h = location.hash;
      if (h.startsWith("#game/")) {
        const id = decodeURIComponent(h.slice(6));
        if (getGame(id)) { state.view = "result"; state.activeGameId = id; renderAll(); }
      } else if (["#games", "#compare", "#report", "#legal"].includes(h)) {
        state.view = h.slice(1);
        renderAll();
      }
    });

    renderAll();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
