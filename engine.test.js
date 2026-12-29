/* Zero-dependency self-check for data.js and engine.js. Run with: node engine.test.js */
"use strict";
const assert = require("assert");
const DATA = require("./data.js");
const REAL = require("./real_data.js");
const E = require("./engine.js");
E.applyRealData(DATA, REAL);

const byId = (list, id) => list.find((x) => x.id === id);

// 1. Data integrity
assert(DATA.GPUS.length >= 20, "expected >= 20 GPUs");
assert(DATA.CPUS.length >= 15, "expected >= 15 CPUs");
assert(DATA.GAMES.length >= 15, "expected >= 15 games");
for (const g of DATA.GAMES) {
  assert(byId(DATA.GPUS, g.min.gpuId), `${g.id} min.gpuId missing: ${g.min.gpuId}`);
  assert(byId(DATA.GPUS, g.rec.gpuId), `${g.id} rec.gpuId missing: ${g.rec.gpuId}`);
  assert(byId(DATA.CPUS, g.min.cpuId), `${g.id} min.cpuId missing: ${g.min.cpuId}`);
  assert(byId(DATA.CPUS, g.rec.cpuId), `${g.id} rec.cpuId missing: ${g.rec.cpuId}`);
  assert(/^https?:\/\//.test(g.storeUrl), `${g.id} invalid storeUrl`);
}

// 2. Fuzzy search (spacing, abbreviations, typos)
assert.strictEqual(E.searchItems(DATA.GAMES, "cp2077")[0].id, "cyberpunk-2077");
assert.strictEqual(E.searchItems(DATA.GAMES, "bg3")[0].id, "baldurs-gate-3");
assert.strictEqual(E.searchItems(DATA.GPUS, "rtx4060")[0].id, "rtx-4060");
assert(E.searchItems(DATA.GAMES, "cyberpnk").some((g) => g.id === "cyberpunk-2077"));

// 3. WebGL GPU matcher (desktop vs laptop vs unknown)
const desktopHit = E.matchGpuString("ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Direct3D11 vs_5_0 ps_5_0)", DATA.GPUS);
assert.strictEqual(desktopHit.gpu.id, "rtx-4060");
assert.strictEqual(desktopHit.confidence, "matched");

const laptopHit = E.matchGpuString("ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU Direct3D11)", DATA.GPUS);
assert.strictEqual(laptopHit.gpu.id, "rtx-4060m");
assert.strictEqual(laptopHit.confidence, "matched");

const unknownHit = E.matchGpuString("Imaginary Quantum GPU 9999", DATA.GPUS);
assert.strictEqual(unknownHit.gpu, null);
assert.strictEqual(unknownHit.confidence, "unknown");

// Regression tests for real-world WebGL renderer strings
const gpuCases = [
  ["ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)", "intel-iris-xe", "matched"],
  ["ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E9B) Direct3D11 vs_5_0 ps_5_0, D3D11)", "intel-uhd-630", "matched"],
  ["ANGLE (Intel, Intel(R) UHD Graphics (0x00009B41) Direct3D11 vs_5_0 ps_5_0, D3D11)", "intel-uhd-630", "guessed"],
  ["ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)", "arc-a770", "matched"],
  ["ANGLE (Intel, Intel(R) Arc(TM) 140V GPU Direct3D11 vs_5_0 ps_5_0, D3D11)", "intel-arc-140v", "matched"],
  ["ANGLE (AMD, AMD Radeon(TM) 780M Direct3D11 vs_5_0 ps_5_0, D3D11)", "radeon-780m", "matched"],
  ["ANGLE (AMD, AMD Radeon RX 7900 XT (radeonsi, navi31, LLVM 17.0.6), OpenGL 4.6)", "rx-7900xt", "matched"],
  ["ANGLE (AMD, AMD Radeon RX 6600M Direct3D11 vs_5_0 ps_5_0, D3D11)", "rx-6600m", "matched"],
  ["ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)", "rtx-3060", "matched"],
  ["ANGLE (NVIDIA, NVIDIA GeForce RTX 3060M Direct3D11)", "rtx-3060m", "matched"],
  ["ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 with Max-Q Design Direct3D11 vs_5_0 ps_5_0, D3D11)", "rtx-2060m", "matched"],
  ["ANGLE (NVIDIA, NVIDIA GeForce RTX 5090 D Direct3D11)", "pcgb-geforce-rtx-5090-d", "matched"],
  ["ANGLE (NVIDIA, NVIDIA RTX 4000 Ada Generation Direct3D11)", "pcgb-rtx-4000-ada-generation-laptop-gpu", "guessed"],
  ["ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)", "apple-m3", "matched"],
  ["ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Max, Unspecified Version)", "apple-m3-max", "matched"],
  ["Apple GPU", null, "unknown"],
  ["ANGLE (Apple, Apple GPU, Unspecified Version)", null, "unknown"],
  ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)", null, "unknown"],
  ["llvmpipe (LLVM 15.0.7, 256 bits)", null, "unknown"],
];
for (const [raw, expId, expConf] of gpuCases) {
  const hit = E.matchGpuString(raw, DATA.GPUS);
  assert.strictEqual(hit.gpu ? hit.gpu.id : null, expId, `GPU mismatch for: ${raw}`);
  assert.strictEqual(hit.confidence, expConf, `Confidence mismatch for: ${raw}`);
}

