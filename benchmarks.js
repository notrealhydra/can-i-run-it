/* Verified benchmark runs (TeamKelp + OpenBenchmarking). */
(function (root) {
  "use strict";

  const SCHEMA_VERSION = "1.0.0";
  const PRESETS = ["low", "medium", "high", "ultra"];
  const UPSCALES = ["off", "quality", "balanced", "performance"];
  const RAM_PROFILES = ["single", "dual", "fast"];
  const SOURCES = ["teamkelp", "openbenchmarking", "community"];

  const ENTRIES = [];

  function validateEntry(e) {
    const err = [];
    if (!e || typeof e !== "object") return ["invalid entry"];
    for (const k of ["id", "gameId", "gpuId", "cpuId", "resId"]) {
      if (!e[k] || typeof e[k] !== "string") err.push(`missing ${k}`);
    }
    if (!PRESETS.includes(e.preset)) err.push(`bad preset: ${e.preset}`);
    if (!UPSCALES.includes(e.upscale || "off")) err.push(`bad upscale: ${e.upscale}`);
    if (!RAM_PROFILES.includes(e.ramProfile || "dual")) err.push(`bad ramProfile: ${e.ramProfile}`);
    if (!SOURCES.includes(e.source)) err.push(`bad source: ${e.source}`);
    if (typeof e.avgFps !== "number" || e.avgFps <= 0) err.push("bad avgFps");
    if (e.onePercentLow != null && (typeof e.onePercentLow !== "number" || e.onePercentLow <= 0 || e.onePercentLow > e.avgFps)) {
      err.push("bad onePercentLow");
    }
    return err;
  }

  const benchmarks = { SCHEMA_VERSION, ENTRIES, validateEntry };
  root.CIRI_BENCHMARKS = benchmarks;
  if (typeof module !== "undefined" && module.exports) module.exports = benchmarks;
})(typeof globalThis !== "undefined" ? globalThis : window);