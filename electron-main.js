// CLKEdge desktop shell — runs the market-data proxy in-process and shows
// the dashboard in a native window. The dashboard HTML and proxy are the
// same files as the browser version, copied in by scripts/copy-src.js.
const { app, BrowserWindow, shell, ipcMain } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const net = require('net');
const fs = require('fs');

// Only one CLKEdge at a time — a second launch focuses the existing window
// instead of fighting the first instance for port 3001. CLKEDGE_DEV=1
// side-steps the lock (and uses throwaway state) so a dev copy can run
// next to an installed one without touching its data.
if (process.env.CLKEDGE_DEV) {
  app.setPath('userData', path.join(require('os').tmpdir(), 'clkedge-dev'));
} else {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) app.quit();
}

let mainWindow = null;

// The dashboard talks to http://localhost:3001. If a proxy is already
// listening there (e.g. a dev instance started by hand), reuse it —
// otherwise start our bundled copy inside this process. Re-checked on an
// interval: if the external proxy we were reusing goes away (its window
// closed, another CLKEdge instance exited), the bundled one takes over
// automatically instead of leaving the dashboard offline.
let bundledProxyStarted = false;
function startProxyIfNeeded() {
  if (bundledProxyStarted) return;
  const probe = net.connect({ port: 3001, host: '127.0.0.1' });
  probe.setTimeout(1500);
  const startBundled = () => {
    probe.destroy();
    if (bundledProxyStarted) return;
    try {
      require(path.join(__dirname, 'app', 'proxy.js'));
      bundledProxyStarted = true;
      console.log('CLKEdge proxy started in-process on port 3001.');
    } catch (e) {
      console.error('Failed to start bundled proxy:', e.message);
    }
  };
  probe.once('connect', () => {
    probe.destroy();
    console.log('Port 3001 already serving — reusing the running proxy.');
  });
  probe.once('error', startBundled);
  probe.once('timeout', startBundled);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 950,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#080808',
    autoHideMenuBar: true,
    title: 'CLKEdge',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    // Custom chrome: the page's own .titlebar strip is the draggable frame;
    // Windows keeps native min/max/close buttons via the overlay, themed to
    // match. Height matches the .titlebar CSS (38px).
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#0a0f1a',
      symbolColor: '#b0b8c8',
      height: 38,
    },
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'app', 'CLKEdge.html'));
  // External links (TradingView, news articles) open in the default
  // browser, never inside the app shell.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

// ── Auto-update ─────────────────────────────────────────────────────────
// Checks the GitHub Releases feed configured in package.json's
// build.publish, downloads silently in the background if a newer version
// exists, and applies it on the NEXT natural app restart (autoInstallOnAppQuit)
// — deliberately never force-restarts mid-session, since the user may have
// open paper-trading positions. A native OS notification fires when a
// download completes (electron-updater's own, separate from the in-app
// notify() used for trading events).
//
// The Dashboard tab's "Check for Updates" button (CLKEdge.html) drives this
// via preload.js's IPC bridge, and gets live progress back through the
// 'update-status' events pushed below — same autoUpdater instance either way,
// so a manual click and the periodic background check never race each other.
//
// Requires a real release feed to do anything — see README.md for the
// one-time setup (create the GitHub repo, set GH_TOKEN, run `npm run
// release`). Until that's done, checks report back as "not configured"
// instead of failing with a raw 404.
function isUpdateFeedConfigured() {
  if (!app.isPackaged) return false; // no resources/app-update.yml when running unpacked
  // electron-builder strips package.json's "build" key from the packaged
  // app, so this has to read the generated feed config (resources/app-update.yml)
  // instead — that's the same file autoUpdater itself reads.
  try {
    const feedConfig = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8');
    return !feedConfig.includes('REPLACE_WITH_YOUR_GITHUB_USERNAME');
  } catch (e) {
    return false; // no feed config bundled — nothing to check against
  }
}

function sendUpdateStatus(status) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-status', status);
}

function setupAutoUpdater() {
  if (process.env.CLKEDGE_DEV || !isUpdateFeedConfigured()) {
    console.log('Auto-update not configured (app-update.yml owner is still a placeholder) — skipping background checks.');
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (err) => {
    console.error('Auto-update error:', err.message);
    sendUpdateStatus({ state: 'error', message: err.message });
  });
  autoUpdater.on('checking-for-update', () => sendUpdateStatus({ state: 'checking' }));
  autoUpdater.on('update-available', (info) => {
    console.log('Update available:', info.version);
    sendUpdateStatus({ state: 'available', version: info.version });
  });
  autoUpdater.on('update-not-available', () => sendUpdateStatus({ state: 'not-available' }));
  autoUpdater.on('download-progress', (p) => sendUpdateStatus({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => {
    console.log('Update downloaded — will install on next restart:', info.version);
    sendUpdateStatus({ state: 'downloaded', version: info.version });
  });
  const check = () => autoUpdater.checkForUpdatesAndNotify().catch(e => console.error('checkForUpdatesAndNotify failed:', e.message));
  check();
  setInterval(check, 4 * 3600 * 1000); // re-check periodically — the app can stay open for days
}

// Manual check from the Dashboard's Update button. Reuses the exact same
// autoUpdater as the background check — no separate code path to drift out
// of sync with it.
ipcMain.handle('update-check', async () => {
  if (process.env.CLKEDGE_DEV || !app.isPackaged) {
    return { state: 'not-configured', message: 'Updates only run in the installed app, not this dev copy.' };
  }
  if (!isUpdateFeedConfigured()) {
    return { state: 'not-configured', message: 'No update feed configured yet.' };
  }
  try {
    await autoUpdater.checkForUpdates();
    return { state: 'checking' }; // real outcome follows via 'update-status' events above
  } catch (e) {
    return { state: 'error', message: e.message };
  }
});

ipcMain.on('update-install', () => autoUpdater.quitAndInstall());

app.whenReady().then(() => {
  startProxyIfNeeded();
  setInterval(startProxyIfNeeded, 15000); // self-heal if a reused external proxy dies
  createWindow();
  setupAutoUpdater();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
