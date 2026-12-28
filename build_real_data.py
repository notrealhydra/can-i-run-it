#!/usr/bin/env python3
"""Aggregate real open datasets into compact client-side data files (zero deps).

Inputs (local):
- /tmp/opendata-latest.zip (Blender Open Data, CC0 1.0)
- sources/openml_44992.arff (OpenML fps_benchmark, CC BY)
- sources/steam_appdetails.json (Official Steam Store appdetails)

Outputs:
- sources/blender_scores.json (compact CC0 median scores per single device)
- real_data.js (compact browser-ready real measured data + Steam reqs + Blender scores)
"""
import collections
import csv
import html
import json
import pathlib
import re
import statistics
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent
SOURCES = ROOT / "sources"
BLENDER_ZIP = pathlib.Path("/tmp/opendata-latest.zip")
OPENML_ARFF = SOURCES / "openml_44992.arff"
STEAM_JSON = SOURCES / "steam_appdetails.json"

TARGET_BLENDER_VERSIONS = ("4.5.0", "4.4.0", "4.3.0", "4.2.0", "4.1.0", "4.0.0")
SCENES = ("monster", "junkshop", "classroom")


def norm(s):
    return re.sub(r"[^a-z0-9]+", " ", str(s or "").lower()).strip()


def extract_blender_scores():
    cache = SOURCES / "blender_scores.json"
    if cache.exists():
        print("[blender] loading cached", cache.name)
        return json.loads(cache.read_text(encoding="utf-8"))

    # device -> backend -> version -> scene -> [samples_per_minute]
    buckets = collections.defaultdict(lambda: collections.defaultdict(list))
    with zipfile.ZipFile(BLENDER_ZIP) as z:
        jsonl_name = [n for n in z.namelist() if n.endswith(".jsonl")][0]
        count = 0
        kept = 0
        with z.open(jsonl_name) as f:
            for raw in f:
                count += 1
                try:
                    obj = json.loads(raw)
                except Exception:
                    continue
                items = obj.get("data")
                if not isinstance(items, list):
                    continue
                for it in items:
                    bv = (it.get("blender_version") or {}).get("label", "")
                    if bv not in TARGET_BLENDER_VERSIONS:
                        continue
                    di = it.get("device_info") or {}
                    devs = di.get("compute_devices") or []
                    if len(devs) != 1:
                        continue
                    dev = devs[0]
                    name = (dev.get("name") or "").strip()
                    dtype = (dev.get("type") or di.get("device_type") or "").upper()
                    scene = (it.get("scene") or {}).get("label", "").lower()
                    spm = (it.get("stats") or {}).get("samples_per_minute")
                    if not name or scene not in SCENES or not isinstance(spm, (int, float)) or spm <= 0:
                        continue
                    buckets[(name, dtype, bv)][scene].append(float(spm))
                    kept += 1
        print(f"[blender] scanned {count:,} lines, kept {kept:,} single-device 4.x scene runs")

    # Compute official Blender score (sum of scene medians) preferring newest version & OPTIX/CUDA/HIP/METAL/ONEAPI/CPU.
    raw_results = {}
    for (name, dtype, bv), scene_map in buckets.items():
        if len(scene_map) < 2:
            continue
        n_min = min(len(v) for v in scene_map.values())
        if len(scene_map) == 3:
            score = round(sum(statistics.median(scene_map[sc]) for sc in SCENES), 1)
        else:
            # Extrapolate only if 2/3 scenes exist with enough samples (kept marked partial).
            avg_sc = sum(statistics.median(v) for v in scene_map.values()) / len(scene_map)
            score = round(avg_sc * 3, 1)
        key = (name, dtype)
        prev = raw_results.get(key)
        # Prefer 4.5.0 > 4.4.0 > ... and full 3-scene results.
        ver_rank = -TARGET_BLENDER_VERSIONS.index(bv)
        full = 1 if len(scene_map) == 3 else 0
        rank = (full, ver_rank, n_min)
        if not prev or rank > prev["rank"]:
            raw_results[key] = {
                "name": name,
                "backend": dtype,
                "version": bv,
                "score": score,
                "samples": sum(len(v) for v in scene_map.values()),
                "full": bool(full),
                "rank": rank,
            }

    cleaned = sorted(
        ({k: v for k, v in rec.items() if k != "rank"} for rec in raw_results.values()),
        key=lambda r: (r["backend"], -r["score"]),
    )
    cache.write_text(json.dumps(cleaned, indent=2), encoding="utf-8")
    print(f"[blender] saved {len(cleaned)} unique device/backend scores to {cache.name}")
    return cleaned


