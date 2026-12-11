# ARGON XAU/USD Trading Terminal

## Upload and run in Antigravity

1. Extract this ZIP into your Antigravity workspace.
2. Open the project folder (the folder containing `package.json`).
3. Install dependencies with `npm install`.
4. Copy `.env.example` to `.env` and add the required market-data credentials. Never upload real API keys into source control.
5. Start the app with `npm run dev`.
6. For a production build, run `npm run build`.

## Core features retained

- Argon terminal shell and dashboard with concise intelligence summary and trading decision context.
- Markets, Analytics, Strategy Lab, Risk Desk, Alerts, News, notification history, and Settings screens.
- XAU/USD technical analysis, market structure, support/resistance, liquidity, AMD, multi-timeframe analysis, and trade setup evaluation.
- Strategy Lab builder, backtesting, analytics, comparison, paper trading, charts, and saved strategy state.
- Interactive charts, market sentiment, ATR, data-source status, accuracy/calibration panels, and diagnostic UI panels.
- Twelve Data REST/WebSocket services, market data processing, Metalflow service, and zero-cost usage guard.
- Floating position calculator, trade/alert modals, notifications, and persistent app stores.

## Render Private Deployment

### Required & Optional Environment Variables

Configure these in **Render Dashboard → Environment** (never commit `.env` or secret values):

- `OWNER_ACCESS_USER` *(Required secret)* — Owner login username (HTTP Basic Auth).
- `OWNER_ACCESS_PASSWORD` *(Required secret)* — Owner login password (HTTP Basic Auth). Server fails closed if unset.
- `TWELVE_DATA_API_KEY` *(Required secret)* — Raw Twelve Data REST API key.
- `METALFLOW_API_KEY` *(Optional secret)* — MetalflowAPI key for supplemental daily closes.
- `NODE_ENV=production` — Serves compiled static assets from `dist/`.
- `ENABLE_TWELVE_DATA_WS=false` — Keeps WebSockets suspended in REST-only mode.

Build & start settings (matching `render.yaml` & `package.json` with Node.js 22):

- **Build command:** `npm install --include=dev && npm run build`
- **Start command:** `npm start` (`tsx server.ts`)
- **Health check path:** `/healthz` (`GET /healthz` returns `{"ok":true,"status":"UP","mode":"REST_ONLY"}` without exposing secrets or triggering upstream APIs; all other routes and `/api/*` endpoints require owner authentication).

### HTTP Basic Authentication Caching & Logout Notes

- Browsers cache HTTP Basic Auth credentials in memory for the current origin/session so same-origin requests, charts, diagnostics, and background polling authenticate seamlessly after sign-in.
- Because standard browsers do not expose a universal cross-browser "Sign Out" hook for HTTP Basic Auth, close all browser tabs/windows (or use a private/incognito window) to clear cached credentials. Always access deployed instances over HTTPS (`https://*.onrender.com`).

### Browser-Local Data & Cross-Origin Migration

- Strategies, paper trades, alerts, surveillance rules, risk parameters, manual S&R levels, and preferences live in browser `localStorage` (zero server database writes).
- Because `localStorage` is strictly isolated per origin, data created on `http://localhost:3000` will **not** transfer automatically to `https://<your-service>.onrender.com`. Export a snapshot via **Backup & Recovery** before switching origins/devices and import/restore it on Render.

## Notes

This repository runs as a single Node.js Web Service (`Express` backend + Vite React frontend). Development-only planning metadata was removed prior to restoration while retaining all application features, REST market-data engines, and Backup & Recovery functionality.
