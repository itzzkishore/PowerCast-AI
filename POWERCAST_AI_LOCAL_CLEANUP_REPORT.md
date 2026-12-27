# POWERCAST AI — FINAL LOCAL PROJECT CLEANUP & SIZE OPTIMIZATION REPORT

**Date:** 2026-12-26  
**Original Project Size:** **`1,824.00 MB` (`1,912,601,874` bytes / ~`1.78 GiB`)**  
**Remaining Project Size:** **`491.13 MB` (`514,982,703` bytes / ~`0.48 GiB`)**  
**Total Space Reclaimed:** **`1,332.87 MB` (`1,397,619,171` bytes / ~`1.30 GiB`, `-73.1%`)**  

---

## 1. Original Project Size

Before cleanup, zero development servers were running on ports `3000` or `8000`, and the repository totaled **`1,824.00 MB`** (`1.78 GiB`). Over **73%** of that footprint consisted of regenerable caches, `node_modules`, and a broken legacy virtual environment.

---

## 2. Size of Each Major Folder (Before Cleanup)

| Folder / File | Size (MB) | Category | Action Taken |
|---|---:|---|---|
| `node_modules/` | `502.82` | Regenerable npm packages (`npm ci --dry-run` verified) | **Removed** (optional space saver; restore via `npm ci`) |
| `venv/` | `494.87` | Broken obsolete Python 3.14 venv (missing `C:\Python314\python.exe`, old Downloads path) | **Removed** (working env is external `D:\POWERCAST AI PROJECT\venv_py310_sys`) |
| `.next/` *(incl. `.next/cache`: 328.90 MB)* | `334.43` | Generated Next.js build output & webpack cache | **Removed** (restore via `npm run build`) |
| `backend/` | `294.48` | Source + original models + Stage 3.1 experiments + caches | **Caches removed only** (now `293.92 MB`) |
| └ `backend/app/models/` | `194.21` | Original `.joblib.bak` artifacts | **Preserved** |
| └ `backend/ml/experiments/stage3_1_v2_diagnostic/` | `99.32` | Stage 3.1 experimental `.joblib` files + `results.json` | **Preserved** (pending your approval to prune binaries) |
| └ `backend/tests/` | `0.20` | Backend test suites | **Preserved** |
| └ `backend/.pytest_cache/` | `0.01` | Generated pytest cache | **Removed** |
| `.git/` *(incl. `.git/lfs/objects`: 194.20 MB)* | `195.88` | Git history, branches, staged index & LFS objects | **Preserved** |
| `__pycache__/` *(6 backend dirs)* | `0.55` | Generated Python bytecode caches | **Removed** |
| `package-lock.json` | `0.38` | Reproducible npm lockfile | **Preserved** |
| `components/` | `0.31` | Frontend React components | **Preserved** |
| `tsconfig.tsbuildinfo` | `0.19` | Generated TypeScript incremental build cache | **Removed** |
| `lib/` | `0.09` | Frontend hooks, services, stores, types | **Preserved** |
| `docs/` | `0.07` | Project documentation | **Preserved** |
| `app/` | `0.04` | Next.js App Router pages & API routes | **Preserved** |
| `public/` | `0.03` | Static assets & demo CSVs | **Preserved** |
| `supabase/` | `0.02` | SQL migrations | **Preserved** |
| `__tests__/` | `0.02` | Frontend Jest suites | **Preserved** |
| `.pytest_cache/` | `0.00` (`4.6 KB`) | Generated root pytest cache | **Removed** |
| `.swc/` | `0.00` | Empty generated SWC cache dir | **Removed** |
| Reports, PDFs, configs, `.env.local`, `backend/.env` | `~0.40` | Documentation, reports, configuration | **Preserved** |

---

## 3. Files & Folders Removed

All removed items were verified **`tracked=False`** (not tracked or staged in Git) prior to deletion:

- `.next/` (334.43 MB)
- `node_modules/` (502.82 MB) — verified reproducible via `npm ci --dry-run` (`up to date in 2s`, exit `0`)
- `venv/` (494.87 MB) — verified broken (`did not find executable at 'C:\Python314\python.exe'`)
- `tsconfig.tsbuildinfo` (0.19 MB)
- `.pytest_cache/` and `backend/.pytest_cache/` (0.01 MB)
- `.swc/` (0.00 MB)
- `backend/app/__pycache__`, `backend/app/api/__pycache__`, `backend/app/core/__pycache__`, `backend/app/services/__pycache__`, `backend/ml/__pycache__`, `backend/tests/__pycache__` (0.55 MB)

