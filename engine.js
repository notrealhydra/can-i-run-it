/* Pure estimation, fuzzy search, WebGL GPU matching, DxDiag parsing, and share-link engine. */
(function (root) {
  "use strict";

  const MODEL_VERSION = "0.1.0-placeholder";
  const PRESETS = ["low", "medium", "high", "ultra"];
  const PRESET_LABEL = { low: "Low", medium: "Medium", high: "High", ultra: "Ultra" };
  const PRESET_GPU_MULT = { low: 1.55, medium: 1.25, high: 1.0, ultra: 0.72 };
  const PRESET_CPU_MULT = { low: 1.18, medium: 1.1, high: 1.0, ultra: 0.9 };
  const PRESET_VRAM_DELTA = { low: -1.3, medium: -0.6, high: 0, ultra: 1.4 };
  const UPSCALE_MULT = { off: 1.0, quality: 1.3, balanced: 1.48, performance: 1.7 };
  const RAM_PROFILE_MULT = { single: 0.88, dual: 1.0, fast: 1.06 };
  const VERDICT_META = {
    great: { label: "Runs great", icon: "✓", rank: 4 },
    good: { label: "Runs well", icon: "●", rank: 3 },
    playable: { label: "Playable", icon: "◐", rank: 2 },
    unlikely: { label: "Unlikely to run well", icon: "✕", rank: 1 },
  };

  function normalize(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    if (Math.abs(a.length - b.length) > 2) return 99;
    const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = dp[0];
      dp[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const cur = dp[j];
        dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = cur;
      }
    }
    return dp[b.length];
  }

  function scoreMatch(item, query) {
    const q = normalize(query);
    if (!q) return 1;
    const qCompact = q.replace(/\s+/g, "");
    const hay = [item.name || item.title || "", ...(item.aliases || []), ...(item.genres || [])];
    let best = 0;

    for (const raw of hay) {
      const n = normalize(raw);
      if (!n) continue;
      const nCompact = n.replace(/\s+/g, "");
          if (n === q || nCompact === qCompact) best = Math.max(best, 100);
      else if (n.startsWith(q) || nCompact.startsWith(qCompact)) best = Math.max(best, 85);
      else if ((" " + n + " ").includes(" " + q + " ")) best = Math.max(best, 78);
      else if (n.includes(q) || nCompact.includes(qCompact)) best = Math.max(best, 70);
      else {
        const qTokens = q.split(" ");
        const nTokens = n.split(" ");
        const matched = qTokens.filter((qt) =>
          nTokens.some((nt) => nt.startsWith(qt) || (qt.length >= 3 && levenshtein(qt, nt) <= (qt.length >= 6 ? 2 : 1)))
        );
        if (matched.length === qTokens.length) best = Math.max(best, 55);
      }
    }
    return best;
  }

  function searchItems(items, query, filterFn) {
    const list = filterFn ? items.filter(filterFn) : items;
    if (!normalize(query)) return list.slice();
    return list
      .map((item) => ({ item, score: scoreMatch(item, query) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.item);
  }

  function detectOS(ua, platform) {
    const s = String(ua || "");
    const p = String(platform || "");
    if (/SteamOS|Valve Steam/i.test(s)) return { os: "steamos", version: "SteamOS", raw: s, confidence: "detected" };
    if (/Windows NT 10\.0/i.test(s)) return { os: "windows", version: "Windows 10/11", raw: s, confidence: "detected" };
    if (/Windows/i.test(s)) return { os: "windows", version: "Windows", raw: s, confidence: "detected" };
    if (/Mac OS X ([\d_]+)/i.test(s)) {
      const m = s.match(/Mac OS X ([\d_]+)/i);
      return { os: "macos", version: "macOS " + m[1].replace(/_/g, "."), raw: s, confidence: "detected" };
    }
    if (/Mac/i.test(p)) return { os: "macos", version: "macOS", raw: p, confidence: "guessed" };
    if (/Linux/i.test(s) || /Linux/i.test(p)) return { os: "linux", version: "Linux", raw: s, confidence: "detected" };
    return { os: "windows", version: "Unknown (defaulted to Windows)", raw: s || p, confidence: "unknown" };
  }

  function cleanWebGlRenderer(raw) {
    return String(raw || "")
      .replace(/\((?:r|tm|c)\)|[®™]/gi, " ")
      .replace(/\b(?:ANGLE(?:\s+Metal\s+Renderer:?)?|Direct3D\w*|D3D\w*|OpenGL(?:\s+ES)?|Vulkan(?:\s+[\d.]+)?|Metal|vs_\d+_\d+|ps_\d+_\d+|pci(?:e)?(?:\s+device)?|sse\d*|unspecified\s+version|0x[0-9a-f]+|#[0-9a-fx]+#)\b/gi, " ")
      .replace(/[()/,:-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function matchGpuString(rawRenderer, gpus, preferForm) {
    const raw = String(rawRenderer || "").trim();
    if (!raw) {
      return { gpu: null, confidence: "unknown", read: "", cleaned: "", reason: "WebGL did not expose a renderer string." };
    }
    const cleaned = cleanWebGlRenderer(raw);
    const norm = normalize(cleaned);
    if (
      !norm ||
      /^(?:apple\s+)+gpu$/.test(norm) ||
      /^(?:webkit webgl|mozilla|google|generic)$/.test(norm) ||
      /\b(swiftshader|llvmpipe|softpipe|basic render driver|software rasterizer|virtualbox|vmware)\b/.test(norm)
    ) {
      return { gpu: null, confidence: "unknown", read: raw, cleaned, reason: "Browser hid or virtualized the GPU name. Pick your card manually." };
    }
    const wantsLaptop =
      /\b(laptop|mobile|max q|maxq|notebook)\b/.test(norm) ||
      /\b(?:(?:rtx|gtx|rx)\s*\d{3,4}(?:ti|xt|s)?m|radeon\s*\d{3}m|iris\s*xe|arc\s*1[34]0v)\b/.test(norm) ||
      preferForm === "laptop";
    const vendorMatch = norm.match(/\b(nvidia|amd|intel|apple)\b/);
    const rawVendor = vendorMatch ? vendorMatch[1] : null;

    // Explicit model number check first (preserves variants and avoids noise from driver strings).
    const modelPatterns = [
      /\b(rtx)\s*(\d{4})\s*(ti\s*super|ti|super|ada|d|m|a)?\b/i,
      /\b(rtx)\s*(a\d{4})\b/i,
      /\b(gtx)\s*(\d{3,4})\s*(ti|super|m)?\b/i,
      /\b(gt)\s*(\d{3,4})\b/i,
      /\b(rx)\s*(\d{3,4})\s*(xtx|xt|gre|m\s*xt|m|s)?\b/i,
      /\b(arc)\s*([ab]\d{3}m?|1[34]0v|graphics)\b/i,
      /\b(radeon)\s*(\d{3}m)\b/i,
      /\b(radeon)\s*(?:rx\s*)?(vega\s*\d{1,2})\b/i,
      /\b(iris)\s*(xe(?:\s*max)?|plus(?:\s*\d{3})?|pro(?:\s*p?\d{3,4})?)\b/i,
      /\b(uhd)\s*(?:graphics\s*)?(\d{3,4})?\b/i,
      /\b(hd)\s*(?:graphics\s*)?(\d{3,4})\b/i,
      /\b(apple)\s*(m[1-5])(?:\s*(pro|max|ultra))?\b/i,
      /\b(mx\s*\d{3})\b/i,
      /\b(vangogh|aerith|steam\s*deck)\b/i,
      /\b(z[12]\s*extreme|z1)\b/i,
    ];

    let exactToken = "";
    for (const re of modelPatterns) {
      const m = cleaned.match(re);
      if (m) {
        exactToken = normalize(m[0]);
        break;
      }
    }

    let candidates = exactToken ? searchItems(gpus, exactToken) : searchItems(gpus, norm);
    if (!candidates.length && exactToken && /^hd\s/.test(exactToken)) candidates = searchItems(gpus, "u" + exactToken);
    if (!candidates.length && /^uhd(?:\s+graphics)?$/.test(exactToken)) candidates = searchItems(gpus, "uhd 630");
    if (!candidates.length) {
      return {
        gpu: null,
        confidence: "unknown",
        read: raw,
        cleaned,
        reason: "Browser reported an unrecognised GPU string. Pick your card manually.",
      };
    }

    const baseToken = wantsLaptop && exactToken.endsWith("m") ? exactToken.replace(/m$/, "").trim() : exactToken;
    const tokCompact = exactToken.replace(/\s+/g, "");
    const baseCompact = baseToken.replace(/\s+/g, "");
    const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const tail = "(?:\\s+(?:\\d{1,2}gb|\\d+\\s+core|graphics|gpu|laptop|mobile|integrated|desktop|with|max\\s+q(?:\\s+design)?|maxq|generation))*\\s*$";
    const exactRe = exactToken ? new RegExp("\\b" + escRe(exactToken) + tail) : null;
    const baseRe = baseToken ? new RegExp("\\b" + escRe(baseToken) + tail) : null;
    const idxMap = new Map(gpus.map((g, i) => [g.id, i]));

    // Rank exact model boundary > vendor > form factor > curated > catalog order.
    const ranked = candidates
      .map((g) => {
        const gn = normalize(g.name.replace(/\b(series|edition)\b/gi, " "));
        const isLap = g.form === "laptop";
        const formOk = wantsLaptop ? isLap : !isLap;
        const vendorOk = !rawVendor || g.vendor === rawVendor;
        const exact = Boolean(
          exactToken &&
            (exactRe.test(gn) ||
              (wantsLaptop && isLap && baseRe.test(gn)) ||
              (g.aliases || []).some((a) => {
                const ac = normalize(a).replace(/\s+/g, "");
                return ac === tokCompact || (wantsLaptop && isLap && ac === baseCompact);
              }))
        );
        return { gpu: g, exact, vendorOk, formOk, curated: !g.id.startsWith("pcgb-"), idx: idxMap.get(g.id) ?? 99999 };
      })
      .sort(
        (a, b) =>
          b.exact - a.exact ||
          b.vendorOk - a.vendorOk ||
          b.formOk - a.formOk ||
          b.curated - a.curated ||
          a.idx - b.idx
      );

    const picked = ranked[0];
    const exactVendor = ranked.filter((r) => r.exact && r.vendorOk);
    const uniqueForm =
      exactVendor.length > 0 &&
      exactVendor.every((r) => r.gpu.form === exactVendor[0].gpu.form) &&
      !(picked.gpu.form === "laptop" && !wantsLaptop && /\b(laptop|mobile)\b/i.test(picked.gpu.name));
    const vague = /^(?:uhd(?:\s+graphics)?|arc\s+graphics)$/.test(exactToken);
    const confidence = exactToken && picked.exact && (picked.formOk || uniqueForm) && !vague ? "matched" : "guessed";
    const reason =
      confidence === "matched"
        ? "Matched exact model token from browser renderer string."
        : "Closest match from browser string — verify exact model and laptop vs desktop variant.";
    return { gpu: picked.gpu, confidence, read: raw, cleaned, reason };
  }

  function parseSystemReport(text, gpus, cpus) {
    const src = String(text || "").slice(0, 120000);
    const result = { gpus: [], cpu: null, ramGb: null, res: null, os: null, freeStorageGb: null };
    if (!src.trim()) return result;

    // Extract GPU lines from DxDiag ("Card name:"), systeminfo, or lspci ("VGA compatible controller:").
    const gpuLines = [];
    for (const line of src.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:Card name|Adapter Description|Chipset Model|VGA compatible controller|3D controller|GPU)\s*[:=]\s*(.+)$/i);
      if (m) gpuLines.push(m[1].trim());
    }
    const seenGpu = new Set();
    for (const gl of gpuLines) {
      const hit = matchGpuString(gl, gpus);
      if (hit.gpu && !seenGpu.has(hit.gpu.id)) {
        seenGpu.add(hit.gpu.id);
        result.gpus.push(hit.gpu);
      }
    }
    if (!result.gpus.length) {
      const fallbackGpu = matchGpuString(src, gpus);
      if (fallbackGpu.gpu) result.gpus.push(fallbackGpu.gpu);
    }

    // CPU extraction
    for (const line of src.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:Processor|Model name|CPU|Chip)\s*[:=]\s*(.+)$/i);
      if (m) {
        const cpuStr = m[1].replace(/\b(Intel|AMD|Core|Ryzen|CPU|Processor|with|Radeon|Graphics|\(R\)|\(TM\))\b/gi, " ");
        const hits = searchItems(cpus, cpuStr);
        if (hits.length) {
          result.cpu = hits[0];
          break;
        }
      }
    }
    if (!result.cpu) {
      const cm = src.match(/\b(i[3579][-\s]?\d{4,5}[a-z]{0,2}|ryzen\s*[3579]\s*\d{4}[a-z0-9]{0,3}|[579]\d{3}x3d)\b/i);
      if (cm) {
        const hits = searchItems(cpus, cm[1]);
        if (hits.length) result.cpu = hits[0];
      }
    }

    // RAM extraction (MB or GB)
    const ramMb = src.match(/(?:Memory|Total Physical Memory)\s*[:=]\s*([\d,]+)\s*MB/i);
    const ramGb = src.match(/(?:Memory|RAM|Total Physical Memory|MemTotal)\s*[:=]?\s*(\d{1,3})\s*GB/i);
    if (ramMb) {
      const gb = Number(ramMb[1].replace(/,/g, "")) / 1024;
      if (gb >= 2 && gb <= 256) result.ramGb = Math.round(gb / 4) * 4 || 4;
    } else if (ramGb) {
      const gb = Number(ramGb[1]);
      if (gb >= 2 && gb <= 256) result.ramGb = gb;
    }

    // Resolution extraction
    const resM = src.match(/(?:Current Mode|Resolution)\s*[:=]\s*(\d{3,4})\s*[x×]\s*(\d{3,4})/i);
    if (resM) result.res = { w: Number(resM[1]), h: Number(resM[2]) };

    // OS extraction
    if (/SteamOS/i.test(src)) result.os = "steamos";
    else if (/Windows/i.test(src)) result.os = "windows";
    else if (/macOS|Mac OS X/i.test(src)) result.os = "macos";
    else if (/Linux|Ubuntu|Fedora|Arch/i.test(src)) result.os = "linux";

    // Free space extraction
    const freeM = src.match(/Free Space\s*[:=]\s*([\d.,]+)\s*(GB|TB)/i);
    if (freeM) {
      const n = Number(freeM[1].replace(/,/g, ""));
      if (!Number.isNaN(n)) result.freeStorageGb = Math.round(freeM[2].toUpperCase() === "TB" ? n * 1000 : n);
    }

    return result;
  }

  function closestResolution(w, h, resolutions) {
    const px = Number(w) * Number(h);
    if (!px || !Number.isFinite(px)) return resolutions.find((r) => r.id === "1080p") || resolutions[0];
    return resolutions.reduce((best, r) =>
      Math.abs(r.w * r.h - px) < Math.abs(best.w * best.h - px) ? r : best
    );
  }

  function resolveUpscaler(game, gpu, requestedMode) {
    const mode = requestedMode && UPSCALE_MULT[requestedMode] ? requestedMode : "off";
    if (mode === "off" || !game.upscaling || !game.upscaling.length) {
      return { active: false, tech: null, mode: "off", mult: 1.0 };
    }
    let tech = game.upscaling[0];
    if (gpu && gpu.vendor === "nvidia" && game.upscaling.includes("dlss")) tech = "dlss";
    else if (gpu && gpu.vendor === "intel" && game.upscaling.includes("xess")) tech = "xess";
    else if (game.upscaling.includes("fsr")) tech = "fsr";
    return { active: true, tech: tech.toUpperCase(), mode, mult: UPSCALE_MULT[mode] };
  }

  function estimatePreset(game, spec, options, preset, resolutions) {
    const gpu = spec.gpu;
    const cpu = spec.cpu;
    const res = resolutions.find((r) => r.id === (options.resId || spec.resId)) || resolutions.find((r) => r.id === "1080p");
    const ramGb = Number(spec.ramGb) || 16;
    const ramProfile = RAM_PROFILE_MULT[spec.ramProfile] ? spec.ramProfile : "dual";
    const rtOn = Boolean(options.rt && game.rt);
    const upscaler = resolveUpscaler(game, gpu, options.upscale);

    // GPU limit
    let gpuLimit = game.baseGpuFps * (gpu.score / 100) * PRESET_GPU_MULT[preset] * res.gpuMult * upscaler.mult;
    if (rtOn) {
      const rtMult = gpu.rt ? 0.65 : 0.35;
      gpuLimit *= rtMult;
    }

    // CPU limit
    let cpuLimit = game.baseCpuFps * (cpu.score / 100) * PRESET_CPU_MULT[preset] * RAM_PROFILE_MULT[ramProfile];
    if (rtOn) cpuLimit *= 0.9;

    // RAM penalty
    let ramMult = 1.0;
    if (ramGb < game.minRamGb) ramMult = 0.62;
    else if (ramGb < game.recRamGb) ramMult = 0.9;

    // VRAM pressure penalty
    const expectedVram = Math.max(0.8, +(game.vramBase + PRESET_VRAM_DELTA[preset] + res.vramDelta + (rtOn ? 1.5 : 0)).toFixed(1));
    let vramMult = 1.0;
    if (gpu.vram < expectedVram) {
      const deficit = expectedVram - gpu.vram;
      vramMult = Math.max(0.55, 1 - deficit * 0.12);
    }

    const baseLimit = Math.min(gpuLimit, cpuLimit);
    let rawAvg = baseLimit * ramMult * vramMult;

    let bottleneck = gpuLimit <= cpuLimit ? "gpu" : "cpu";
    if (vramMult <= 0.85) bottleneck = "vram";
    else if (ramMult < 0.8) bottleneck = "ram";

    let capped = false;
    if (game.frameCap && rawAvg > game.frameCap) {
      rawAvg = game.frameCap;
      bottleneck = "cap";
      capped = true;
    }

    const avg = Math.max(1, Math.round(rawAvg));
    const spread = vramMult < 1 || ramMult < 1 || spec.detectionConfidence === "unknown" ? 0.18 : 0.12;
    const low = Math.max(1, Math.round(avg * (1 - spread)));
    const high = game.frameCap ? Math.min(game.frameCap, Math.round(avg * (1 + spread))) : Math.round(avg * (1 + spread));
    const lowFactor = bottleneck === "vram" || bottleneck === "ram" ? 0.5 : bottleneck === "cpu" ? 0.64 : 0.72;
    const onePercentLow = Math.max(1, Math.round(avg * lowFactor));

    const fgActive = Boolean(options.frameGen && game.frameGen);
    const fgAvg = fgActive ? Math.round(avg * 1.65) : null;

    return {
      preset,
      label: PRESET_LABEL[preset],
      avg,
      low,
      high,
      onePercentLow,
      gpuLimit: Math.round(gpuLimit),
      cpuLimit: Math.round(cpuLimit),
      expectedVram,
      vramRatio: expectedVram / Math.max(1, gpu.vram),
      ramMult,
      vramMult,
      bottleneck,
      capped,
      fgAvg,
      upscaler,
    };
  }

  function passFail(actual, required, labelActual, labelRequired) {
    if (actual == null || required == null) return { status: "unknown", actual: labelActual, required: labelRequired };
    return { status: actual >= required ? "pass" : "fail", actual: labelActual, required: labelRequired };
  }

  function applyRealData(data, real) {
    if (!real || !data || data.__realApplied) return data;
    data.__realApplied = true;
    // Apply PCGameBenchmarks (CC BY 4.0) real G3D Mark scores & extra gaming GPUs.
    if (real.pcgb) {
      const refG3d = real.pcgb.refG3d || 16749;
      if (real.pcgb.gpuById) {
        for (const g of data.GPUS) {
          const g3d = real.pcgb.gpuById[g.id];
          if (g3d > 0) {
            g.g3d = g3d;
            g.score = Math.max(4, Math.round((g3d / refG3d) * 100));
            g.source = "pcgb-cc-by-4.0";
          }
        }
      }
      if (Array.isArray(real.pcgb.extraGpus)) {
        const seenG = new Set(data.GPUS.map((x) => x.id));
        for (const row of real.pcgb.extraGpus) {
          const [id, name, vendor, form, score, vram, rt, g3d] = row;
          if (!seenG.has(id)) {
            seenG.add(id);
            data.GPUS.push({ id, name, vendor, form, score, vram, rt: Boolean(rt), g3d, msrp: 0, aliases: [], source: "pcgb-cc-by-4.0" });
          }
        }
      }
      if (real.pcgb.games) {
        for (const game of data.GAMES) {
          const pg = real.pcgb.games[game.id];
          if (!pg) continue;
          game.pcgb = pg;
          if (pg.base3060 > 0) game.baseGpuFps = pg.base3060;
        }
      }
    }
    // Attach real CC0 Blender Open Data records & extra consumer CPUs.
    if (real.blender) {
      for (const g of data.GPUS) {
        const b = real.blender.gpu && real.blender.gpu[g.id];
        if (b) { g.blender = b; if (!g.g3d) g.source = "blender-cc0"; }
      }
      for (const c of data.CPUS) {
        const b = real.blender.cpu && real.blender.cpu[c.id];
        if (b) { c.blender = b; c.source = "blender-cc0"; }
      }
      if (Array.isArray(real.blender.extraCpus)) {
        const seenC = new Set(data.CPUS.map((x) => x.id));
        for (const row of real.blender.extraCpus) {
          const [id, name, vendor, form, score, cores, bScore, bVer, bN] = row;
          if (!seenC.has(id)) {
            seenC.add(id);
            data.CPUS.push({
              id, name, vendor, form, score, cores, avx2: true, msrp: 0, aliases: [],
              blender: { score: bScore, backend: "CPU", version: bVer, samples: bN, device: name, full: true },
              source: "blender-cc0",
            });
          }
        }
      }
    }
    // Overlay official Steam appdetails requirements onto matched games.
    if (real.steam) {
      for (const game of data.GAMES) {
        const s = real.steam[game.id];
        if (!s) continue;
        game.steam = s;
        game.source = "steam-appdetails";
        if (typeof s.isFree === "boolean") game.f2p = s.isFree;
        if (s.min && s.min.ramGb) game.minRamGb = s.min.ramGb;
        if (s.rec && s.rec.ramGb) game.recRamGb = s.rec.ramGb;
        if (s.min && s.min.storageGb) game.storageGb = s.min.storageGb;
        if (s.min && s.min.ssd) game.ssdRequired = true;
        if (s.rec && s.rec.ssd) game.ssdRequired = true;
        if (Array.isArray(s.oses) && s.oses.length) {
          const merged = new Set(s.oses);
          if (game.oses.includes("steamos") && (!game.antiCheat || !/blocks/i.test(game.antiCheat))) merged.add("steamos");
          game.oses = Array.from(merged);
        }
      }
    }
    return data;
  }

  function lookupOpenML(real, gameId, gpuId, cpuId, data) {
    const gmap = real && real.openml && real.openml[gameId];
    if (!gmap) return null;
    const gpuRow = gmap[gpuId];
    if (gpuRow && gpuRow[cpuId]) {
      const [med, ultra] = gpuRow[cpuId];
      if (med && ultra) return { kind: "measured", med, ultra, source: "OpenML fps_benchmark (44992, CC BY)" };
    }
    if (gpuRow) {
      // Closest CPU score in the same game for this exact GPU
      const targetCpu = data.CPUS.find((c) => c.id === cpuId);
      const entries = Object.entries(gpuRow)
        .map(([cid, pair]) => ({ cpu: data.CPUS.find((c) => c.id === cid), pair }))
        .filter((x) => x.cpu && x.pair && x.pair[0] && x.pair[1]);
      if (entries.length && targetCpu) {
        entries.sort((a, b) => Math.abs(a.cpu.score - targetCpu.score) - Math.abs(b.cpu.score - targetCpu.score));
        const best = entries[0];
        const ratio = Math.max(0.65, Math.min(1.25, targetCpu.score / best.cpu.score));
        return {
          kind: "interpolated",
          med: Math.round(best.pair[0] * ratio),
          ultra: Math.round(best.pair[1] * ratio),
          refPart: best.cpu.name,
          source: "Interpolated from OpenML 44992 (CC BY)",
        };
      }
    }
    return null;
  }

  function lookupVerified(benchmarks, gameId, spec, opts) {
    const store = benchmarks || root.CIRI_BENCHMARKS;
    if (!store || !Array.isArray(store.ENTRIES) || !store.ENTRIES.length) return null;
    const resId = opts.resId || spec.resId || "1080p";
    const up = opts.upscale || "off";
    const rt = Boolean(opts.rt);
    const sameGpu = store.ENTRIES.filter((e) =>
      e.gameId === gameId && e.gpuId === spec.gpu.id && e.resId === resId &&
      (e.upscale || "off") === up && Boolean(e.rt) === rt
    );
    if (!sameGpu.length) return null;
    const exactCpu = sameGpu.filter((e) => e.cpuId === spec.cpu.id);
    const rows = exactCpu.length ? exactCpu : sameGpu;
    const byPreset = {};
    for (const r of rows) byPreset[r.preset] = r;
    const first = rows[0];
    const tag = first.source === "openbenchmarking" ? "OpenBenchmarking" : first.source === "teamkelp" ? "TeamKelp" : "Community";
    const tool = first.tool ? ` (${first.tool})` : "";
    return {
      kind: exactCpu.length ? "measured" : "interpolated",
      byPreset,
      source: exactCpu.length ? `${tag}${tool}` : `Same GPU via ${tag}${tool}`,
    };
  }

  function estimateGame(game, spec, options, data, real, benchmarks) {
    const opts = Object.assign({ targetFps: 60, resId: spec.resId, upscale: "off", rt: false, frameGen: false }, options || {});
    const targetFps = Number(opts.targetFps) || 60;
    const resolutions = data.RESOLUTIONS;
    const res = resolutions.find((r) => r.id === opts.resId) || resolutions.find((r) => r.id === "1080p");

    const presets = {};
    for (const p of PRESETS) {
      presets[p] = estimatePreset(game, spec, opts, p, resolutions);
    }

    // Tier 1 / Tier 2: Use real measured OpenML 44992 data at native 1080p, or scale from it when res/upscale/RT changes.
    let confidence = game.status === "upcoming" ? "provisional" : "estimated";
    let confidenceSource = game.pcgb
      ? "PCGameBenchmarks (CC BY 4.0) calibrated model"
      : game.source === "steam-appdetails"
      ? "Model estimate + official Steam requirements"
      : "Model estimate (placeholder baselines)";
    const isNative1080 = res.id === "1080p" && (!opts.upscale || opts.upscale === "off") && !opts.rt && (spec.ramProfile || "dual") === "dual";
    const hasMinRam = (Number(spec.ramGb) || 16) >= game.minRamGb;
   const verified = lookupVerified(benchmarks, game.id, spec, opts);
    if (verified) {
      const spread = verified.kind === "measured" ? 0.04 : 0.1;
      for (const p of PRESETS) {
        const e = verified.byPreset[p];
        if (!e) continue;
        const avg = Math.max(1, Math.round(e.avgFps));
        presets[p].avg = avg;
        presets[p].low = Math.max(1, Math.round(avg * (1 - spread)));
        presets[p].high = game.frameCap ? Math.min(game.frameCap, Math.round(avg * (1 + spread))) : Math.round(avg * (1 + spread));
        if (e.onePercentLow) presets[p].onePercentLow = Math.round(e.onePercentLow);
        if (opts.frameGen && game.frameGen) presets[p].fgAvg = Math.round(avg * 1.65);
      }
      confidence = verified.kind;
      confidenceSource = verified.source;
    }
    const oml = !verified && hasMinRam ? lookupOpenML(real || root.CIRI_REAL, game.id, spec.gpu.id, spec.cpu.id, data) : null;
    if (oml) {
      const upscaler = resolveUpscaler(game, spec.gpu, opts.upscale);
      const rtScale = opts.rt && game.rt ? (spec.gpu.rt ? 0.65 : 0.35) : 1.0;
      const ramScale = RAM_PROFILE_MULT[spec.ramProfile] || 1.0;
      // Scale real 1080p measured anchor by resolution, upscaling & RT when user changes those settings.
      const gpuScale = isNative1080 ? 1.0 : Math.max(0.25, res.gpuMult * upscaler.mult * rtScale);
      const scaleVal = (v) => {
        const scaled = v * (gpuScale < 1 ? gpuScale : Math.min(gpuScale, 1 + (gpuScale - 1) * 0.65)) * ramScale;
        return Math.max(1, Math.round(game.frameCap ? Math.min(game.frameCap, scaled) : scaled));
      };
      const med = scaleVal(oml.med);
      const ultra = Math.min(med, scaleVal(oml.ultra));
      const high = Math.max(ultra, Math.round((med + ultra) / 2));
      const low = Math.max(1, Math.round(game.frameCap ? Math.min(game.frameCap, med * 1.18) : med * 1.18));
      const exactMeasured = isNative1080 && oml.kind === "measured";
      const spread = exactMeasured ? 0.06 : 0.12;
      const vals = { low, medium: med, high, ultra };
      for (const p of PRESETS) {
        const avg = vals[p];
        presets[p].avg = avg;
        presets[p].low = Math.max(1, Math.round(avg * (1 - spread)));
        presets[p].high = game.frameCap ? Math.min(game.frameCap, Math.round(avg * (1 + spread))) : Math.round(avg * (1 + spread));
        presets[p].onePercentLow = Math.max(1, Math.round(avg * (exactMeasured ? 0.72 : 0.68)));
        if (opts.frameGen && game.frameGen) presets[p].fgAvg = Math.round(avg * 1.65);
      }
      confidence = exactMeasured ? "measured" : "interpolated";
      confidenceSource = exactMeasured
        ? oml.source
        : "Scaled from OpenML 44992 1080p data (CC BY)" + (oml.refPart ? " · nearest CPU: " + oml.refPart : "");
    }

    // Best preset: highest preset meeting target FPS (fallback: low).
    let bestPreset = "low";
    for (const p of ["ultra", "high", "medium", "low"]) {
      if (presets[p].avg >= targetFps) {
        bestPreset = p;
        break;
      }
    }

    const chosen = presets[bestPreset];
    let verdict = "unlikely";
    if (presets.high.avg >= targetFps && presets.high.low >= targetFps * 0.85) verdict = "great";
    else if (presets.medium.avg >= targetFps || (presets.low.avg >= targetFps && bestPreset === "low")) verdict = "good";
    else if (presets.low.avg >= Math.min(30, targetFps * 0.5)) verdict = "playable";

    // Min / Rec comparisons
    const makeTier = (tier) => {
      const reqGpu = data.GPUS.find((g) => g.id === tier.gpuId);
      const reqCpu = data.CPUS.find((c) => c.id === tier.cpuId);
      return {
        gpu: passFail(spec.gpu.score, reqGpu ? reqGpu.score : null, spec.gpu.name, reqGpu ? reqGpu.name : "—"),
        cpu: passFail(spec.cpu.score, reqCpu ? reqCpu.score : null, spec.cpu.name, reqCpu ? reqCpu.name : "—"),
        ram: passFail(spec.ramGb, tier.ramGb, spec.ramGb + " GB", tier.ramGb + " GB"),
        vram: passFail(spec.gpu.vram, tier.vramGb, spec.gpu.vram + " GB", tier.vramGb + " GB"),
        storage:
          spec.freeStorageGb == null
            ? { status: "unknown", actual: "Not entered", required: game.storageGb + " GB" }
            : passFail(spec.freeStorageGb, game.storageGb, spec.freeStorageGb + " GB free", game.storageGb + " GB"),
        os: {
          status: game.oses.includes(spec.os) ? "pass" : game.antiCheat && (spec.os === "linux" || spec.os === "steamos") ? "fail" : "warn",
          actual: spec.os,
          required: game.oses.join(", "),
        },
      };
    };

    const warnings = [];
    if (game.status === "upcoming") {
      warnings.push({ level: "info", text: "Provisional estimate: official PC requirements for this title are not finalized yet." });
    }
    if (!game.oses.includes(spec.os)) {
      const isAntiCheat = game.antiCheat && /blocks/i.test(game.antiCheat) && (spec.os === "linux" || spec.os === "steamos");
      warnings.push({
        level: isAntiCheat ? "err" : "warn",
        text: isAntiCheat
          ? game.antiCheat + " — multiplayer will not run on " + spec.os + "."
          : spec.os + " is not officially listed (" + game.oses.join(", ") + "). Compatibility layer may be needed.",
      });
    } else if (game.antiCheat && (spec.os === "linux" || spec.os === "steamos")) {
      warnings.push({ level: "info", text: "Anti-cheat note: " + game.antiCheat + "." });
    }
    if (game.avx2 && spec.cpu.avx2 === false) {
      warnings.push({ level: "err", text: "Your CPU may lack AVX2 instruction support required by this game." });
    }
    if (game.ssdRequired) {
      warnings.push({ level: "info", text: "SSD recommended: mechanical hard drives can cause long loads or streaming stutter." });
    }
    if (spec.freeStorageGb != null && spec.freeStorageGb < game.storageGb) {
      warnings.push({ level: "warn", text: "Free storage (" + spec.freeStorageGb + " GB) is below the install size (" + game.storageGb + " GB)." });
    }
    if (game.frameCap && targetFps > game.frameCap) {
      warnings.push({ level: "info", text: "Game is capped at " + game.frameCap + " FPS, below your " + targetFps + " FPS target." });
    }
    if (opts.rt && game.rt && !spec.gpu.rt) {
      warnings.push({ level: "warn", text: "Your GPU lacks dedicated ray tracing hardware; RT incurs a severe FPS penalty." });
    }
    if (opts.frameGen && game.frameGen && chosen.avg < 50) {
      warnings.push({ level: "warn", text: "Base FPS is under 50 — frame generation will add noticeable input latency." });
    }
    if (chosen.bottleneck === "vram") {
      warnings.push({ level: "warn", text: "Estimated VRAM usage (" + chosen.expectedVram + " GB) exceeds available VRAM (" + spec.gpu.vram + " GB). Lower textures or resolution." });
    }

    const bottleneckLabel = {
      gpu: "GPU-limited",
      cpu: "CPU-limited",
      vram: "VRAM-limited",
      ram: "RAM-limited",
      cap: "Frame-capped (" + game.frameCap + " FPS)",
    }[chosen.bottleneck];

    const explain = [
      "Confidence: " + confidence + " — " + confidenceSource + ".",
      spec.gpu.g3d
        ? "GPU PassMark G3D Mark (PCGameBenchmarks, CC BY 4.0): " + spec.gpu.g3d.toLocaleString() + " (relative score " + spec.gpu.score + ", RTX 3060 = 100)."
        : "GPU score: " + spec.gpu.score + " (curated estimate).",
      game.pcgb
        ? "Game 1080p High anchor (PCGameBenchmarks, CC BY 4.0): " + (game.pcgb.base3060 || "calibrated") + " FPS on RTX 3060."
        : "Game baseline: curated estimate.",
      spec.gpu.blender
        ? "GPU Blender Open Data (CC0): " + spec.gpu.blender.score + " (" + spec.gpu.blender.backend + ", Blender " + spec.gpu.blender.version + ", n=" + spec.gpu.blender.samples + "). Rendering reference, not gaming FPS."
        : "GPU Blender Open Data: no exact match for " + spec.gpu.name + ".",
      spec.cpu.blender
        ? "CPU Blender Open Data (CC0): " + spec.cpu.blender.score + " (CPU, Blender " + spec.cpu.blender.version + ", n=" + spec.cpu.blender.samples + ")."
        : "CPU Blender Open Data: no exact match for " + spec.cpu.name + ".",
      "GPU model limit at " + res.label + " (" + chosen.label + "): ~" + chosen.gpuLimit + " FPS (" + spec.gpu.name + ", score " + spec.gpu.score + ").",
      "CPU model limit (" + spec.ramProfile + "-channel RAM): ~" + chosen.cpuLimit + " FPS (" + spec.cpu.name + ", score " + spec.cpu.score + ").",
      chosen.upscaler.active
        ? "Upscaling: " + chosen.upscaler.tech + " " + chosen.upscaler.mode + " (×" + chosen.upscaler.mult.toFixed(2) + " GPU headroom)."
        : "Upscaling: off.",
      opts.rt && game.rt ? "Ray tracing: on (extra GPU & VRAM cost)." : "Ray tracing: off.",
      "RAM multiplier: ×" + chosen.ramMult.toFixed(2) + " (" + spec.ramGb + " GB vs " + game.minRamGb + " GB min / " + game.recRamGb + " GB rec).",
      "VRAM multiplier: ×" + chosen.vramMult.toFixed(2) + " (~" + chosen.expectedVram + " GB expected vs " + spec.gpu.vram + " GB available).",
      game.frameCap ? "Frame cap applied: " + game.frameCap + " FPS." : "No built-in frame cap recorded.",
      "Model version: " + MODEL_VERSION + ".",
    ];

    return {
      modelVersion: MODEL_VERSION,
      confidence,
      confidenceSource,
      res,
      targetFps,
      verdict,
      verdictMeta: VERDICT_META[verdict],
      bestPreset,
      presets,
      bottleneck: chosen.bottleneck,
      bottleneckLabel,
      comparison: { min: makeTier(game.min), rec: makeTier(game.rec) },
      warnings,
      explain,
      upscaler: chosen.upscaler,
    };
  }

  function suggestUpgrades(game, spec, options, data, budgetUsd) {
    const baseRes = estimateGame(game, spec, options, data);
    const preset = options.preset || "high";
    const before = baseRes.presets[preset].avg;
    const target = Number(options.targetFps) || 60;
    const form = spec.gpu.form === "laptop" ? "laptop" : "desktop";
    const limit = budgetUsd > 0 ? budgetUsd : Infinity;

    const gpus = data.GPUS.filter((g) => g.form === form && g.score > spec.gpu.score && (g.msrp || 0) <= limit)
      .sort((a, b) => a.score - b.score)
      .map((g) => {
        const after = estimateGame(game, { ...spec, gpu: g }, options, data).presets[preset].avg;
        return { type: "GPU", part: g, before, after, gain: after - before, meetsTarget: after >= target };
      })
      .filter((u) => u.gain >= 5);

    const cpus = data.CPUS.filter((c) => c.form === form && c.score > spec.cpu.score && (c.msrp || 0) <= limit)
      .sort((a, b) => a.score - b.score)
      .map((c) => {
        const after = estimateGame(game, { ...spec, cpu: c }, options, data).presets[preset].avg;
        return { type: "CPU", part: c, before, after, gain: after - before, meetsTarget: after >= target };
      })
      .filter((u) => u.gain >= 5);

    // Prioritize parts that hit the target FPS first, otherwise largest sensible step up.
    const pick = (list, n) => {
      const hitting = list.filter((x) => x.meetsTarget);
      return (hitting.length ? hitting : list).slice(0, n);
    };

    return {
      gpu: pick(gpus, 3),
      cpu: pick(cpus, 2),
      note: spec.gpu.form === "handheld" ? "Handheld APUs cannot be upgraded internally; showing desktop equivalents." : null,
    };
  }

  function encodeShareQuery(spec, options, gameId) {
    const params = new URLSearchParams();
    if (gameId) params.set("g", gameId);
    params.set("gpu", spec.gpu.id);
    params.set("cpu", spec.cpu.id);
    params.set("ram", String(spec.ramGb));
    params.set("res", options.resId || spec.resId);
    params.set("os", spec.os);
    params.set("fps", String(options.targetFps || 60));
    if (options.upscale && options.upscale !== "off") params.set("up", options.upscale);
    if (options.rt) params.set("rt", "1");
    if (options.frameGen) params.set("fg", "1");
    return "?" + params.toString();
  }

  function decodeShareQuery(search, data) {
    const params = new URLSearchParams(search || "");
    if (!params.has("gpu") && !params.has("g")) return null;
    const out = {};
    const gpu = data.GPUS.find((g) => g.id === params.get("gpu"));
    const cpu = data.CPUS.find((c) => c.id === params.get("cpu"));
    if (gpu) out.gpuId = gpu.id;
    if (cpu) out.cpuId = cpu.id;
    const ram = Number(params.get("ram"));
    if ([4, 8, 12, 16, 24, 32, 48, 64].includes(ram)) out.ramGb = ram;
    const res = data.RESOLUTIONS.find((r) => r.id === params.get("res"));
    if (res) out.resId = res.id;
    const os = params.get("os");
    if (["windows", "linux", "steamos", "macos"].includes(os)) out.os = os;
    const fps = Number(params.get("fps"));
    if ([30, 60, 120, 144, 240].includes(fps)) out.targetFps = fps;
    const up = params.get("up");
    if (["quality", "balanced", "performance"].includes(up)) out.upscale = up;
    if (params.get("rt") === "1") out.rt = true;
    if (params.get("fg") === "1") out.frameGen = true;
    const game = data.GAMES.find((g) => g.id === params.get("g"));
    if (game) out.gameId = game.id;
    return out;
  }

  function formatSpecsSummary(spec, game, result) {
    const lines = [
      "PC Specs (Can I Run It — Estimated)",
      "GPU: " + spec.gpu.name + " (" + spec.gpu.vram + " GB VRAM)",
      "CPU: " + spec.cpu.name,
      "RAM: " + spec.ramGb + " GB (" + spec.ramProfile + "-channel)",
      "Resolution: " + (result ? result.res.label : spec.resId),
      "OS: " + spec.os,
    ];
    if (game && result) {
      lines.push("");
      lines.push(game.title + " — " + result.verdictMeta.label + " (Target: " + result.targetFps + " FPS)");
      for (const p of PRESETS) {
        const r = result.presets[p];
        lines.push("  " + r.label + ": " + r.low + "–" + r.high + " FPS (avg ~" + r.avg + ", 1% low ~" + r.onePercentLow + ")");
      }
      lines.push("Bottleneck: " + result.bottleneckLabel + " | Confidence: " + result.confidence + " (" + MODEL_VERSION + ")");
    }
    return lines.join("\n");
  }

  const engine = {
    MODEL_VERSION,
    PRESETS,
    PRESET_LABEL,
    VERDICT_META,
    normalize,
    levenshtein,
    searchItems,
    detectOS,
    cleanWebGlRenderer,
    matchGpuString,
    parseSystemReport,
    closestResolution,
    applyRealData,
    lookupOpenML,
    estimatePreset,
    estimateGame,
    suggestUpgrades,
    encodeShareQuery,
    decodeShareQuery,
    formatSpecsSummary,
  };

  root.CIRI_ENGINE = engine;
  if (typeof module !== "undefined" && module.exports) module.exports = engine;
})(typeof globalThis !== "undefined" ? globalThis : window);