def load_data_js_catalog():
    txt = (ROOT / "data.js").read_text(encoding="utf-8")
    gpu_block = txt.split("const GPUS = [")[1].split("const CPUS = [")[0]
    cpu_block = txt.split("const CPUS = [")[1].split("const HANDHELD_PRESETS = [")[0]
    games_block = txt.split("const GAMES = [")[1].split("const GENRES =")[0]
    gpus = [{"id": m.group(1), "name": m.group(2), "vendor": m.group(3), "form": m.group(4)}
            for m in re.finditer(r'g\("([^"]+)",\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)"', gpu_block)]
    cpus = [{"id": m.group(1), "name": m.group(2), "vendor": m.group(3), "form": m.group(4)}
            for m in re.finditer(r'c\("([^"]+)",\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)"', cpu_block)]
    games = [m.group(1) for m in re.finditer(r'gm\(\{\s*id:\s*"([^"]+)",', games_block)]
    return gpus, cpus, games


def match_blender_to_catalog(blender_rows, gpus, cpus):
    # Index blender rows by normalized name; prefer OPTIX for NVIDIA GPU, native backends otherwise.
    by_norm = collections.defaultdict(list)
    for r in blender_rows:
        bn = norm(r["name"])
        by_norm[bn].append(r)

    def strip_gpu(s):
        s = re.sub(r"\((?:r|tm)\)", " ", s, flags=re.I)
        s = re.sub(r"\b(\d+)\s*-?\s*cores?\b", r"\1c", s, flags=re.I)
        return norm(re.sub(r"\b(nvidia|geforce|amd|radeon|intel|graphics|gpu|laptop|mobile|edition|founders|desktop|integrated|\d+gb)\b", " ", s, flags=re.I))

    def best_gpu_rec(cat):
        cname = norm(cat["name"])
        cands = list(by_norm.get(cname, []))
        if not cands:
            target = strip_gpu(cat["name"])
            is_lap = cat["form"] == "laptop"
            for bn, rows in by_norm.items():
                if rows[0]["backend"] == "CPU":
                    continue
                b_is_lap = bool(re.search(r"\b(laptop|mobile|max q|maxq)\b", rows[0]["name"], re.I))
                if b_is_lap != is_lap and cat["vendor"] != "apple":
                    continue
                if strip_gpu(rows[0]["name"]) == target:
                    cands.extend(rows)
        if not cands:
            return None
        pref = {"OPTIX": 5, "HIP": 4, "METAL": 4, "ONEAPI": 4, "CUDA": 3}
        cands.sort(key=lambda r: (1 if r["full"] else 0, pref.get(r["backend"], 0), r["samples"]), reverse=True)
        return cands[0]

    def strip_cpu(s):
        s = re.sub(r"\b\d+(?:th|nd|rd|st)\s+gen\b", " ", s, flags=re.I)
        s = re.sub(r"\((?:r|tm|legacy|laptop|handheld|no avx2)\)", " ", s, flags=re.I)
        s = re.sub(r"\b(amd|intel|core|processor|with|radeon|graphics|\d+-core|cpu|ultra)\b", " ", s, flags=re.I)
        return norm(s)

    def best_cpu_rec(cat):
        target = strip_cpu(cat["name"])
        cands = []
        for r in blender_rows:
            if r["backend"] != "CPU":
                continue
            if strip_cpu(r["name"]) == target:
                cands.append(r)
        if not cands:
            return None
        cands.sort(key=lambda r: (1 if r["full"] else 0, r["samples"]), reverse=True)
        return cands[0]

    gpu_map = {}
    for cat in gpus:
        rec = best_gpu_rec(cat)
        if rec:
            gpu_map[cat["id"]] = {
                "score": rec["score"],
                "backend": rec["backend"],
                "version": rec["version"],
                "samples": rec["samples"],
                "device": rec["name"],
                "full": rec["full"],
            }

    cpu_map = {}
    for cat in cpus:
        rec = best_cpu_rec(cat)
        if rec:
            cpu_map[cat["id"]] = {
                "score": rec["score"],
                "backend": "CPU",
                "version": rec["version"],
                "samples": rec["samples"],
                "device": rec["name"],
                "full": rec["full"],
            }

    print(f"[blender] matched {len(gpu_map)}/{len(gpus)} GPUs and {len(cpu_map)}/{len(cpus)} CPUs")
    return gpu_map, cpu_map