// 4. DxDiag parser
const dxdiag = `
Operating System: Windows 11 Pro 64-bit
Processor: AMD Ryzen 5 7600 6-Core Processor
Memory: 32768MB RAM
Card name: NVIDIA GeForce RTX 4070
Card name: AMD Radeon 780M
Current Mode: 2560 x 1440 (32 bit) (144Hz)
Free Space: 245.5 GB
`;
const parsed = E.parseSystemReport(dxdiag, DATA.GPUS, DATA.CPUS);
assert.strictEqual(parsed.gpus[0].id, "rtx-4070");
assert.strictEqual(parsed.gpus.length, 2);
assert.strictEqual(parsed.cpu.id, "r5-7600");
assert.strictEqual(parsed.ramGb, 32);
assert.strictEqual(parsed.os, "windows");
assert.strictEqual(parsed.freeStorageGb, 246);

// 5. Estimation invariants
const cp = byId(DATA.GAMES, "cyberpunk-2077");
const specMid = { gpu: byId(DATA.GPUS, "rtx-3060"), cpu: byId(DATA.CPUS, "r5-5600"), ramGb: 16, resId: "1080p", os: "windows", ramProfile: "dual" };
const specHigh = { ...specMid, gpu: byId(DATA.GPUS, "rtx-4080s") };

const rMid1080 = E.estimateGame(cp, specMid, { targetFps: 60 }, DATA);
const rHigh1080 = E.estimateGame(cp, specHigh, { targetFps: 60 }, DATA);
const rMid4k = E.estimateGame(cp, specMid, { targetFps: 60, resId: "4k" }, DATA);
assert(rHigh1080.presets.high.avg > rMid1080.presets.high.avg, "stronger GPU must yield higher FPS");
assert(rMid1080.presets.high.avg > rMid4k.presets.high.avg, "4K must yield lower FPS than 1080p");
assert(rMid1080.presets.low.avg >= rMid1080.presets.ultra.avg, "Low must >= Ultra");

// Upscaling & RT & Frame Gen
const rUp = E.estimateGame(cp, specMid, { upscale: "performance" }, DATA);
assert(rUp.presets.high.avg > rMid1080.presets.high.avg, "upscaling should boost GPU-bound FPS");
const rRt = E.estimateGame(cp, specMid, { rt: true }, DATA);
assert(rRt.presets.high.avg < rMid1080.presets.high.avg, "RT should reduce FPS");
const rFg = E.estimateGame(cp, specMid, { frameGen: true }, DATA);
assert(rFg.presets.high.fgAvg > rFg.presets.high.avg, "frame gen reported separately above base FPS");

// Frame cap
const er = byId(DATA.GAMES, "elden-ring");
const rEr = E.estimateGame(er, specHigh, { targetFps: 144 }, DATA);
assert.strictEqual(rEr.presets.low.avg, 60, "Elden Ring capped at 60 FPS");
assert.strictEqual(rEr.presets.low.capped, true);

// Share link round-trip
const qs = E.encodeShareQuery(specHigh, { resId: "1440p", targetFps: 120, upscale: "quality", rt: true }, "cyberpunk-2077");
const dec = E.decodeShareQuery(qs, DATA);
assert.strictEqual(dec.gpuId, "rtx-4080s");
assert.strictEqual(dec.resId, "1440p");
assert.strictEqual(dec.targetFps, 120);
assert.strictEqual(dec.upscale, "quality");
assert.strictEqual(dec.rt, true);
assert.strictEqual(dec.gameId, "cyberpunk-2077");

// Anti-cheat warning on Linux
const val = byId(DATA.GAMES, "valorant");
const rValLinux = E.estimateGame(val, { ...specMid, os: "linux" }, {}, DATA);
assert(rValLinux.warnings.some((w) => w.level === "err"), "Valorant on Linux must warn");

// Real data integration checks (OpenML measured + Blender CC0 + Steam official)
assert(byId(DATA.GPUS, "rtx-4090").blender && byId(DATA.GPUS, "rtx-4090").blender.score > 0, "RTX 4090 must have Blender CC0 score");
assert(byId(DATA.CPUS, "r7-9800x3d").blender && byId(DATA.CPUS, "r7-9800x3d").blender.score > 0, "9800X3D must have Blender CC0 score");
assert(byId(DATA.GAMES, "cyberpunk-2077").steam, "Cyberpunk must have official Steam requirements");
const fnMeasured = E.estimateGame(
  byId(DATA.GAMES, "fortnite"),
  { gpu: byId(DATA.GPUS, "rtx-2080ti"), cpu: byId(DATA.CPUS, "i9-9900k"), ramGb: 16, resId: "1080p", os: "windows", ramProfile: "dual" },
  { resId: "1080p", upscale: "off", rt: false },
  DATA,
  REAL
);
assert.strictEqual(fnMeasured.confidence, "measured", "OpenML exact match must be labeled measured");

const BENCH = require("./benchmarks.js");
for (const e of BENCH.ENTRIES) {
  assert.deepStrictEqual(BENCH.validateEntry(e), [], `invalid benchmark ${e.id}`);
  assert(byId(DATA.GAMES, e.gameId), `benchmark ${e.id} unknown gameId: ${e.gameId}`);
  assert(byId(DATA.GPUS, e.gpuId), `benchmark ${e.id} unknown gpuId: ${e.gpuId}`);
  assert(byId(DATA.CPUS, e.cpuId), `benchmark ${e.id} unknown cpuId: ${e.cpuId}`);
}

console.log("All checks passed (" + DATA.GAMES.length + " games, " + DATA.GPUS.length + " GPUs, " + DATA.CPUS.length + " CPUs, " + BENCH.ENTRIES.length + " verified benchmarks).");
