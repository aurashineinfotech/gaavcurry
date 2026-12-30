const { app, BrowserWindow, shell, Menu, session, Tray, nativeImage } = require("electron");
const path = require("path");
const fs = require("fs");

const LIVE_APP_URL = process.env.GAAVCURRY_APP_URL || "https://gaavcurry.aurafam.in/";
const APP_ID = "in.aurafam.gaavcurry.admin";
let mainWindow = null;
let tray = null;
let isQuitting = false;

// Required on Windows 10/11 for Toast Notifications to appear in Action Center
app.setAppUserModelId(APP_ID);

// Allow instant loud order bell ringing without waiting for a click, and never throttle background audio/timers
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");

function getIconPath() {
  const packagedPath = path.join(process.resourcesPath || "", "gaavcurry-logo.png");
  if (fs.existsSync(packagedPath)) return packagedPath;
  return path.join(__dirname, "..", "public", "gaavcurry-logo.png");
}

function createWindow() {
  const iconPath = getIconPath();

  // Grant desktop notifications & audio permissions automatically inside the Windows app
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return permission === "notifications" || permission === "media";
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === "notifications" || permission === "media");
  });

  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: "Gaav Curry • Admin & Kitchen Console",
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });

  // Flash Windows taskbar icon whenever an order bell is ringing
  mainWindow.on("page-title-updated", (_ev, title) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.flashFrame(String(title || "").startsWith("🔔"));
  });

  // Keep running in System Tray when minimized/closed? Restore cleanly from tray or taskbar
  mainWindow.on("close", (ev) => {
    if (!isQuitting && tray) {
      ev.preventDefault();
      mainWindow.hide();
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
          click: async () => {
            await session.defaultSession.clearCache().catch(() => {});
            mainWindow?.loadURL(`${LIVE_APP_URL}?_u=${Date.now()}`);
          }
        },
        {
          label: "Hard Refresh / Clear Cache",
          accelerator: "CmdOrCtrl+Shift+R",
          click: async () => {
            await session.defaultSession.clearCache();
            mainWindow?.loadURL(`${LIVE_APP_URL}?_u=${Date.now()}`);
          }
        },
        {
          label: "Start Automatically with Windows",
          type: "checkbox",
          checked: app.getLoginItemSettings().openAtLogin,
          click: (menuItem) => {
            if (app.isPackaged) {
              app.setLoginItemSettings({ openAtLogin: !!menuItem.checked });
            }
          }
        },
        { type: "separator" },
        {
          label: "Exit",
          click: () => {
            isQuitting = true;
            app.quit();
          }
        }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));

  // Always clear HTTP cache on launch so every server/UI update reflects immediately in the .exe
  session.defaultSession.clearCache().catch(() => {}).finally(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.loadURL(`${LIVE_APP_URL}?_v=${Date.now()}`);
    }
  });

  // Open external links (WhatsApp wa.me, Google Maps, Cashfree docs) in default Windows browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(LIVE_APP_URL) || url.includes("/api/invoice/")) {
      return { action: "allow" };
    }
    shell.openExternal(url);
    return { action: "deny" };
  });

  // Friendly offline screen with 1-click Retry if internet drops
  mainWindow.webContents.on("did-fail-load", (_ev, errorCode, errorDesc, _validatedURL, isMainFrame) => {
    if (errorCode === -3 || isMainFrame === false) return; // Aborted navigation or subframe load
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

function createTray() {
  try {
    const icon = nativeImage.createFromPath(getIconPath());
    tray = new Tray(icon.isEmpty() ? getIconPath() : icon.resize({ width: 16, height: 16 }));
    tray.setToolTip("Gaav Curry • Admin & Kitchen Console");
    tray.setContextMenu(Menu.buildFromTemplate([
      {
        label: "Open Dashboard",
        click: () => {
          if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
          } else {
            createWindow();
          }
        }
      },
      {
        label: "Reload (F5)",
        click: async () => {
          await session.defaultSession.clearCache().catch(() => {});
          mainWindow?.loadURL(`${LIVE_APP_URL}?_u=${Date.now()}`);
        }
      },
      { type: "separator" },
      {
        label: "Quit Completely",
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ]));
    tray.on("click", () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } catch (_) {}
}

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    if (app.isPackaged) {
      try {
        const fs = require("fs");
        const flagFile = path.join(app.getPath("userData"), "autostart-init.json");
        if (!fs.existsSync(flagFile)) {
          app.setLoginItemSettings({ openAtLogin: true });
          fs.writeFileSync(flagFile, JSON.stringify({ initializedAt: new Date().toISOString() }));
        }
      } catch (_) {}
    }
    createWindow();
    createTray();
  });
}

app.on("before-quit", () => {
  isQuitting = true;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin" && isQuitting) app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
