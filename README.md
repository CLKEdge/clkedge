# CLKEdge Desktop

Windows desktop build of CLKEdge — the paper-trading dashboard for forex, crypto,
and prediction markets (Kalshi / Polymarket).

The source of truth for the app's content lives in the development folder:

```
C:\Users\lande\OneDrive\Desktop\CLKEdge\CLKEdge.html
C:\Users\lande\OneDrive\Desktop\CLKEdge\proxy.js
```

`scripts/copy-src.js` pulls fresh copies of both into `app/` on every run/build,
applying two packaging-only patches to the proxy copy (the originals are never
modified):

1. **API key stripped** — the distributed app never ships a personal Anthropic
   key. App users who want the AI Chart Analyzer set the `ANTHROPIC_KEY`
   environment variable; every other feature works without it.
2. **Exit guard** — a port-3001 clash logs a warning instead of killing the
   whole desktop app (the shell already reuses an existing proxy if one is
   running).

## Commands

```
npm install        # one-time setup
npm start          # sync sources + run the app for development
npm run dist       # sync + icon + build the Windows installer into dist/
```

`npm run dist` produces `dist/CLKEdge-Setup-<version>.exe` — a one-click,
per-user installer (no admin rights needed). That file is the thing to
distribute.

## How the app works

- `electron-main.js` starts the market-data proxy **in-process** (unless port
  3001 is already serving, in which case it reuses it) and opens the dashboard
  in a native window.
- Paper-trading state persists in the app's local storage, same as the browser
  version, and survives restarts.
- External links open in the default browser, not inside the app.

## Notes

- The installer is unsigned, so Windows SmartScreen will show a "Windows
  protected your PC" prompt on first run — users click "More info" → "Run
  anyway". Code-signing certificates remove this but cost money.
- Live market data requires an internet connection; the app has no offline mode.
