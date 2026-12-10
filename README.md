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

## Notes

This package has been reduced to exactly 100 files. Development-only test/replay suites, AI Studio planning metadata, and standalone diagnostic scripts were removed; application features and runtime services were retained.
