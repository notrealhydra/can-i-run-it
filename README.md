# can-i-run-it

Zero-dependency static PC game performance estimator (`HTML` / `CSS` / `JS`). Runs completely in the browser with no account, no database, and no runtime network requests.

## Live site

Deployed via GitHub Pages (`.github/workflows/pages.yml`):
`https://sshcomet.github.io/can-i-run-it/`

## What's included

- **157 GPUs**, **119 CPUs**, **71 games**, 7 resolutions, 4 handheld presets.
- Browser WebGL GPU detection + honest confidence labels, fuzzy GPU/CPU search, DxDiag/`systeminfo`/`lspci` paste parser, multi-GPU selector, local saved profiles (export/import JSON), favourites, URL share links, PNG result card download, GPU/CPU/PC comparison, bulk My Games CSV report, light/dark themes, keyboard shortcuts (`/` search, `Esc` back).
- **3-tier engine (`engine.js`):** `Measured` → `Interpolated` → `Estimated`, keeping frame generation separate with latency warnings and displaying official Steam requirements.

## Data sources

- **OpenML `fps_benchmark` (44992)** — CC BY. 17,328 measured 1080p FPS rows across 19 games.
- **Blender Open Data** — CC0 1.0 Universal. Real median scores for 130 GPUs and 73 CPUs (Cycles rendering reference, not 1:1 gaming FPS).
- **Steam Store `appdetails`** — Official published PC requirements, platforms, and free-to-play status for 61 titles.
- **Gap-filling baselines:** Placeholder estimates clearly labeled `Estimated`.

## Local use & checks

```bash
python3 -m http.server 8000
node engine.test.js
```

To refresh open datasets locally (requires network for `fetch_real_data.py` and the Blender snapshot):

```bash
python3 fetch_real_data.py
python3 build_real_data.py
```