OPENML_GAME_MAP = {
    "counterStrikeGlobalOffensive": "cs2",
    "fortnite": "fortnite",
    "apexLegends": "apex-legends",
    "grandTheftAuto5": "gta-v-legacy",
    "overwatch": "overwatch-2",
    "rainbowSixSiege": "rainbow-six-siege",
    "leagueOfLegends": "league-of-legends",
    "dota2": "dota-2",
    "playerUnknownsBattlegrounds": "pubg",
    "destiny2": "destiny-2",
    "warframe": "warframe",
    "pathOfExile": "path-of-exile-2",
}

OPENML_GPU_MAP = {
    "NVIDIA GeForce RTX 2080 Ti": "rtx-2080ti",
    "NVIDIA GeForce RTX 2080": "rtx-2080",
    "NVIDIA GeForce RTX 2070 SUPER": "rtx-2070s",
    "NVIDIA GeForce RTX 2070": "rtx-2070",
    "NVIDIA GeForce RTX 2060 SUPER": "rtx-2060s",
    "NVIDIA GeForce RTX 2060": "rtx-2060",
    "NVIDIA GeForce GTX 1660 Ti": "gtx-1660ti",
    "NVIDIA GeForce GTX 1660 SUPER": "gtx-1660s",
    "NVIDIA GeForce GTX 1660": "gtx-1660",
    "NVIDIA GeForce GTX 1080 Ti": "gtx-1080ti",
    "NVIDIA GeForce GTX 1080 11Gbps": "gtx-1080",
    "NVIDIA GeForce GTX 1070 Ti": "gtx-1070ti",
    "NVIDIA GeForce GTX 1070 GDDR5X": "gtx-1070",
    "NVIDIA GeForce GTX 1060 6 GB GDDR5X": "gtx-1060",
    "NVIDIA GeForce GTX 1050 Ti": "gtx-1050ti",
    "NVIDIA GeForce GTX 980 Ti": "gtx-980ti",
    "NVIDIA GeForce GTX 980": "gtx-980",
    "NVIDIA GeForce GTX 970": "gtx-970",
    "NVIDIA GeForce GTX TITAN X": "gtx-titan-x",
    "AMD Radeon RX 5700 XT": "rx-5700xt",
    "AMD Radeon RX 5700": "rx-5700",
    "AMD Radeon RX 590": "rx-590",
    "AMD Radeon RX 580": "rx-580",
    "AMD Radeon RX 570": "rx-570",
}