*(Note: `package.json` still contains a legacy `"backend": "cd backend && ..\\venv\\Scripts\\python -m app.main"` script entry; update it only if you create a new local `venv` pointing to Python 3.10 or want it to reference your preferred interpreter.)*

---

## 4. Space Reclaimed

- **Before:** `1,824.00 MB` (`1,912,601,874` bytes)
- **After:** `491.13 MB` (`514,982,703` bytes)
- **Reclaimed:** **`1,332.87 MB` (`1,397,619,171` bytes / ~`1.30 GiB`) — `73.1%` smaller.**

---

## 5. Files Preserved & Directory Structure Check

All primary directories remain cleanly organized in place (no risky cosmetic moves):
- `app/` ✅
- `components/` ✅
- `lib/` ✅
- `public/` ✅
- `backend/` ✅ *(incl. original `.joblib.bak` models, `backend/ml/` scripts & Stage 3.1 experiment outputs, tests)*
- `supabase/` ✅
- `docs/` ✅
- `__tests__/` ✅
- `.github/` ✅
- `.git/` (incl. `.git/lfs/objects`) ✅
- `.env.local` & `backend/.env` (both **exist=True**, **ignored=True**, untouched) ✅
- All Stage 0–7 & release reports + `README.md` + `SETUP.md` + `AGENTS.md` ✅
- External Stage 0 backup (`D:\POWERCAST AI PROJECT\Powercast AI_stage0_backup_2026-12-25`) ✅

---

## 6. Remaining Project Size Breakdown

| Entry | Size (MB) | Share of Remaining |
|---|---:|---:|
| `backend/` (`models/` 194.21 MB + `ml/experiments/` 99.34 MB + source/tests 0.37 MB) | `293.92` | `59.8%` |
| `.git/` (`.git/lfs/objects/` 194.20 MB + repo metadata 1.68 MB) | `195.88` | `39.9%` |
| All frontend source, lockfile, docs, configs, tests & reports combined | `1.33` | `0.3%` |
| **Total** | **`491.13`** | **`100%`** |

---

## 7. Git Status Before and After

| Check | Before Cleanup | After Cleanup |
|---|---|---|
| Active branch | `release/v1.0-stabilized` | `release/v1.0-stabilized` |
| Safety branches (`archive/pre-flatten-a068ea5`, `main`) | `a068ea5` | `a068ea5` |
| Staged entries | **`219`** | **`219`** *(identical)* |
| Unstaged modified/deleted | **`0`** | **`0`** |
| Untracked files | `1` (`POWERCAST_AI_PRE_COMMIT_VERIFICATION.md`) | `1` (`POWERCAST_AI_PRE_COMMIT_VERIFICATION.md`, before writing this report) |

No commit, push, reset, clean, restore, or history rewrite was performed.

---

## 8. Model Hash Verification

Both original artifacts are **100% byte-for-byte unchanged**:

- `backend\app\models\xgboost_model.joblib.bak`  
  `504A3DFEF8EEC10F2BA696EC723A01E65FFEB816E43CCCAB789059DC45C385B6`
- `backend\app\models\xgboost_model_SOUTH_TN_TNEB.joblib.bak`  
  `F0BE8A99BD87A42CA07E9DB6B6BE46A6A7F21FB75C13AFEEBFE380C25505C57A`

---

## 9. Remaining Cleanup Opportunities (Require Your Explicit Approval)

1. **Stage 3.1 experimental model binaries (`99.27 MB`, already `.gitignore`d):**
   - `backend/ml/experiments/stage3_1_v2_diagnostic/exp_a_direct_purged_nowx.joblib` (`74.11 MB`)
   - `backend/ml/experiments/stage3_1_v2_diagnostic/exp_c_residual_24h_anchor_wx.joblib` (`12.78 MB`)
   - `backend/ml/experiments/stage3_1_v2_diagnostic/exp_b_residual_24h_nowx.joblib` (`12.38 MB`)
   - *Preserved as requested.* Deleting only those three `.joblib` files (while keeping `results.json` and the script) would reduce the folder further from `491.13 MB` → **`~391.86 MB`**.
2. **To restore the local dev environment later:**
   - Frontend: run `npm ci` (and `npm run build` when needed).
   - Backend: use the existing Python 3.10 environment at `D:\POWERCAST AI PROJECT\venv_py310_sys` (or create a fresh `python3.10 -m venv venv` and run `pip install -r backend/requirements.txt`).
3. **Optional `.gitignore` polish:** Add `.swc/` to `.gitignore` so future SWC caches stay ignored automatically.
