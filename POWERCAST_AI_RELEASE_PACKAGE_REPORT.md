# POWERCAST AI — FINAL RELEASE PACKAGE REPORT

**Date:** 2026-12-25  
**Release Branch:** `release/v1.0-stabilized` (**staged, NOT committed, NOT pushed, NO remote configured**)  
**Safety Branch:** `archive/pre-flatten-a068ea5` (points to original `HEAD` `a068ea5`)  
**Package Manager:** `npm` (`package-lock.json` only)  

> [!IMPORTANT]
> **Action Required — Rotate Exposed Template API Keys:**  
> Before staging, inspection of `.env.local.example` and `backend/.env.example` revealed hardcoded Groq and OpenWeather API key values. Both template files were immediately **scrubbed to clean empty placeholders** (zero secrets are staged in `release/v1.0-stabilized`). You should **rotate both keys** in your Groq and OpenWeather dashboards because they existed on disk (and in the local Stage 0 backup).

---

## 1. Dependency Fixes and Remaining Vulnerabilities

### Changes Applied (`package.json` + `package-lock.json`)
1. **Moved testing-only packages from `dependencies` → `devDependencies`:**
   - `@testing-library/dom` (`^10.4.1`)
   - `@testing-library/jest-dom` (`^6.0.0`)
   - `@testing-library/react` (`^16.3.3`)
   - `babel-jest` (`^29.0.0`)
   - `jest` (`^29.0.0`)
   - `ts-jest` (`^29.0.0`)
2. **Upgraded direct runtime dependency:**
   - `papaparse`: `^5.5.3` → **`^5.7.1`** (patches `GHSA-2m3w-6mh6-8j3w` CSV parsing DoS).
3. **Applied safe non-breaking updates via `npm audit fix`** (no `--force`).
4. **Preserved `next: "^15.5.31"`** — did **not** force a breaking Next.js 16 migration.

### Before vs. After Audit Summary
| Scope | Before (Stage 7) | After (Final Release) |
|---|---|---|
| `npm audit --omit=dev` (production) | **15** (1 low, 3 mod, 9 high, **2 critical**) | **2** (**0 critical**, 1 high `postcss`, 1 mod `next` via `postcss`) |
| `npm audit` (all deps incl. dev) | **22** (1 low, 3 mod, 13 high, **4 critical**) | **6** (**0 critical**, 5 high, 1 mod) |

### Remaining Vulnerabilities (Honest Breakdown)
- **Production (`--omit=dev`, 2 findings):**
  - `postcss <=8.5.22` (high, bundled inside `next`) — `npm audit fix --force` recommends breaking `next@16.5.3`.
  - `next` (moderate, **solely `via: postcss`**; zero direct Next.js CVEs on `15.5.31`).
- **Dev-only (4 additional findings):**
  - `parse5 7.0.0 - 8.1.0` (high) → `@types/jsdom`, `jsdom`, `jest-environment-jsdom` (`npm audit fix --force` recommends breaking downgrade to `jest-environment-jsdom@28.1.3`).

---

## 2. Release Branch and Safety Branch Status

| Branch | Commit | Role |
|---|---|---|
| `archive/pre-flatten-a068ea5` | `a068ea5` | Immutable safety bookmark preserving original pre-flatten `HEAD`. |
| `main` | `a068ea5` | Untouched original branch. |
| **`release/v1.0-stabilized`** *(current)* | `a068ea5` + **staged changes** | Clean reconciled release ready for your review and commit. |

- **Commit created:** **NO**
- **Remote configured:** **NO** (`git remote -v` is empty)
- **Push executed:** **NO**
- **Stage 0 backup verified:** `D:\POWERCAST AI PROJECT\Powercast AI_stage0_backup_2026-12-25` (**exists**, 165 files).

---

## 3. Git Reconciliation Summary

Reconciled the pre-existing `POWERCAST AI/...` → flattened repository root layout cleanly using normal `git add -A` with rename detection (`-M`), without losing original history:

- **Staged summary:** `218 files changed, 18435 insertions(+), 11348 deletions(-)` (prior to staging this report)
  - **Renamed (`R`):** **125** files cleanly mapped from `POWERCAST AI/...` → root paths
  - **Added (`A`):** **51** new/heavily reworked files (Stages 1–7 code, tests, SQL migrations, docs, reports)
  - **Deleted (`D`):** **42** legacy paths:
    - `16` previously committed Python bytecode caches (`__pycache__/*.cpython-314.pyc`)
    - `9` removed unused legacy files/lockfile (`dispatch-tab.tsx`, `forecasts-tab.tsx`, `kpi-grid.tsx`, `portfolio-chart.tsx`, `scenarios-tab.tsx`, `lib/gemini.ts`, `industrialize.py`, `pnpm-lock.yaml`, etc.)
    - `17` heavily rewritten source files whose similarity fell below Git's default 50% rename threshold (paired with their new root `A` versions)
  - **Unstaged / untracked remaining:** **0**

---

## 4. Files Included and Excluded

### Included
- Complete Next.js 15 frontend (`app/`, `components/`, `lib/`, `public/`, `middleware.ts`, `next.config.mjs`, `postcss.config.mjs`, `tsconfig.json`, `components.json`)
- FastAPI backend (`backend/app/`, `backend/requirements.txt`, `backend/Dockerfile`)
- Reproducible ML training/evaluation scripts (`backend/ml/` — code and diagnostic `results.json` metadata)
- All frontend & backend tests (`__tests__/`, `backend/tests/`, `jest.config.mjs`, `jest.setup.ts`)
- Supabase SQL migrations (`supabase/migrations/001_initial_schema.sql` → `20261225_stage5_strict_rls.sql`)
- Deployment configs (`Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`)
- Scrubbed env templates (`.env.local.example`, `backend/.env.example`)
- Documentation & reports (`README.md`, `SETUP.md`, `AGENTS.md`, `CHANGES.md`, `docs/`, audit & Stage 0–7 reports, `POWERCAST_AI_RELEASE_PACKAGE_REPORT.md`)
- Original `.joblib.bak` model artifacts via **Git LFS pointers only** (133–134 bytes each)