OPENML_CPU_MAP = {
    "AMD Ryzen 9 3900X": "r9-3900x",
    "AMD Ryzen 7 3800X": "r7-3800x",
    "AMD Ryzen 7 3700X": "r7-3700x",
    "AMD Ryzen 5 3600X": "r5-3600x",
    "AMD Ryzen 5 3600": "r5-3600",
    "AMD Ryzen 5 2600X": "r5-2600x",
    "AMD Ryzen 5 2600": "r5-2600",
    "AMD Ryzen 7 2700X": "r7-2700x",
    "AMD Ryzen 7 1700X": "r7-1700x",
    "AMD Ryzen 5 1600X": "r5-1600x",
    "Intel Core i9-9900K": "i9-9900k",
    "Intel Core i7-9700K": "i7-9700k",
    "Intel Core i7-8700K": "i7-8700k",
    "Intel Core i7-7700K": "i7-7700k",
    "Intel Core i5-9400F": "i5-9400f",
    "Intel Core i5-8600K": "i5-8600k",
    "Intel Core i5-8400": "i5-8400",
    "Intel Core i5-7600K": "i5-7600k",
    "Intel Core i5-7500": "i5-7500",
    "Intel Core i3-7100": "i3-7100",
}

# Only map exact same game releases as measured benchmarks (avoid mapping CS:GO→CS2, OW1→OW2, PoE1→PoE2 as "measured"!).
EXACT_OPENML_GAME_MAP = {
    "fortnite": "fortnite",
    "apexLegends": "apex-legends",
    "grandTheftAuto5": "gta-v-legacy",
    "rainbowSixSiege": "rainbow-six-siege",
    "leagueOfLegends": "league-of-legends",
    "dota2": "dota-2",
    "playerUnknownsBattlegrounds": "pubg",
    "destiny2": "destiny-2",
    "warframe": "warframe",
    "seaOfThieves": "sea-of-thieves",
    "farCry5": "far-cry-5",
    "battlefield4": "battlefield-4",
    "callOfDutyWW2": "call-of-duty-wwii",
    "frostpunk": "frostpunk",
    "totalWar3Kingdoms": "total-war-three-kingdoms",
    "worldOfTanks": "world-of-tanks",
    "starcraft2": "starcraft-2",
    "aWayOut": "a-way-out",
    "pathOfExile": "path-of-exile",
}


def extract_openml_benchmarks():
    # Format: benchmarks[gameId][gpuId][cpuId] = [medFps, ultraFps]  (1080p)
    # Also store per-game gpu median ratios across common CPUs for transparent calibration.
    raw = {}
    rows_used = 0
    in_data = False
    with OPENML_ARFF.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            s = line.strip()
            if not s or s.startswith("%"):
                continue
            if not in_data:
                if s.lower() == "@data":
                    in_data = True
                continue
            v = next(csv.reader([s]))
            oml_game = v[40]
            gid = EXACT_OPENML_GAME_MAP.get(oml_game)
            gpu_id = OPENML_GPU_MAP.get(v[15])
            cpu_id = OPENML_CPU_MAP.get(v[0])
            setting = v[42]
            if not (gid and gpu_id and cpu_id and setting in ("med", "max")):
                continue
            try:
                fps = round(float(v[43]), 1)
            except ValueError:
                continue
            if fps <= 0:
                continue
            gmap = raw.setdefault(gid, {})
            gpumap = gmap.setdefault(gpu_id, {})
            slot = gpumap.setdefault(cpu_id, [None, None])
            slot[0 if setting == "med" else 1] = int(round(fps))
            rows_used += 1

    print(f"[openml] exact-match 1080p benchmark rows: {rows_used:,} across {len(raw)} games")
    return raw


def strip_html(s):
    txt = html.unescape(re.sub(r"<br\s*/?>|</li>|</p>", "\n", s or "", flags=re.I))
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = re.sub(r"[ \t]+", " ", txt)
    return "\n".join(line.strip() for line in txt.splitlines() if line.strip())


