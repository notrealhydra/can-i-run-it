#!/usr/bin/env python3
"""Fetch real, openly accessible hardware benchmarks and official Steam requirements.

Sources:
- Blender Open Data (CC0 Public Domain): https://opendata.blender.org/
- OpenML dataset 44992 `fps_benchmark` (CC BY): https://www.openml.org/d/44992
- Steam Store `appdetails` (official published requirements, gently rate-limited)
"""
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent
SOURCES = ROOT / "sources"
SOURCES.mkdir(exist_ok=True)
UA = "CanIRunIt-DataFetch/0.1 (local static site)"


def fetch_bytes(url, timeout=25, accept="*/*"):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read(), resp.headers.get("Content-Type", "")


def fetch_json(url, timeout=25):
    raw, ctype = fetch_bytes(url, timeout=timeout, accept="application/json")
    text = raw.decode("utf-8", errors="replace").strip()
    if not text.startswith(("{", "[")):
        raise ValueError(f"Non-JSON ({ctype}): {text[:120]!r}")
    return json.loads(text)


def fetch_blender():
    out = {}
    for key, qs in [
        ("cpu", [
            "https://opendata.blender.org/benchmarks/query/?compute_type=CPU&group_by=device_name&blender_version=4.3.0&response_type=json",
            "https://opendata.blender.org/benchmarks/query/?compute_type=CPU&group_by=device_name&blender_version=4.2.0&response_type=json",
            "https://opendata.blender.org/benchmarks/query/?compute_type=CPU&group_by=device_name",
        ]),
        ("gpu", [
            "https://opendata.blender.org/benchmarks/query/?compute_type=OPTIX&compute_type=CUDA&compute_type=HIP&compute_type=METAL&compute_type=ONEAPI&group_by=device_name&blender_version=4.3.0&response_type=json",
            "https://opendata.blender.org/benchmarks/query/?compute_type=OPTIX&compute_type=CUDA&compute_type=HIP&compute_type=METAL&compute_type=ONEAPI&group_by=device_name&blender_version=4.2.0&response_type=json",
            "https://opendata.blender.org/benchmarks/query/?compute_type=OPTIX&compute_type=CUDA&compute_type=HIP&compute_type=METAL&compute_type=ONEAPI&group_by=device_name",
        ]),
    ]:
        out[key] = None
        for q in qs:
            try:
                data = fetch_json(q)
                out[key] = {"url": q, "data": data}
                n = len(data) if isinstance(data, list) else len(data.keys()) if isinstance(data, dict) else 0
                print(f"[blender] {key}: OK ({n} entries) from {q}")
                break
            except Exception as e:
                print(f"[blender] {key} retry FAIL ({e})")
    (SOURCES / "blender_open_data.json").write_text(json.dumps(out, indent=2), encoding="utf-8")


def fetch_openml():
    try:
        meta = fetch_json("https://www.openml.org/api/v1/json/data/44992")
        (SOURCES / "openml_44992_meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
        ds = meta.get("data_set_description", {})
        print(f"[openml] meta OK: name={ds.get('name')} licence={ds.get('licence')} format={ds.get('format')}")
        url = ds.get("url")
        if url:
            raw, ctype = fetch_bytes(url, timeout=60)
            ext = ".csv" if "csv" in ctype.lower() or url.lower().endswith(".csv") else ".arff"
            dest = SOURCES / f"openml_44992{ext}"
            dest.write_bytes(raw)
            print(f"[openml] data OK: {dest.name} ({len(raw):,} bytes)")
    except Exception as e:
        print(f"[openml] FAIL ({e})")


def extract_steam_appids():
    txt = (ROOT / "data.js").read_text(encoding="utf-8")
    pairs = []
    for m in re.finditer(r'gm\(\{\s*id:\s*"([^"]+)"[^}]*?storeUrl:\s*"https://store\.steampowered\.com/app/(\d+)/', txt):
        pairs.append((m.group(1), m.group(2)))
    return pairs


def fetch_steam():
    pairs = extract_steam_appids()
    cache = SOURCES / "steam_appdetails.json"
    results = json.loads(cache.read_text(encoding="utf-8")) if cache.exists() else {}
    todo = [(gid, aid) for gid, aid in pairs if gid not in results]
    print(f"[steam] {len(pairs)} Steam AppIDs in data.js ({len(results)} cached, {len(todo)} to fetch)")
    ok = 0
    for game_id, appid in todo:
        url = f"https://store.steampowered.com/api/appdetails?appids={appid}&l=english"
        try:
            payload = fetch_json(url, timeout=15)
            entry = payload.get(str(appid), {})
            if entry.get("success") and isinstance(entry.get("data"), dict):
                d = entry["data"]
                results[game_id] = {
                    "appid": appid,
                    "name": d.get("name"),
                    "is_free": d.get("is_free"),
                    "release_date": d.get("release_date", {}),
                    "genres": [g.get("description") for g in d.get("genres", []) if g.get("description")],
                    "platforms": d.get("platforms", {}),
                    "pc_requirements": d.get("pc_requirements", {}),
                    "mac_requirements": d.get("mac_requirements", {}),
                    "linux_requirements": d.get("linux_requirements", {}),
                }
                ok += 1
            else:
                print(f"[steam] {game_id} ({appid}): no data")
        except Exception as e:
            print(f"[steam] {game_id} ({appid}): FAIL ({e})")
        time.sleep(0.35)
    (SOURCES / "steam_appdetails.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(f"[steam] done: {ok}/{len(pairs)} fetched")


if __name__ == "__main__":
    which = set(sys.argv[1:]) or {"blender", "openml", "steam"}
    if "blender" in which:
        fetch_blender()
    if "openml" in which:
        fetch_openml()
    if "steam" in which:
        fetch_steam()
