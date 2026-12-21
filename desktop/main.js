const { app, BrowserWindow, shell, Menu, session } = require("electron");
const path = require("path");

const LIVE_APP_URL = process.env.GAAVCURRY_APP_URL || "https://gaavcurry.aurafam.in/";
let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: "Gaav Curry • Admin & Kitchen Console",
    icon: path.join(__dirname, "..", "public", "gaavcurry-logo.png"),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  // Minimal menu with quick Reload & Hard Refresh (Clear Cache) for instant updates
  const menuTemplate = [
    {
      label: "App",
      submenu: [
        {
          label: "Reload (F5)",
          accelerator: "F5",
          click: () => mainWindow?.reload()
        },
        {
          label: "Hard Refresh / Clear Cache",
          accelerator: "CmdOrCtrl+Shift+R",
          click: async () => {
            await session.defaultSession.clearCache();
            mainWindow?.loadURL(`${LIVE_APP_URL}?_u=${Date.now()}`);
          }
        },
        { type: "separator" },
        { role: "quit", label: "Exit" }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));

  mainWindow.loadURL(LIVE_APP_URL);

  // Open external links (WhatsApp wa.me, Google Maps, Cashfree docs) in default Windows browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(LIVE_APP_URL) || url.includes("/api/invoice/")) {
      return { action: "allow" };
    }
    shell.openExternal(url);
    return { action: "deny" };
  });

  // Friendly offline screen with 1-click Retry if internet drops
  mainWindow.webContents.on("did-fail-load", (_ev, errorCode, errorDesc) => {
    if (errorCode === -3) return; // Aborted navigation
    mainWindow.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(`
        <!doctype html>
        <html><body style="font-family:Segoe UI,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#f8fafc;color:#0f172a;">
          <div style="text-align:center;background:#fff;padding:36px 42px;border-radius:16px;border:1px solid #e2e8f0;box-shadow:0 8px 24px rgba(15,23,42,0.08);max-width:420px;">
            <div style="font-size:2.4rem;margin-bottom:8px;">📡</div>
            <h2 style="margin:0 0 8px;">Connection Lost</h2>
            <p style="color:#64748b;font-size:0.9rem;margin:0 0 18px;">Could not reach Gaav Curry Live Server (${errorDesc}). Check internet and retry.</p>
            <button onclick="location.href='${LIVE_APP_URL}'" style="background:#065f46;color:#fff;border:none;border-radius:8px;padding:10px 22px;font-weight:700;cursor:pointer;font-size:0.95rem;">🔄 Retry Now</button>
          </div>
        </body></html>`)
    );
  });
}

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
