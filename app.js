/* Minimal UI controller for Can I Run It (zero deps, zero backend, Steam cover URLs). */
(function () {
  "use strict";

  const DATA = window.CIRI_DATA;
  const REAL = window.CIRI_REAL || null;
  const E = window.CIRI_ENGINE;
  E.applyRealData(DATA, REAL);
  const STORAGE_KEY = "ciri_spec_v2";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  const esc = (s) =>
    String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const safeUrl = (url) => {
    try {
      const u = new URL(url);
      return u.protocol === "https:" || u.protocol === "http:" ? u.href : "#";
    } catch {
      return "#";
    }
  };

  const getGpu = (id) => DATA.GPUS.find((g) => g.id === id) || DATA.GPUS.find((g) => g.id === "rtx-3060") || DATA.GPUS[0];
  const getCpu = (id) => DATA.CPUS.find((c) => c.id === id) || DATA.CPUS.find((c) => c.id === "r5-5600") || DATA.CPUS[0];
  const getGame = (id) => DATA.GAMES.find((g) => g.id === id) || null;

  const EXTRA_COVERS = {
    "valorant": "https://cmsassets.rgpub.io/sanity/images/dsfx7636/news_live/9167b57d3c081d04e75abe28387d87a27bb83953-3440x1020.jpg?w=800&fm=webp",
    "fortnite": "https://cdn1.epicgames.com/offer/fn/FNBR_0308_Winterfest_2026_FN_Logo_EGS_Launcher_Blade_2560x1440_2560x1440-993d6472adf145a990272bdc6cdfd709?resize=1&w=640&h=360&quality=medium",
    "league-of-legends": "https://cmsassets.rgpub.io/sanity/images/dsfx7636/news/565197caf987af4e4da307df6e2b235a28714736-837x469.jpg?accountingTag=LoL&w=640&fm=webp",
    "minecraft": "https://www.minecraft.net/content/dam/minecraftnet/games/minecraft/key-art/Vanilla_bundle_2.png",
    "rocket-league": "https://cdn.akamai.steamstatic.com/steam/apps/252950/header.jpg",
    "starcraft-2": "https://blz-contentstack-images.akamaized.net/v3/assets/blt9c12f249ac15c7ec/bltbe2068a317e02d9f/6966bac0fb2fd910dbda4a26/og_image.webp",
    "genshin-impact": "https://cdn1.epicgames.com/spt-assets/99dc46c68ea14324964a856d18dcac5b/genshin-impact-1hm6x.jpg",
    "alan-wake-2": "https://cdn2.unrealengine.com/00-alan-wake-2-pm-cover-3840x2160-064fe895bd97.jpg?resize=1&w=640&h=360&quality=medium",
    "escape-from-tarkov": "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/3932890/388b9e19a2d0f6acda6a5c7b5b417682fab1abdf/header.jpg",
    "gta-vi-provisional": "https://www.rockstargames.com/VI/_next/static/media/Jason_Lucia_Rooftop_With_Logos_landscape.04l3xybfa4~6m.jpg?akim=1&imdensity=1&imwidth=640",
  };

  function coverUrl(game) {
    if (EXTRA_COVERS[game.id]) return EXTRA_COVERS[game.id];
    const appid = (game.steam && game.steam.appid) || (game.storeUrl.match(/\/app\/(\d+)\//) || [])[1];
    return appid ? `https://cdn.akamai.steamstatic.com/steam/apps/${encodeURIComponent(appid)}/header.jpg` : "";
  }

  function coverMarkup(game, badgeHtml) {
    const url = coverUrl(game);
    const initials = game.title
      .replace(/[^A-Za-z0-9 ]+/g, "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join("");
    // Subtle deterministic hue for non-Steam fallback covers
    let h = 0;
    for (let i = 0; i < game.id.length; i++) h = (h * 31 + game.id.charCodeAt(i)) % 360;
    const bg = `linear-gradient(135deg, hsl(${h}, 32%, 22%), hsl(${(h + 35) % 360}, 36%, 13%))`;
    return `<div class="cover" style="background:${bg}">${
      url
        ? `<img src="${esc(url)}" alt="${esc(game.title)}" loading="lazy" decoding="async">`
        : `<div class="cover-fallback" aria-hidden="true">${esc(initials)}</div>`
    }${badgeHtml || ""}</div>`;
  }

  function defaultSpec() {
    const osInfo = E.detectOS(navigator.userAgent, navigator.platform);
    const res = E.closestResolution(window.screen ? screen.width : 1920, window.screen ? screen.height : 1080, DATA.RESOLUTIONS);
    return { gpuId: "rtx-3060", cpuId: "r5-5600", ramGb: 16, resId: res.id, os: osInfo.os, detected: false, theme: null };
  }

  function loadSpec() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!raw || typeof raw !== "object") return null;
      return { ...defaultSpec(), ...raw, gpuId: getGpu(raw.gpuId).id, cpuId: getCpu(raw.cpuId).id };
    } catch {
      return null;
    }
  }

  const stored = loadSpec();
  const state = {
    spec: stored || defaultSpec(),
      detectNote: "",
    formFilter: "all",
    view: "games",
    gameId: null,
    filters: { query: "", genre: "all", sort: "popular", runsOnly: false, measuredOnly: false },
    options: { targetFps: 60, resId: null, upscale: "off", rt: false, frameGen: false },
    compare: { mode: "gpus", gameId: DATA.GAMES[0].id, preset: "high", gpuIds: ["rtx-4060", "rtx-3060", "rx-7600", "rtx-4070"], cpuIds: ["r5-5600", "r5-7600", "i5-13600k", "r7-7800x3d"] },
  };

  const currentSpec = () => ({
    gpu: getGpu(state.spec.gpuId),
    cpu: getCpu(state.spec.cpuId),
    ramGb: Number(state.spec.ramGb) || 16,
    resId: state.spec.resId || "1080p",
    os: state.spec.os || "windows",
    freeStorageGb: null,
    ramProfile: "dual",
    detectionConfidence: state.spec.detected ? "matched" : "manual",
  });

  function saveSpec() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.spec)); } catch { /* ignore */ }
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
    toastTimer = setTimeout(() => { el.hidden = true; }, 2000);
  }

  function applyTheme() {
    if (state.spec.theme) document.documentElement.setAttribute("data-theme", state.spec.theme);
    else document.documentElement.removeAttribute("data-theme");
    $("#theme-icon").textContent = state.spec.theme === "dark" ? "☾" : state.spec.theme === "light" ? "☀" : "◐";
  }

  function detectGpu(apply) {
    let raw = "";
    try {
      const c = document.createElement("canvas");
      const gl = c.getContext("webgl2") || c.getContext("webgl") || c.getContext("experimental-webgl");
      if (gl) {
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        raw = (ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || "";
        const lose = gl.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext();
      }
    } catch { /* ignore */ }
    const hit = E.matchGpuString(raw, DATA.GPUS);
    const osInfo = E.detectOS(navigator.userAgent, navigator.platform);
    if (apply && hit.gpu) {
      state.spec.gpuId = hit.gpu.id;
      state.spec.os = osInfo.os;
      state.spec.detected = hit.confidence === "matched";
      saveSpec();
    }
    state.detectNote = hit.gpu
      ? `Detected: ${hit.gpu.name} (${hit.confidence}). CPU & RAM cannot be read by browsers.`
      : `${hit.reason}${hit.read ? ` (${hit.read})` : ""}`;
    return hit;
  }

  function bindCombobox(inputSel, listSel, items, labelFn, metaFn, onPick, filterFn) {
    const input = $(inputSel);
    const list = $(listSel);
    let shown = [];
    let hi = -1;

    const close = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); hi = -1; };
    const defaultPick = (pool) => {
      const buckets = new Map();
      for (const it of pool) {
        const key = `${it.vendor || "other"}:${it.form || "desktop"}`;
        if (!buckets.has(key)) buckets.set(key, []);
        if (buckets.get(key).length < 8) buckets.get(key).push(it);
      }
      return [...buckets.values()].flat().slice(0, 48);
    };
    const draw = (all) => {
      const pool = filterFn ? items.filter(filterFn) : items;
      shown = all ? defaultPick(pool) : E.searchItems(pool, input.value).slice(0, 16);
      if (!shown.length) {
        list.innerHTML = `<li class="opt-meta">No match</li>`;
        list.hidden = false;
        return;
      }
      hi = Math.min(hi, shown.length - 1);
      list.innerHTML = shown
        .map((it, i) => `<li role="option" data-i="${i}" aria-selected="${i === hi}"><span>${esc(labelFn(it))}</span><span class="opt-meta">${esc(metaFn(it))}</span></li>`)
        .join("");
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
    };
    const pick = (it) => { input.value = labelFn(it); close(); onPick(it); };

    input.addEventListener("focus", () => { input.select(); draw(true); });
    input.addEventListener("input", () => { hi = 0; draw(false); });
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowDown") { ev.preventDefault(); list.hidden ? draw(false) : (hi = Math.min(shown.length - 1, hi + 1), draw(false)); }
      else if (ev.key === "ArrowUp") { ev.preventDefault(); hi = Math.max(0, hi - 1); draw(false); }
      else if (ev.key === "Enter" && !list.hidden && shown[hi >= 0 ? hi : 0]) { ev.preventDefault(); pick(shown[hi >= 0 ? hi : 0]); }
      else if (ev.key === "Escape" && !list.hidden) { ev.stopPropagation(); close(); }
    });
    list.addEventListener("mousedown", (ev) => {
      const li = ev.target.closest("li[data-i]");
      if (!li) return;
      ev.preventDefault();
      if (shown[Number(li.dataset.i)]) pick(shown[Number(li.dataset.i)]);
    });
    input.addEventListener("blur", () => setTimeout(close, 150));
  }

  function fpsTone(avg, target) {
    if (avg >= target) return "great";
    if (avg >= target * 0.8) return "good";
    if (avg >= 30) return "playable";
    return "unlikely";
  }

  function statusBadge(s) {
    if (s === "pass") return `<span class="badge badge-great">✓ Pass</span>`;
    if (s === "fail") return `<span class="badge badge-unlikely">✕ Low</span>`;
    if (s === "warn") return `<span class="badge badge-playable">Check</span>`;
    return `<span class="badge badge-neutral">—</span>`;
  }

  function renderSpecBar() {
    const sp = currentSpec();
    const resObj = DATA.RESOLUTIONS.find((r) => r.id === sp.resId) || DATA.RESOLUTIONS[3];
    const shortGpu = sp.gpu.name.replace("NVIDIA GeForce ", "").replace("AMD Radeon ", "").replace("Intel ", "");
    const shortCpu = sp.cpu.name.replace("Intel Core ", "").replace("AMD ", "");
    $("#spec-summary").innerHTML =
      `<span class="pill">${esc(shortGpu)}</span>` +
      `<span class="pill">${esc(shortCpu)}</span>` +
      `<span class="pill pill-muted">${sp.ramGb} GB</span>` +
      `<span class="pill pill-muted">${resObj.w}×${resObj.h}</span>`;

    $("#gpu-input").value = sp.gpu.name;
    $("#cpu-input").value = sp.cpu.name;
    $("#ram-select").value = String(sp.ramGb);
    $("#res-select").value = sp.resId;
    $("#os-select").value = sp.os;
    $("#detect-note").textContent = state.detectNote;
  }

  function navigate(view, gameId) {
    state.view = view;
    if (view === "result" && gameId) {
      state.gameId = gameId;
      history.replaceState(null, "", "#game/" + encodeURIComponent(gameId));
    } else {
      history.replaceState(null, "", "#" + view);
    }
    render();
    window.scrollTo({ top: 0 });
  }

  function render() {
    renderSpecBar();
    $$(".nav-btn").forEach((b) => {
      const on = b.dataset.nav === state.view || (state.view === "result" && b.dataset.nav === "games");
      b.classList.toggle("active", on);
      if (on) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    ["games", "result", "compare"].forEach((v) => { $("#view-" + v).hidden = state.view !== v; });
    if (state.view === "games") renderGames();
    else if (state.view === "result") renderResult();
    else renderCompare();
  }

  function renderGames() {
    $$("#target-fps-group [data-fps]").forEach((b) => b.classList.toggle("active", Number(b.dataset.fps) === state.options.targetFps));
    const sp = currentSpec();
    const f = state.filters;
    let items = E.searchItems(DATA.GAMES, f.query).filter((g) => {
      if (f.genre !== "all" && !g.genres.includes(f.genre)) return false;
      if (f.measuredOnly && !(REAL && REAL.openml && REAL.openml[g.id])) return false;
      return true;
    });

    let rows = items.map((game) => ({
      game,
      r: E.estimateGame(game, sp, { targetFps: state.options.targetFps, resId: sp.resId }, DATA),
    }));
    if (f.runsOnly) rows = rows.filter((x) => x.r.presets.low.avg >= state.options.targetFps);

    if (f.sort === "fps") rows.sort((a, b) => b.r.presets[b.r.bestPreset].avg - a.r.presets[a.r.bestPreset].avg);
    else if (f.sort === "release") rows.sort((a, b) => b.game.releaseDate.localeCompare(a.game.releaseDate));
    else if (f.sort === "name") rows.sort((a, b) => a.game.title.localeCompare(b.game.title));
    else if (!f.query) rows.sort((a, b) => a.game.popularity - b.game.popularity);

    const hasFilter = Boolean(f.query || f.genre !== "all" || f.runsOnly || f.measuredOnly);
    $("#catalogue-count").textContent = `${rows.length} games`;
    $("#btn-clear-filters").hidden = !hasFilter;
    $("#games-empty").hidden = rows.length > 0;

    $("#games-grid").innerHTML = rows
      .map(({ game, r }) => {
        const bp = r.presets[r.bestPreset];
        const badge = `<span class="badge cover-badge badge-${r.verdict}">${esc(r.verdictMeta.label)}</span>`;
        const srcCls = r.confidence === "measured" ? "src-measured" : r.confidence === "interpolated" ? "src-interp" : "";
        const srcTxt = r.confidence === "measured" ? "Measured" : r.confidence === "interpolated" ? "Interpolated" : "Estimated";
        return `
          <article class="game-card" tabindex="0" data-open-game="${esc(game.id)}">
            ${coverMarkup(game, badge)}
            <div class="card-body">
              <div class="card-title">${esc(game.title)}</div>
              <div class="card-fps">${bp.low}–${bp.high}<small>FPS · ${esc(bp.label)}</small></div>
              <div class="card-foot">
                <span>${esc(r.bottleneckLabel)}</span>
                <span class="${srcCls}">${srcTxt}</span>
              </div>
            </div>
          </article>`;
      })
      .join("");
  }

  function renderResult() {
    const game = getGame(state.gameId) || DATA.GAMES[0];
    state.gameId = game.id;
    const sp = currentSpec();
    const resId = state.options.resId || sp.resId;
    const opts = { ...state.options, resId };
    const r = E.estimateGame(game, sp, opts, DATA);
    const bp = r.presets[r.bestPreset];
    const maxFps = Math.max(120, r.targetFps * 1.15, ...E.PRESETS.map((p) => (r.presets[p].fgAvg || r.presets[p].high) * 1.08));
    const pct = (v) => Math.max(0, Math.min(100, (v / maxFps) * 100)).toFixed(1);

    const upgrades = E.suggestUpgrades(game, sp, { ...opts, preset: r.bestPreset }, DATA, 0);
    const upRows = [...upgrades.gpu.slice(0, 2), ...upgrades.cpu.slice(0, 1)];

    const cmpRows = ["gpu", "cpu", "ram", "vram", "os"]
      .map((k) => {
        const label = { gpu: "GPU", cpu: "CPU", ram: "RAM", vram: "VRAM", os: "OS" }[k];
        const m = r.comparison.min[k];
        const rec = r.comparison.rec[k];
        return `<tr><td><strong>${label}</strong></td><td>${esc(m.actual)}</td><td>${esc(m.required)} ${statusBadge(m.status)}</td><td>${esc(rec.required)} ${statusBadge(rec.status)}</td></tr>`;
      })
      .join("");

   const confLabel = r.confidence === "measured" ? `Measured · ${r.confidenceSource.split(" (")[0]}` : r.confidence === "interpolated" ? "Interpolated" : "Estimated";
    $("#result-root").innerHTML = `
      <div class="res-topbar">
        <button class="btn btn-ghost btn-sm" type="button" data-nav="games">← Games</button>
        <div class="row">
          <button class="btn btn-secondary btn-sm" type="button" id="btn-share">Share</button>
          <a class="btn btn-primary btn-sm" href="${esc(safeUrl(game.storeUrl))}" target="_blank" rel="noopener noreferrer">Store ↗</a>
        </div>
      </div>

      <div class="panel hero">
        ${coverMarkup(game)}
        <div class="hero-body">
          <div class="hero-meta">
            <span class="badge badge-${r.verdict}">${esc(r.verdictMeta.label)}</span>
            <span class="badge badge-neutral">${esc(confLabel)}</span>
            <span class="muted">${esc(game.year)} · ${esc(game.genres.join(", "))}</span>
          </div>
          <h1 class="hero-title">${esc(game.title)}</h1>
          <div class="hero-stats">
            <div class="stat"><div class="stat-label">Best preset</div><div class="stat-val">${esc(bp.label)}</div></div>
            <div class="stat"><div class="stat-label">FPS (${esc(r.res.id)})</div><div class="stat-val num">${bp.low}–${bp.high}</div></div>
            <div class="stat"><div class="stat-label">Bottleneck</div><div class="stat-val">${esc(r.bottleneckLabel)}</div></div>
            <div class="stat"><div class="stat-label">Storage</div><div class="stat-val num">${game.storageGb} GB</div></div>
          </div>
        </div>
      </div>

      <div class="panel controls">
        <div class="field">
          <label>Target FPS</label>
          <div class="segmented">
            ${[30, 60, 120, 144, 240].map((f) => `<button type="button" class="seg-btn${opts.targetFps === f ? " active" : ""}" data-res-fps="${f}">${f}</button>`).join("")}
          </div>
        </div>
        <div class="field">
          <label for="opt-res">Resolution</label>
          <select id="opt-res" class="input input-sm">
            ${DATA.RESOLUTIONS.map((x) => `<option value="${esc(x.id)}"${x.id === resId ? " selected" : ""}>${esc(x.label)}</option>`).join("")}
          </select>
        </div>
        ${
          game.upscaling.length
            ? `<div class="field">
                <label for="opt-upscale">Upscaling</label>
                <select id="opt-upscale" class="input input-sm">
                  <option value="off"${opts.upscale === "off" ? " selected" : ""}>Off</option>
                  <option value="quality"${opts.upscale === "quality" ? " selected" : ""}>Quality</option>
                  <option value="balanced"${opts.upscale === "balanced" ? " selected" : ""}>Balanced</option>
                  <option value="performance"${opts.upscale === "performance" ? " selected" : ""}>Performance</option>
                </select>
              </div>`
            : ""
        }
        ${game.rt ? `<label class="check"><input id="opt-rt" type="checkbox"${opts.rt ? " checked" : ""}> Ray tracing</label>` : ""}
        ${game.frameGen ? `<label class="check"><input id="opt-fg" type="checkbox"${opts.frameGen ? " checked" : ""}> Frame gen</label>` : ""}
      </div>

      ${r.warnings
        .filter((w) => w.level === "err" || w.level === "warn")
        .map((w) => `<div class="warning-strip${w.level === "err" ? " err" : ""}">${esc(w.text)}</div>`)
        .join("")}

      <div class="panel section">
        <div class="section-head">
          <h2>FPS by preset</h2>
          <span class="muted">${esc(r.confidenceSource)}</span>
        </div>
        <div class="preset-list">
          ${E.PRESETS.map((p) => {
            const pr = r.presets[p];
            const tone = fpsTone(pr.avg, opts.targetFps);
            return `<div class="preset-row${p === r.bestPreset ? " best" : ""}">
              <div class="preset-name">${esc(pr.label)}${p === r.bestPreset ? `<span class="preset-tag">Best</span>` : ""}</div>
              <div class="bar-track" role="img" aria-label="${esc(pr.label)}: ${pr.low} to ${pr.high} FPS">
                <div class="bar-mark" style="left:${pct(30)}%"></div>
                <div class="bar-mark" style="left:${pct(60)}%"></div>
                <div class="bar-fill tone-${tone}" style="width:${pct(pr.low)}%"></div>
                <div class="bar-range tone-${tone}" style="left:${pct(pr.low)}%;width:${Math.max(1.5, pct(pr.high) - pct(pr.low))}%"></div>
                ${pr.fgAvg ? `<div class="bar-fg tone-${tone}" style="left:${pct(pr.high)}%;width:${Math.max(1, pct(pr.fgAvg) - pct(pr.high))}%"></div>` : ""}
              </div>
              <div class="preset-val">${pr.low}–${pr.high} FPS<small>1% low ~${pr.onePercentLow}${pr.fgAvg ? ` · FG ~${pr.fgAvg}` : ""}</small></div>
            </div>`;
          }).join("")}
        </div>
        <div class="bar-axis-wrap"><div class="bar-axis"><span style="left:${pct(30)}%">30</span><span style="left:${pct(60)}%">60</span>${maxFps >= 125 ? `<span style="left:${pct(120)}%">120</span>` : ""}</div></div>
      </div>

      <div class="panel">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Part</th><th>Your PC</th><th>Minimum</th><th>Recommended</th></tr></thead>
            <tbody>${cmpRows}</tbody>
          </table>
        </div>
        ${
          game.steam && ((game.steam.min && game.steam.min.gpuText) || (game.steam.rec && game.steam.rec.gpuText))
            ? `<div class="steam-raw">
                ${game.steam.min && game.steam.min.gpuText ? `<div><strong>Steam Min:</strong> ${esc(game.steam.min.gpuText)}${game.steam.min.cpuText ? ` · ${esc(game.steam.min.cpuText)}` : ""}</div>` : ""}
                ${game.steam.rec && game.steam.rec.gpuText ? `<div><strong>Steam Rec:</strong> ${esc(game.steam.rec.gpuText)}${game.steam.rec.cpuText ? ` · ${esc(game.steam.rec.cpuText)}` : ""}</div>` : ""}
              </div>`
            : ""
        }
      </div>

      ${
        upRows.length
          ? `<div class="panel">
              <div class="section-head" style="padding:14px 16px 8px"><h2>Upgrades (${esc(bp.label)})</h2></div>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Type</th><th>Part</th><th class="td-num">Before</th><th class="td-num">After</th><th class="td-num">Gain</th></tr></thead>
                  <tbody>${upRows
                    .map((u) => `<tr><td>${u.type}</td><td><strong>${esc(u.part.name)}</strong></td><td class="td-num">${u.before}</td><td class="td-num"><strong>${u.after}</strong></td><td class="td-num" style="color:var(--great)">+${u.gain} FPS</td></tr>`)
                    .join("")}</tbody>
                </table>
              </div>
            </div>`
          : ""
      }

      <details class="details-box">
        <summary>Details &amp; source</summary>
        <ul class="details-list">${r.explain.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>
      </details>
    `;

    $("#btn-share").addEventListener("click", () => {
      const url = location.href.split("?")[0].split("#")[0] + E.encodeShareQuery(sp, opts, game.id) + "#game/" + encodeURIComponent(game.id);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(() => toast("Share link copied")).catch(() => toast("Copy failed"));
      } else {
        toast("Copy URL from address bar");
      }
    });
    $$("[data-res-fps]").forEach((b) => b.addEventListener("click", () => { state.options.targetFps = Number(b.dataset.resFps); renderResult(); }));
    $("#opt-res").addEventListener("change", (ev) => { state.options.resId = ev.target.value; renderResult(); });
    const upEl = $("#opt-upscale");
    if (upEl) upEl.addEventListener("change", (ev) => { state.options.upscale = ev.target.value; renderResult(); });
    const rtEl = $("#opt-rt");
    if (rtEl) rtEl.addEventListener("change", (ev) => { state.options.rt = ev.target.checked; renderResult(); });
    const fgEl = $("#opt-fg");
    if (fgEl) fgEl.addEventListener("change", (ev) => { state.options.frameGen = ev.target.checked; renderResult(); });
  }

  function groupedOptions(items, labelFn) {
    const g = {};
    items.forEach((it) => { const k = (it.vendor || "other").toUpperCase(); (g[k] = g[k] || []).push(it); });
    return Object.entries(g).map(([k, list]) => `<optgroup label="${esc(k)}">${list.map((it) => `<option value="${esc(it.id)}">${esc(labelFn(it))}</option>`).join("")}</optgroup>`).join("");
  }

  function renderCompare() {
    $$("[data-compare]").forEach((b) => b.classList.toggle("active", b.dataset.compare === state.compare.mode));
    const game = getGame(state.compare.gameId) || DATA.GAMES[0];
    const sp = currentSpec();
    const preset = state.compare.preset;
    $("#compare-game").innerHTML = DATA.GAMES.map((g) => `<option value="${esc(g.id)}"${g.id === game.id ? " selected" : ""}>${esc(g.title)}</option>`).join("");
    $("#compare-preset").value = preset;

    const isGpu = state.compare.mode === "gpus";
    const list = isGpu ? state.compare.gpuIds.map(getGpu) : state.compare.cpuIds.map(getCpu);
    const pool = isGpu ? DATA.GPUS : DATA.CPUS;
    const ids = isGpu ? state.compare.gpuIds : state.compare.cpuIds;

    $("#compare-add").innerHTML = `<option value="">+ Add ${isGpu ? "GPU" : "CPU"}…</option>` +
      groupedOptions(pool.filter((x) => !ids.includes(x.id)), (x) => x.name);

    $("#compare-chips").innerHTML = list
      .map((x) => `<button type="button" class="chip" data-rm="${esc(x.id)}">${esc(x.name.replace("NVIDIA GeForce ", "").replace("AMD Radeon ", "").replace("Intel Core ", ""))} ×</button>`)
      .join("");

    const rows = list
      .map((part) => {
        const spec = isGpu ? { ...sp, gpu: part } : { ...sp, cpu: part };
        const r = E.estimateGame(game, spec, { targetFps: state.options.targetFps, resId: sp.resId }, DATA);
        return { part, pr: r.presets[preset], r };
      })
      .sort((a, b) => b.pr.avg - a.pr.avg);

    const maxFps = Math.max(60, ...rows.map((x) => x.pr.high));
    $("#compare-output").innerHTML = `<table>
      <thead><tr><th>${isGpu ? "GPU" : "CPU"}</th><th>FPS Range</th><th style="width:200px">Bar</th><th class="td-num">1% Low</th><th>Verdict</th></tr></thead>
      <tbody>${rows
        .map(({ part, pr, r }) => {
          const w = Math.max(4, Math.min(100, Math.round((pr.avg / maxFps) * 100)));
          return `<tr>
            <td><strong>${esc(part.name)}</strong></td>
            <td class="num">${pr.low}–${pr.high} FPS</td>
            <td><div class="inline-bar"><div class="tone-${fpsTone(pr.avg, state.options.targetFps)}" style="width:${w}%"></div></div></td>
            <td class="td-num">~${pr.onePercentLow}</td>
            <td><span class="badge badge-${r.verdict}">${esc(r.verdictMeta.label)}</span></td>
          </tr>`;
        })
        .join("")}</tbody>
    </table>`;
  }

  function init() {
    applyTheme();
    $("#res-select").innerHTML = DATA.RESOLUTIONS.map((r) => `<option value="${esc(r.id)}">${esc(r.label)}</option>`).join("");
    $("#genre-select").innerHTML = `<option value="all">All genres</option>` + DATA.GENRES.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join("");

    const shared = E.decodeShareQuery(location.search, DATA);
    if (shared) {
      if (shared.gpuId) state.spec.gpuId = shared.gpuId;
      if (shared.cpuId) state.spec.cpuId = shared.cpuId;
      if (shared.ramGb) state.spec.ramGb = shared.ramGb;
      if (shared.resId) state.spec.resId = shared.resId;
      if (shared.os) state.spec.os = shared.os;
      if (shared.targetFps) state.options.targetFps = shared.targetFps;
      if (shared.upscale) state.options.upscale = shared.upscale;
      if (shared.rt) state.options.rt = true;
      if (shared.frameGen) state.options.frameGen = true;
      if (shared.gameId) { state.view = "result"; state.gameId = shared.gameId; }
      state.detectNote = "Loaded specs from shared link.";
    } else {
      detectGpu(!stored);
    }

    const h = location.hash;
    if (h.startsWith("#game/")) {
      const id = decodeURIComponent(h.slice(6));
      if (getGame(id)) { state.view = "result"; state.gameId = id; }
    } else if (h === "#compare") {
      state.view = "compare";
    }

       const formLabel = (f) => (f === "laptop" ? "Laptop" : f === "handheld" ? "Handheld" : "Desktop");
    const byForm = (x) => state.formFilter === "all" || x.form === state.formFilter;
    bindCombobox("#gpu-input", "#gpu-listbox", DATA.GPUS, (g) => g.name, (g) => `${g.vram ? g.vram + " GB · " : ""}${formLabel(g.form)}`, (g) => {
      state.spec.gpuId = g.id; state.spec.detected = false; saveSpec(); render();
    }, byForm);
    bindCombobox("#cpu-input", "#cpu-listbox", DATA.CPUS, (c) => c.name, (c) => `${c.cores ? c.cores + "C · " : ""}${formLabel(c.form)}`, (c) => {
      state.spec.cpuId = c.id; saveSpec(); render();
    }, byForm);
    bindCombobox("#cpu-input", "#cpu-listbox", DATA.CPUS, (c) => c.name, (c) => `${c.cores ? c.cores + "C · " : ""}${formLabel(c.form)}`, (c) => {
      state.spec.cpuId = c.id; saveSpec(); render();
    });

    // Fallback broken cover images cleanly without broken icon
    document.addEventListener("error", (ev) => {
      if (ev.target && ev.target.tagName === "IMG" && ev.target.closest(".cover")) {
        const fb = document.createElement("div");
        fb.className = "cover-fallback";
        fb.textContent = (ev.target.alt || "?").split(/\s+/).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
        ev.target.replaceWith(fb);
      }
    }, true);

    document.addEventListener("click", (ev) => {
      const nav = ev.target.closest("[data-nav]");
      if (nav) { ev.preventDefault(); navigate(nav.dataset.nav); return; }
      const g = ev.target.closest("[data-open-game]");
      if (g) { navigate("result", g.dataset.openGame); return; }
      const rm = ev.target.closest("[data-rm]");
      if (rm) {
        const arr = state.compare.mode === "gpus" ? "gpuIds" : "cpuIds";
        if (state.compare[arr].length > 1) { state.compare[arr] = state.compare[arr].filter((x) => x !== rm.dataset.rm); renderCompare(); }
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
        navigate("games");
      }
    });

    $("#theme-toggle").addEventListener("click", () => {
      state.spec.theme = state.spec.theme === "dark" ? "light" : state.spec.theme === "light" ? null : "dark";
      applyTheme(); saveSpec();
    });
    $("#spec-toggle").addEventListener("click", (ev) => {
      const ed = $("#spec-editor");
      ed.hidden = !ed.hidden;
      ev.currentTarget.setAttribute("aria-expanded", String(!ed.hidden));
      ev.currentTarget.textContent = ed.hidden ? "Edit PC" : "Done";
    });
    $("#btn-autodetect").addEventListener("click", () => {
      const hit = detectGpu(true);
      render();
      toast(hit.gpu ? `Detected ${hit.gpu.name}` : "Could not detect GPU");
    });
    $("#ram-select").addEventListener("change", (ev) => { state.spec.ramGb = Number(ev.target.value); saveSpec(); render(); });
    $("#res-select").addEventListener("change", (ev) => { state.spec.resId = ev.target.value; state.options.resId = null; saveSpec(); render(); });
       $("#os-select").addEventListener("change", (ev) => { state.spec.os = ev.target.value; saveSpec(); render(); });
    $("#form-filter-group").addEventListener("click", (ev) => {
      const btn = ev.target.closest("button[data-form]");
      if (!btn) return;
      state.formFilter = btn.dataset.form;
      $$("#form-filter-group .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    });

    $("#game-search").addEventListener("input", (ev) => { state.filters.query = ev.target.value; renderGames(); });
    $("#genre-select").addEventListener("change", (ev) => { state.filters.genre = ev.target.value; renderGames(); });
    $("#sort-select").addEventListener("change", (ev) => { state.filters.sort = ev.target.value; renderGames(); });
    $("#filter-runs").addEventListener("change", (ev) => { state.filters.runsOnly = ev.target.checked; renderGames(); });
    $("#filter-measured").addEventListener("change", (ev) => { state.filters.measuredOnly = ev.target.checked; renderGames(); });
    $$("#target-fps-group [data-fps]").forEach((b) => b.addEventListener("click", () => { state.options.targetFps = Number(b.dataset.fps); renderGames(); }));

    const reset = () => {
      state.filters = { query: "", genre: "all", sort: "popular", runsOnly: false, measuredOnly: false };
      $("#game-search").value = "";
      $("#genre-select").value = "all";
      $("#sort-select").value = "popular";
      $("#filter-runs").checked = false;
      $("#filter-measured").checked = false;
      renderGames();
    };
    $("#btn-clear-filters").addEventListener("click", reset);
    $("#btn-empty-reset").addEventListener("click", reset);

    $$("[data-compare]").forEach((b) => b.addEventListener("click", () => { state.compare.mode = b.dataset.compare; renderCompare(); }));
    $("#compare-game").addEventListener("change", (ev) => { state.compare.gameId = ev.target.value; renderCompare(); });
    $("#compare-preset").addEventListener("change", (ev) => { state.compare.preset = ev.target.value; renderCompare(); });
    $("#compare-add").addEventListener("change", (ev) => {
      if (!ev.target.value) return;
      const arr = state.compare.mode === "gpus" ? "gpuIds" : "cpuIds";
      if (!state.compare[arr].includes(ev.target.value)) state.compare[arr].push(ev.target.value);
      renderCompare();
    });

    window.addEventListener("hashchange", () => {
      const hash = location.hash;
      if (hash.startsWith("#game/")) {
        const id = decodeURIComponent(hash.slice(6));
        if (getGame(id)) { state.view = "result"; state.gameId = id; render(); }
      } else if (hash === "#compare" || hash === "#games") {
        state.view = hash.slice(1);
        render();
      }
    });

    render();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