### Excluded (Verified via `git check-ignore`)
- Real env files & secrets: `.env.local`, `backend/.env`
- Dependencies & runtimes: `node_modules/`, `venv/`, `venv_*/`
- Build & test caches: `.next/`, `tsconfig.tsbuildinfo`, `next-env.d.ts`, `__pycache__/`, `.pytest_cache/`, `backend/.pytest_cache/`, `coverage/`, `*.log`
- Experimental Stage 3.1 model binaries (~99 MB): `backend/ml/experiments/**/*.joblib`

### Staged Security & Size Audit
- **Staged files matching env/secret names:** `.env.local.example` and `backend/.env.example` ONLY (both scrubbed to empty placeholders).
- **Staged secret content matches:** **`0`**.
- **Staged Git blobs > 1 MB:** **`0`**.

---

## 5. Model Artifact Storage Decision

**Decision: Git LFS (already installed and configured — `git-lfs/3.8.0`).**

- **Important fix applied:** `.gitattributes` previously tracked only `*.joblib`, leaving `*.joblib.bak` unprotected (which would have exceeded GitHub's 100 MB raw file limit with the 115.28 MB Swiss artifact). Added:
  ```gitattributes
  *.joblib filter=lfs diff=lfs merge=lfs -text
  *.joblib.bak filter=lfs diff=lfs merge=lfs -text
  ```
- **Verified staged LFS pointers match original SHA-256 hashes identically:**
  - `backend/app/models/xgboost_model.joblib.bak`: **134 bytes** pointer → `sha256:504a3dfef8eec10f2ba696ec723a01e65ffeb816e43cccab789059dc45c385b6` (`120874608` bytes)
  - `backend/app/models/xgboost_model_SOUTH_TN_TNEB.joblib.bak`: **133 bytes** pointer → `sha256:f0be8a99bd87a42ca07e9db6b6be46a6a7f21fb75c13afeebfe380c25505c57a` (`82759123` bytes)
- **Experimental Stage 3.1 `.joblib` files:** Excluded via `.gitignore` so they are never packaged as production models.
- *Note for GitHub push:* Ensure your GitHub account has Git LFS storage quota (~204 MB for the two model objects) before running `git push`; alternatively, track pointers externally via GitHub Releases / cloud object storage.

---

## 6. Final Automated Test Results

| Suite | Command | Result |
|---|---|---|
| Backend `pytest` (6 suites, incl. real XGBoost & security regression) | `Push-Location backend; python -m pytest -v` (`venv_py310_sys`) | **72 passed, 0 failed** (`34.84s`, 3 deprecation warnings) |
| Frontend `jest` (5 suites) | `npx.cmd jest --ci --watchAll=false` | **5/5 suites, 21/21 tests passed** (`11.466s`) |

---

## 7. Build and TypeScript Results

| Check | Command | Result |
|---|---|---|
| TypeScript strict check | `npx.cmd tsc --noEmit` | **`exit 0` — 0 errors** |
| Next.js production build | `npm.cmd run build` (`Next.js 15.5.31`) | **`exit 0` — succeeded** (`14.3s`, Middleware `63.4 kB`) |
| Model artifact hashes | `Get-FileHash -Algorithm SHA256` | **Unchanged** (matches Stage 0 baseline) |

---

## 8. Remaining Limitations

1. **Key rotation required:** Rotate the Groq and OpenWeather API keys that were previously present in `.env.local.example` and `backend/.env.example`.
2. **Live Supabase verification pending:** Auth/JWT, persistence, and `20261225_stage5_strict_rls.sql` remain tested only with mocks/ephemeral keys until a real staging Supabase project is configured.
3. **Next.js 16 major advisory range:** Remaining `postcss`/`next` audit entries require a future breaking Next.js 16 upgrade.
4. **Dev-only `parse5` advisory:** Transitive inside `jest-environment-jsdom`; does not affect production runtime.
5. **ML provenance caveat:** Existing `.joblib.bak` artifacts lack verified original utility training datasets and are not validated for real-world utility dispatch.
6. **Simulated subsystems:** Grid telemetry, IEX prices, SCADA connectors, scenarios, and patterns remain explicitly simulated unless live feeds are integrated.

---

## 9. Exact Commands to Review, Commit, and Push the Release

Review everything first — **do not run push until you have verified your GitHub remote URL and rotated the two API keys.**

```powershell
# 1. Inspect branch and staged changes
git status
git diff --cached --stat
git diff --cached --name-status -M

# 2. Double-check staged env templates contain NO real secrets
git show :.env.local.example
git show :backend/.env.example

# 3. Verify Git LFS pointers (should be ~133-134 bytes each)
git show :backend/app/models/xgboost_model.joblib.bak
git show :backend/app/models/xgboost_model_SOUTH_TN_TNEB.joblib.bak

# 4. Commit the prepared release branch
git commit -m "release: v1.0-stabilized (Stages 0-7 security, ML, TS, cleanup & LFS)"

# 5. Add your GitHub remote and push (when ready)
git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
git push -u origin release/v1.0-stabilized
# Optional: also preserve the pre-flatten safety branch on remote
git push origin archive/pre-flatten-a068ea5
```

*(If you want `release/v1.0-stabilized` to become your default branch on GitHub, either merge it via Pull Request into `main` or set it as the default branch in repository settings.)*