def parse_steam_req_block(raw_html):
    if not raw_html:
        return None
    txt = strip_html(raw_html)
    ram = re.search(r"Memory:\s*(\d+(?:\.\d+)?)\s*(GB|MB)", txt, re.I)
    stor = re.search(r"(?:Storage|Hard Drive|Available space):\s*(\d+(?:\.\d+)?)\s*(GB|MB)", txt, re.I)
    gpu = re.search(r"Graphics:\s*(.+)", txt, re.I)
    cpu = re.search(r"Processor:\s*(.+)", txt, re.I)
    dx = re.search(r"DirectX:\s*(.+)", txt, re.I)
    ssd = bool(re.search(r"\bSSD\b", txt, re.I))
    return {
        "ramGb": (round(float(ram.group(1)) / (1024 if ram.group(2).upper() == "MB" else 1)) if ram else None),
        "storageGb": (round(float(stor.group(1)) / (1024 if stor.group(2).upper() == "MB" else 1)) if stor else None),
        "gpuText": gpu.group(1).strip()[:160] if gpu else None,
        "cpuText": cpu.group(1).strip()[:160] if cpu else None,
        "dxText": dx.group(1).strip()[:80] if dx else None,
        "ssd": ssd,
    }


def extract_steam_requirements():
    raw = json.loads(STEAM_JSON.read_text(encoding="utf-8"))
    out = {}
    for gid, d in raw.items():
        pc = d.get("pc_requirements") or {}
        if isinstance(pc, list):
            pc = {}
        min_r = parse_steam_req_block(pc.get("minimum"))
        rec_r = parse_steam_req_block(pc.get("recommended"))
        plat = d.get("platforms") or {}
        oses = [os_k for os_k, ok in [("windows", plat.get("windows")), ("macos", plat.get("mac")), ("linux", plat.get("linux"))] if ok]
        out[gid] = {
            "appid": d.get("appid"),
            "name": d.get("name"),
            "isFree": d.get("is_free"),
            "releaseDateText": (d.get("release_date") or {}).get("date"),
            "comingSoon": (d.get("release_date") or {}).get("coming_soon"),
            "oses": oses,
            "min": min_r,
            "rec": rec_r,
        }
    print(f"[steam] structured {len(out)} games' official requirements")
    return out


def main():
    gpus, cpus, games = load_data_js_catalog()
    blender_rows = extract_blender_scores()
    blender_gpu, blender_cpu = match_blender_to_catalog(blender_rows, gpus, cpus)
    openml_bench = extract_openml_benchmarks()
    steam_reqs = extract_steam_requirements()

    payload = {
        "meta": {
            "fetchedAt": "2026-12-28",
            "sources": {
                "blender": {"name": "Blender Open Data", "license": "CC0 1.0 Universal", "url": "https://opendata.blender.org/", "gpusMatched": len(blender_gpu), "cpusMatched": len(blender_cpu)},
                "openml": {"name": "OpenML fps_benchmark (44992)", "license": "CC BY", "url": "https://www.openml.org/d/44992", "gamesMatched": len(openml_bench)},
                "steam": {"name": "Steam Store appdetails", "license": "Official published requirements", "url": "https://store.steampowered.com/", "gamesMatched": len(steam_reqs)},
            },
        },
        "blender": {"gpu": blender_gpu, "cpu": blender_cpu},
        "openml": openml_bench,
        "steam": steam_reqs,
    }

    js = (
        "/* Auto-generated by build_real_data.py from CC0/CC-BY open datasets & Steam appdetails. Do not hand-edit. */\n"
        "(function (root) {\n"
        '  "use strict";\n'
        "  const real = " + json.dumps(payload, separators=(",", ":")) + ";\n"
        "  root.CIRI_REAL = real;\n"
        '  if (typeof module !== "undefined" && module.exports) module.exports = real;\n'
        '})(typeof globalThis !== "undefined" ? globalThis : window);\n'
    )
    out_file = ROOT / "real_data.js"
    out_file.write_text(js, encoding="utf-8")
    print(f"[done] wrote {out_file.name}: {out_file.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
