try {
  const envPath = require("path").join(__dirname, ".env");
  const parsedEnv = {};
  const envLines = require("fs").readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of envLines) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) {
      parsedEnv[m[1]] = m[2].replace(/^['"]|['"]$/g, "").trim();
    }
  }
  for (const [k, v] of Object.entries(parsedEnv)) {
    if (v && (!process.env[k] || String(process.env[k]).includes("your_"))) {
      process.env[k] = v;
    }
  }
} catch (_) {}

process.on("uncaughtException", (err) => {
  console.error("Uncaught Exception:", err);
});
process.on("unhandledRejection", (reason, promise) => {
  console.error("Unhandled Rejection at:", promise, "reason:", reason);
});

const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const XLSX = require("xlsx");
const QRCode = require("qrcode");

const UPLOADS_PROOFS_DIR = path.join(__dirname, "public", "uploads", "proofs");
const UPLOADS_MENU_DIR = path.join(__dirname, "public", "uploads", "menu");
try {
  fs.mkdirSync(UPLOADS_PROOFS_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_MENU_DIR, { recursive: true });
} catch (_) {}

const {
  db,
  saveDb,
  upsertSingleOrder,
  getOperatingStatus,
  calculateCartPricing,
  addOwnerNotification,
  addWebhookLog,
  logChatMessage,
  hasProcessedWamid,
  markProcessedWamid,
  getNextOrderId,
  createSqliteBackupSnapshot,
  listSqliteBackups,
  getDatabaseHealth,
  setKvMeta,
  saveKvKey,
  saveWhatsAppSession
} = require("./data/store");

const {
  normalizePhone,
  getIntegrationReadiness,
  sendWhatsAppMessage,
  createRazorpayPaymentLink,
  verifyRazorpaySignature,
  bookDelivery,
  bookPorterDelivery,
  bookBorzoDelivery,
  calculateBorzoPrice,
  testBorzoConnection,
  cancelBorzoOrder,
  borzoService,
  shiprocketService
} = require("./services/integrations");

const {
  getSession,
  getCustomerMapUrl,
  getDirectUpiPayUrl,
  getOrderTrackUrl,
  notifyCustomerMarkedUpiPaid,
  approveOrderUpiPayment,
  rejectOrderUpiPayment,
  confirmWhatsAppCustomerMapLocation,
  handleIncomingWhatsAppMessage
} = require("./services/whatsappBotEngine");

const {
  getCashfreeCredentials,
  isCashfreeConfigured,
  createCashfreeOrderSession,
  verifyCashfreeOrderPaid,
  verifyCashfreeWebhookSignature
} = require("./services/cashfreeService");

const {
  ensureInventorySeeded,
  deductInventoryForOrder,
  restoreInventoryForOrder,
  adjustIngredientStock,
  upsertIngredient,
  deleteIngredient,
  setDishRecipe,
  getInventoryOverview
} = require("./services/inventoryService");

const {
  buildMoneyReport,
  buildFullItemReport
} = require("./services/reportService");

ensureInventorySeeded();

const {
  formatTimeIST,
  isLiveSlotLabel,
  getAvailableTimeSlots,
  scheduleOrderAfterPayment,
  processScheduledOrdersTick,
  triggerImmediateBorzoBooking,
  getBorzoWalletStatus,
  getCachedBorzoWalletSnapshot,
  startDispatchScheduler
} = require("./services/dispatchScheduler");

const {
  timingSafeEqualStr,
  checkPinBruteForce,
  recordFailedPinAttempt,
  clearFailedPinAttempts,
  checkRateLimit,
  computeInvoiceAccessKey,
  verifyInvoiceAccessKey,
  verifyCustomerAccessKey,
  verifyMetaWebhookSignature,
  securityHeadersMiddleware
} = require("./services/securityGuard");

function maskSecretValue(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (s.length <= 8) return "••••••••";
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function syncWhatsAppConfigToEnv() {
  const wa = db?.config?.whatsappApi;
  if (!wa || typeof wa !== "object") return;
  const map = {
    accessToken: "WHATSAPP_ACCESS_TOKEN",
    phoneNumberId: "WHATSAPP_PHONE_NUMBER_ID",
    wabaId: "WABA_ID",
    appId: "META_APP_ID",
    appSecret: "META_APP_SECRET",
    verifyToken: "WHATSAPP_VERIFY_TOKEN",
    apiVersion: "WHATSAPP_API_VERSION"
  };
  for (const [k, envKey] of Object.entries(map)) {
    if (Object.prototype.hasOwnProperty.call(wa, k)) {
      const val = String(wa[k] || "").trim();
      if (val) process.env[envKey] = val;
      else delete process.env[envKey];
    }
  }
}

syncWhatsAppConfigToEnv();

function syncDeliveryConfigToEnv() {
  const d = db?.config?.deliveryApi;
  if (!d || typeof d !== "object") return;
  if (d.provider) process.env.DELIVERY_PROVIDER = String(d.provider).trim();
  const map = {
    borzoAuthToken: "BORZO_AUTH_TOKEN",
    borzoEnv: "BORZO_ENV",
    porterApiKey: "PORTER_API_KEY",
    shiprocketEmail: "SHIPROCKET_API_EMAIL",
    shiprocketPassword: "SHIPROCKET_API_PASSWORD",
    pickupName: "BORZO_PICKUP_NAME",
    pickupPhone: "BORZO_PICKUP_PHONE",
    pickupAddress: "BORZO_PICKUP_ADDRESS",
    pickupLat: "BORZO_PICKUP_LAT",
    pickupLng: "BORZO_PICKUP_LNG"
  };
  for (const [k, envKey] of Object.entries(map)) {
    if (Object.prototype.hasOwnProperty.call(d, k)) {
      const val = String(d[k] ?? "").trim();
      if (val) process.env[envKey] = val;
      else delete process.env[envKey];
    }
  }
}

syncDeliveryConfigToEnv();

function syncPaymentConfigToEnv() {
  const cfg = db?.config;
  if (!cfg || typeof cfg !== "object") return;
  const map = {
    razorpayKeyId: "RAZORPAY_KEY_ID",
    razorpayKeySecret: "RAZORPAY_KEY_SECRET",
    razorpayWebhookSecret: "RAZORPAY_WEBHOOK_SECRET",
    cashfreeAppId: "CASHFREE_APP_ID",
    cashfreeSecretKey: "CASHFREE_SECRET_KEY",
    cashfreeEnv: "CASHFREE_ENV"
  };
  for (const [k, envKey] of Object.entries(map)) {
    if (Object.prototype.hasOwnProperty.call(cfg, k)) {
      const val = String(cfg[k] || "").trim();
      if (val) process.env[envKey] = val;
    }
  }
  if (!cfg.ownerPhone || /98336\s?28782/.test(String(cfg.ownerPhone))) {
    cfg.ownerPhone = "+91 7834001234";
    saveDb(db);
  }
  if (!cfg.deliveryRadiusKm || Number(cfg.deliveryRadiusKm) > 10) {
    cfg.deliveryRadiusKm = 10;
    saveDb(db);
  }
  if (!cfg.gstNumber || cfg.gstNumber === "27AABCG4821M1Z5") {
    cfg.gstNumber = "27ABBFP6763D1Z6";
    saveDb(db);
  }
  if (!cfg.merchantUpiId || cfg.merchantUpiId === "gaavcurry@upi" || cfg.merchantUpiId === "gaavcurry01@okhdfcbank") {
    cfg.merchantUpiId = process.env.MERCHANT_UPI_ID || "paytmqr6vnxny@ptys";
    saveDb(db);
  }
  if (!cfg.bankDetails || !cfg.bankDetails.accountNumber) {
    cfg.bankDetails = {
      accountName: "Parampara Foods",
      accountNumber: "59209833628782",
      ifscCode: "HDFC0000182",
      branch: "Thakur Complex"
    };
    saveDb(db);
  }
  const seafoodThaliDefaults = {
    "THA-020": 550, // Surmai Thali
    "THA-021": 550, // Pomfret Thali
    "THA-022": 399, // Bangda Thali
    "THA-023": 399, // Bombil Thali
    "THA-024": 399, // Prawns Thali
    "THA-025": 220, // Jawla (Sukat) Bhakari Thali
    "TAN-070": 550, // Pomfret Tava / Rava Fry
    "TAN-071": 399, // Bombil Rava Fry
    "TAN-072": 399  // Bangda Tava / Rava Fry
  };
  let menuPriceUpdated = false;
  if (Array.isArray(db.categories)) {
    const mappedCats = db.categories.map((c) => (c === "Tandoori & Starters" || c === "Tandoori" ? "Starters" : c));
    const dedupCats = [...new Set(mappedCats)];
    if (JSON.stringify(dedupCats) !== JSON.stringify(db.categories)) {
      db.categories = dedupCats;
      menuPriceUpdated = true;
    }
  }
function classifyDishCuisineAndSubCat(item) {
  const id = String(item?.id || "").toUpperCase();
  const nm = String(item?.name || "").toLowerCase();
  const cat = String(item?.category || "");

  if (id.startsWith("CHI-") || cat === "Chinese") {
    if (nm.includes("soup")) return { cuisine: "Chinese", subCategory: "Soups" };
    if (nm.includes("noodle")) return { cuisine: "Chinese", subCategory: "Noodles" };
    return { cuisine: "Chinese", subCategory: "Fried Rice" };
  }

  // Punjabi Menu items (exact match to PUNJABI MENU sheet)
  if (
    /kurkure|paneer pakoda|paneer koliwada|paneer crispy|paneer manchurian|paneer chilly|paneer schezwan|paneer 65|veg crispy|veg chilly|veg pakoda|veg manchurian|mushroom chilly/i.test(nm)
  ) {
    return { cuisine: "Punjabi", subCategory: "Veg Starters" };
  }
  if (
    /mix veg|green peas masala|mushroom masala|mushroom kadai|mushroom handi|alu matar|aloo matar|veg kolhapuri|veg kadai|kaju kadai|kaju masala|paneer lasooni|paneer hyd|paneer kaju|paneer tawa|paneer butter|matar paneer|paneer masala|paneer bhurji|paneer do pyaza|paneer do pyaja|paneer koliwada masala|paneer mushroom masala|paneer chingari|kadai paneer/i.test(nm)
  ) {
    return { cuisine: "Punjabi", subCategory: "Punjabi Bhaji" };
  }
  if (
    /egg chilly|egg pakoda|chicken ghee|chicken ghe roast|chicken pakoda|chicken crispy|chicken chilly|chicken lollypop|chicken lolly|chicken manchurian|chicken schezwan|chicken 65|prawns garlic|prawns butter garlic|prawns manchurian|prawns chilly|prawns koliwada/i.test(nm)
  ) {
    return { cuisine: "Punjabi", subCategory: "Non-Veg Starters" };
  }
  if (
    /chicken kadai|chicken handi|chicken bhuna|chicken do pyaza|chicken tawa|chicken kheema|chicken kharda \(boneless\)|kadai mutton|mutton handi/i.test(nm)
  ) {
    return { cuisine: "Punjabi", subCategory: "Non-Veg Main Course" };
  }
  if (
    /dal khichdi|green piece pulav|green peas pulav|lemon rice|hydrabadi biryani|hyderabadi biryani|paneer pulav|paneer biryani|mushroom biryani|paneer mushroom biryani|egg pulav|egg biryani|prawns bhat/i.test(nm)
  ) {
    return { cuisine: "Punjabi", subCategory: "Rice & Biryani" };
  }
  if (/veg stuff paratha|paneer paratha/i.test(nm)) {
    return { cuisine: "Punjabi", subCategory: "Breads" };
  }

  // Maharashtrian Menu items (exact match to MAHARASTRIAN MENU sheet)
  if (id.startsWith("THA-") || cat === "Thalis") {
    if (/surmai|pomfret|bangda|bombil|prawns|jawla|sukat/i.test(nm)) {
      return { cuisine: "Maharashtrian", subCategory: "Fish Thali" };
    }
    if (/chicken|mutton|egg|kombdi/i.test(nm)) {
      return { cuisine: "Maharashtrian", subCategory: "Non-Veg Thali" };
    }
    return { cuisine: "Maharashtrian", subCategory: "Veg Thali" };
  }
  if (cat === "Snacks & Fasting" || /sabudana|upvas/i.test(nm)) {
    return { cuisine: "Maharashtrian", subCategory: "Fasting Items" };
  }
  if (cat === "Beverages & Seasonal" || /solkadhi|kokam|buttermilk|lassi|lime|water|cold drink|gulabjamun|kheer|puranpoli|modak|shrikhand|sheera|aamras/i.test(nm)) {
    return { cuisine: "Maharashtrian", subCategory: "Beverages & Dessert" };
  }
  if (cat === "Breads" || /bhaka?ri|chapati|puri|vade plate|aloo paratha|thecha|papad/i.test(nm)) {
    return { cuisine: "Maharashtrian", subCategory: "Breads & Sides" };
  }
  if (cat === "Biryani & Rice") {
    return { cuisine: "Maharashtrian", subCategory: "Rice & Biryani" };
  }
  if (/dal fry|dal tadka|dal kolhapuri/i.test(nm)) {
    return { cuisine: "Maharashtrian", subCategory: "Dal" };
  }
  if (cat === "Veg Main") {
    return { cuisine: "Maharashtrian", subCategory: "Maharashtrian Bhaji" };
  }
  if (cat === "Starters" || cat === "Tandoori & Starters") {
    return { cuisine: "Maharashtrian", subCategory: "Non-Veg Starters" };
  }
  if (cat === "Non-Veg Main") {
    return { cuisine: "Maharashtrian", subCategory: "Non-Veg Main Course" };
  }
  return { cuisine: "Maharashtrian", subCategory: cat || "Specials" };
}

  for (const item of db.menu || []) {
    if (item.isAPS) {
      item.isAPS = false;
      menuPriceUpdated = true;
    }
    if (item.category === "Tandoori & Starters" || item.category === "Tandoori") {
      item.category = "Starters";
      menuPriceUpdated = true;
    }
    if (seafoodThaliDefaults[item.id]) {
      if (!item.price || Number(item.price) === 0) {
        item.price = seafoodThaliDefaults[item.id];
        menuPriceUpdated = true;
      }
      if (!item.inStock && Number(item.price) > 0 && !item._manualSoldOut) {
        item.inStock = true;
        menuPriceUpdated = true;
      }
    }
    const cls = classifyDishCuisineAndSubCat(item);
    if (item.cuisine !== cls.cuisine || item.subCategory !== cls.subCategory) {
      item.cuisine = cls.cuisine;
      item.subCategory = cls.subCategory;
      menuPriceUpdated = true;
    }
  }
  if (menuPriceUpdated) saveDb(db);
}

syncPaymentConfigToEnv();

const app = express();
app.disable("x-powered-by");
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

app.use(securityHeadersMiddleware);
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow same-origin / server-to-server webhooks (no Origin header) and official domains
      if (!origin) return callback(null, true);
      const allowed = [
        "https://gaavcurry.aurafam.in",
        "http://localhost:3050",
        "http://127.0.0.1:3050"
      ];
      if (allowed.includes(origin)) return callback(null, true);
      return callback(new Error("Cross-origin request blocked by Gaav Curry CORS policy"));
    }
  })
);
app.use(
  express.json({
    limit: "2mb",
    verify: (req, res, buf) => {
      req.rawBody = buf.toString("utf8");
    }
  })
);
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({ ok: false, error: "Invalid JSON payload." });
  }
  next(err);
});
const DEFAULT_ALLOWED_ADMIN_IPS = [
  "103.212.143.128",
  "2409:40c0:1020:c7fa:20e5:c293:f17e:41be",
  "114.79.178.18",
  "111.125.235.162",
  "206.84.225.83",
  "114.79.136.242",
  "49.36.114.215",
  "103.112.8.66",
  "111.125.210.143",
  "2401:4900:abab:a676:1d01:781b:3c38:86a2",
  "49.36.112.117",
  "125.23.156.194",
  "15.206.45.168",
  "2402:e280:3d28:25d:98b2:20c3:8c41:ffce",
  "45.250.47.128",
  "2409:40c0:1066:d8c8:88ad:166a:d6a9:c570",
  "2402:e280:3d28:25d:9c8:f39:13cb:6789",
  "114.79.178.38",
  "114.79.178.*",
  "103.212.143.115",
  "103.212.143.*"
];

function normalizeClientIp(rawIp) {
  let s = String(rawIp || "").trim().toLowerCase();
  if (s.startsWith("::ffff:")) s = s.slice(7);
  return s;
}

function getAllowedAdminIps() {
  if (!db.config) db.config = {};
  if (!Array.isArray(db.config.allowedAdminIps)) {
    db.config.allowedAdminIps = [...DEFAULT_ALLOWED_ADMIN_IPS];
    if (db.config.ipWhitelistEnabled === undefined) db.config.ipWhitelistEnabled = true;
    saveKvKey("config", db.config);
  }
  return db.config.allowedAdminIps.map(normalizeClientIp).filter(Boolean);
}

function ipMatchesAllowEntry(normIp, normEntry) {
  if (!normEntry) return false;
  if (normEntry.endsWith(".*")) {
    return normIp.startsWith(normEntry.slice(0, -1));
  }
  return normIp === normEntry;
}

function isAllowedAdminIp(req) {
  if (db.config?.ipWhitelistEnabled === false) return true;
  const { ip } = getClientInfo(req);
  const norm = normalizeClientIp(ip);
  if (norm === "127.0.0.1" || norm === "::1" || norm === "localhost") return true;
  const allowed = getAllowedAdminIps();
  return allowed.some((entry) => ipMatchesAllowEntry(norm, entry));
}

function parseCookies(req) {
  const raw = String(req.headers?.cookie || "");
  const out = {};
  raw.split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  });
  return out;
}

function hashDeviceToken(tok) {
  return crypto.createHash("sha256").update(String(tok || "")).digest("hex");
}

function getTrustedDevicesList() {
  if (!db.config) db.config = {};
  if (!Array.isArray(db.config.trustedDevices)) db.config.trustedDevices = [];
  return db.config.trustedDevices;
}

function getMatchedTrustedDevice(req) {
  const cookies = parseCookies(req);
  const rawTok = cookies.gc_trusted_device;
  if (!rawTok) return null;
  const h = hashDeviceToken(rawTok);
  return getTrustedDevicesList().find((d) => d && d.tokenHash === h) || null;
}

function issueTrustedDeviceCookie(req, res, labelHint = "") {
  const rawTok = crypto.randomBytes(32).toString("hex");
  const { ip, userAgent } = getClientInfo(req);
  const uaShort = /iPhone/i.test(userAgent)
    ? "iPhone"
    : /Android/i.test(userAgent)
      ? "Android"
      : /Electron/i.test(userAgent)
        ? "Windows App (.exe)"
        : /Edg/i.test(userAgent)
          ? "Windows Edge"
          : /Chrome/i.test(userAgent)
            ? "Windows Chrome"
            : "Browser Device";
  const dev = {
    id: "DEV-" + crypto.randomBytes(4).toString("hex").toUpperCase(),
    tokenHash: hashDeviceToken(rawTok),
    label: labelHint || uaShort,
    ip: normalizeClientIp(ip),
    userAgent,
    createdAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString()
  };
  const list = getTrustedDevicesList();
  list.unshift(dev);
  if (list.length > 200) list.length = 200;
  db.config.trustedDevices = list;
  saveKvKey("config", db.config);
  res.setHeader(
    "Set-Cookie",
    `gc_trusted_device=${encodeURIComponent(rawTok)}; Path=/; Max-Age=315360000; HttpOnly; SameSite=Lax`
  );
  return dev;
}

function isAllowedAdminAccess(req, res = null) {
  const mode = db.config?.trustedDeviceMode || "HYBRID"; // "STRICT" | "HYBRID" | "OFF"
  if (mode === "OFF") return true;
  const { ip } = getClientInfo(req);
  const norm = normalizeClientIp(ip);
  if (norm === "127.0.0.1" || norm === "::1" || norm === "localhost") return true;

  const matched = getMatchedTrustedDevice(req);
  if (matched) {
    matched.lastSeenAt = new Date().toISOString();
    matched.ip = norm;
    return true;
  }

  // Always allow Gaav Curry Admin Desktop (.exe / Electron) directly and auto-register its Trusted Device cookie
  const ua = String(req.headers["user-agent"] || "");
  if (/Electron\//i.test(ua)) {
    if (res) issueTrustedDeviceCookie(req, res);
    return true;
  }

  // In HYBRID mode, known Admin IPs automatically receive a Trusted Device cookie on visit/login
  if (mode === "HYBRID" && isAllowedAdminIp(req)) {
    if (res) issueTrustedDeviceCookie(req, res);
    return true;
  }
  return false;
}

app.get("/trust-device", (req, res) => {
  const code = String(req.query.code || "").trim();
  const invites = Array.isArray(db.config?.deviceInviteCodes) ? db.config.deviceInviteCodes : [];
  const now = Date.now();
  const idx = invites.findIndex((x) => x && x.code === code && (!x.expiresAt || now <= x.expiresAt));
  if (idx < 0) {
    return res.status(403).send("<h2>❌ Invalid or Expired Device Invite Link</h2><p>Ask Owner to generate a fresh invite link in Security Settings.</p>");
  }
  const label = invites[idx].label || "";
  invites.splice(idx, 1);
  db.config.deviceInviteCodes = invites.filter((x) => x && (!x.expiresAt || now <= x.expiresAt));
  issueTrustedDeviceCookie(req, res, label);
  addAuditLog({ action: "TRUSTED_DEVICE_ADDED", status: "INFO", details: `New trusted device approved (${label || "Device"})`, req });
  res.redirect(302, "/");
});

// Restrict Admin Portal ("/" & "/index.html") to Trusted Devices (or whitelisted IPs in HYBRID mode); redirect everyone else to /order
app.use((req, res, next) => {
  if ((req.method === "GET" || req.method === "HEAD") && (req.path === "/" || req.path === "/index.html")) {
    if (!isAllowedAdminAccess(req, res)) {
      return res.redirect(302, "/order");
    }
  }
  next();
});

app.use(
  express.static(path.join(__dirname, "public"), {
    dotfiles: "deny",
    setHeaders: (res, filePath) => {
      if (/\.(png|jpe?g|webp|gif|svg|ico|woff2?)$/i.test(filePath || "")) {
        res.setHeader("Cache-Control", "public, max-age=604800");
      } else {
        res.setHeader("Cache-Control", "no-cache, must-revalidate");
      }
    }
  })
);

app.use((req, res, next) => {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  if (host && !host.startsWith("localhost") && !host.startsWith("127.0.0.1")) {
    const rawProto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim().toLowerCase();
    const proto = host.includes("aurafam.in") ? "https" : (rawProto === "http" ? "http" : "https");
    global.LIVE_PUBLIC_BASE_URL = `${proto}://${host}`;
  }
  next();
});

// ================= OWNER PIN AUTHENTICATION & IP AUDIT LOGGER =================
function getClientInfo(req) {
  const forwarded = req.headers["x-forwarded-for"];
  const ip =
    req.headers["cf-connecting-ip"] ||
    (forwarded ? String(forwarded).split(",")[0].trim() : null) ||
    req.socket?.remoteAddress ||
    req.ip ||
    "Unknown IP";
  const userAgent = String(req.headers["user-agent"] || "Unknown Device").slice(0, 160);
  return { ip, userAgent };
}

function addAuditLog({ action, status = "INFO", details = "", req = null, roleOverride = null }) {
  if (!Array.isArray(db.auditLogs)) db.auditLogs = [];
  const info = req ? getClientInfo(req) : { ip: "System", userAgent: "Internal" };
  const actorRole = roleOverride || req?.authRole || null;
  const entry = {
    id: "AUD-" + Date.now() + "-" + Math.floor(100 + Math.random() * 900),
    timestamp: new Date().toISOString(),
    action: actorRole ? `[${actorRole}] ${action}` : action,
    actorRole: actorRole || "SYSTEM",
    status,
    details,
    ip: info.ip,
    userAgent: info.userAgent
  };
  db.auditLogs.unshift(entry);
  if (db.auditLogs.length > 200) db.auditLogs.length = 200;
  saveKvKey("auditLogs", db.auditLogs);
  return entry;
}

function getOwnerPin() {
  return String(process.env.OWNER_PIN || db.config.ownerPin || "4821").trim();
}

function getStaffPin() {
  return String(process.env.STAFF_PIN || db.config.staffPin || "1234").trim();
}

function isStaffLoginEnabled() {
  return db.config.staffLoginEnabled !== false;
}

function getValidSession(token) {
  if (!token || !db.authSessions || !db.authSessions[token]) return null;
  const sess = db.authSessions[token];
  if (sess.expiresAt && Date.now() > sess.expiresAt) {
    delete db.authSessions[token];
    saveDb(db);
    return null;
  }
  if (sess.role === "STAFF" && !isStaffLoginEnabled()) {
    delete db.authSessions[token];
    saveDb(db);
    return null;
  }
  return sess;
}

function requireAdmin(req, res, next) {
  if (req.authRole !== "ADMIN") {
    return res.status(403).json({
      ok: false,
      code: "ADMIN_REQUIRED",
      error: "👑 Admin Access Required: Sales analytics & security settings are restricted to the Owner."
    });
  }
  next();
}

function extractOwnerToken(req) {
  if (req.headers["x-owner-token"]) return String(req.headers["x-owner-token"]).trim();
  if (req.query && req.query.token) return String(req.query.token).trim();
  return "";
}

app.get("/api/auth/status", (req, res) => {
  if (!isAllowedAdminAccess(req, res)) {
    return res.status(403).json({ ok: false, code: "DEVICE_NOT_TRUSTED", authenticated: false });
  }
  const token = extractOwnerToken(req);
  const sess = getValidSession(token);
  res.json({
    ok: true,
    authenticated: !!sess,
    role: sess ? (sess.role || "ADMIN") : null,
    pinConfigured: true
  });
});

app.post("/api/auth/login", (req, res) => {
  if (!isAllowedAdminAccess(req, res)) {
    addAuditLog({ action: "BLOCKED_UNTRUSTED_DEVICE", status: "ALERT", details: "Admin login blocked (untrusted device)", req });
    return res.status(403).json({ ok: false, code: "DEVICE_NOT_TRUSTED", error: "Access restricted to trusted devices." });
  }
  const { pin } = req.body || {};
  const enteredPin = String(pin || "").trim();
  const ownerPin = getOwnerPin();
  const staffPin = getStaffPin();
  const info = getClientInfo(req);

  // 1. Check IP brute-force lockout (max 5 failed attempts per 15 mins)
  const bruteCheck = checkPinBruteForce(info.ip);
  if (!bruteCheck.allowed) {
    return res.status(429).json({
      ok: false,
      code: "PIN_LOCKED_OUT",
      error: `🚫 Too many wrong PIN attempts! Try again in ${bruteCheck.retryAfterMin} min(s).`
    });
  }

  // 2. Timing-safe PIN verification
  let matchedRole = null;
  if (enteredPin && timingSafeEqualStr(enteredPin, ownerPin)) {
    matchedRole = "ADMIN";
  } else if (enteredPin && isStaffLoginEnabled() && timingSafeEqualStr(enteredPin, staffPin)) {
    matchedRole = "STAFF";
  }

  if (!matchedRole) {
    const failState = recordFailedPinAttempt(info.ip);
    const attemptedDisabledStaff = enteredPin && !isStaffLoginEnabled() && timingSafeEqualStr(enteredPin, staffPin);
    addAuditLog({
      action: attemptedDisabledStaff ? "BLOCKED_DISABLED_STAFF_LOGIN" : "FAILED_PIN_LOGIN",
      status: "ALERT",
      details: attemptedDisabledStaff
        ? "Staff PIN tried while Staff Access is disabled by Admin"
        : `Wrong PIN attempt (${enteredPin.length} digits • ${failState.remainingAttempts} left before lockout)`,
      req
    });
    addOwnerNotification({
      type: "SECURITY_ALERT",
      title: attemptedDisabledStaff ? "🔒 Disabled Staff PIN Attempt" : "🚨 Failed Dashboard PIN Attempt",
      message: `${attemptedDisabledStaff ? "Disabled Staff PIN" : "Wrong PIN"} tried from IP: ${info.ip} (${failState.remainingAttempts} tries left)`
    });
    saveDb(db);
    return res.status(failState.locked ? 429 : 401).json({
      ok: false,
      error: attemptedDisabledStaff
        ? "Staff login is currently disabled by Owner."
        : failState.locked
          ? `🚫 5 wrong attempts! IP locked for ${failState.retryAfterMin} minutes.`
          : `Galat PIN! (${failState.remainingAttempts} attempts left before 15m lock)`
    });
  }

  clearFailedPinAttempts(info.ip);

  if (!db.authSessions || typeof db.authSessions !== "object") db.authSessions = {};
  const now = Date.now();
  for (const [k, v] of Object.entries(db.authSessions)) {
    if (v.expiresAt && now > v.expiresAt) delete db.authSessions[k];
  }

  // Non-expiring active tab session (expiresAt: null -> stays open until user clicks Lock or closes tab!)
  const token = crypto.randomBytes(32).toString("hex");
  db.authSessions[token] = {
    role: matchedRole,
    createdAt: new Date().toISOString(),
    expiresAt: null,
    ip: info.ip,
    userAgent: info.userAgent
  };
  saveKvKey("authSessions", db.authSessions);

  addAuditLog({
    action: matchedRole === "STAFF" ? "STAFF_LOGIN" : "OWNER_LOGIN",
    status: "SUCCESS",
    details: `Dashboard unlocked as ${matchedRole}`,
    req,
    roleOverride: matchedRole
  });

  res.setHeader("Set-Cookie", "gc_owner_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
  res.json({ ok: true, token, role: matchedRole });
});

app.post("/api/auth/logout", (req, res) => {
  const token = extractOwnerToken(req);
  if (token && db.authSessions && db.authSessions[token]) {
    const role = db.authSessions[token].role || "ADMIN";
    delete db.authSessions[token];
    saveKvKey("authSessions", db.authSessions);
    addAuditLog({ action: "DASHBOARD_LOGOUT", status: "INFO", details: `${role} locked dashboard`, req, roleOverride: role });
  }
  res.setHeader("Set-Cookie", "gc_owner_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
  res.json({ ok: true });
});

app.get("/api/health", (req, res) => {
  res.json({ ok: true, status: "online" });
});

app.get("/api/public/pulse", (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.json({
    ok: true,
    rev: global.__liveDataRev || 1,
    v: getServerBuildVersion()
  });
});

const sseClients = new Set();
global.__broadcastLivePulse = function () {
  if (sseClients.size === 0) return;
  const payload = `data: ${JSON.stringify({ rev: global.__liveDataRev || 1, v: getServerBuildVersion() })}\n\n`;
  for (const clientRes of sseClients) {
    try {
      clientRes.write(payload);
    } catch (_) {
      sseClients.delete(clientRes);
    }
  }
};

app.get("/api/public/events", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") res.flushHeaders();

  sseClients.add(res);
  try {
    res.write(`data: ${JSON.stringify({ rev: global.__liveDataRev || 1, v: getServerBuildVersion() })}\n\n`);
  } catch (_) {}

  const pingTimer = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch (_) {
      clearInterval(pingTimer);
      sseClients.delete(res);
    }
  }, 25000);

  req.on("close", () => {
    clearInterval(pingTimer);
    sseClients.delete(res);
  });
});

app.use("/api", (req, res, next) => {
  const pathUrl = req.path || "";
  const isPublicApi =
    pathUrl === "/health" ||
    pathUrl === "/auth/status" ||
    pathUrl === "/auth/login" ||
    pathUrl === "/auth/logout" ||
    pathUrl.startsWith("/invoices/") ||
    pathUrl.startsWith("/pay/") ||
    pathUrl.startsWith("/track/") ||
    pathUrl.startsWith("/public/") ||
    pathUrl.startsWith("/webhooks/") ||
    pathUrl === "/whatsapp/session-info" ||
    pathUrl === "/whatsapp/confirm-location" ||
    pathUrl === "/location/check-eligibility" ||
    pathUrl === "/scheduler/tick";

  if (isPublicApi) return next();

  const token = extractOwnerToken(req);
  const sess = getValidSession(token);
  if (!sess) {
    return res.status(401).json({ ok: false, error: "PIN authentication required." });
  }
  req.authSession = sess;
  req.authRole = sess.role || "ADMIN";
  if (req.authRole === "STAFF") {
    const origJson = res.json.bind(res);
    res.json = (payload) => {
      if (payload && typeof payload === "object" && payload.kpis) {
        payload.kpis.totalSales = null;
        payload.kpis.avgOrderValue = null;
      }
      return origJson(payload);
    };
  }
  next();
});

app.post("/api/auth/change-pin", requireAdmin, (req, res) => {
  const { currentPin, newPin } = req.body || {};
  if (String(currentPin || "").trim() !== getOwnerPin()) {
    return res.status(400).json({ ok: false, error: "Current Admin PIN galat hai." });
  }
  const cleanNew = String(newPin || "").trim();
  if (!/^\d{4,6}$/.test(cleanNew)) {
    return res.status(400).json({ ok: false, error: "Naya Admin PIN 4 se 6 digits ka number hona chahiye." });
  }
  if (cleanNew === getStaffPin()) {
    return res.status(400).json({ ok: false, error: "Admin PIN aur Staff PIN alag-alag hone chahiye." });
  }
  db.config.ownerPin = cleanNew;
  // Revoke any other ADMIN sessions except the current caller's active tab
  const currentTok = extractOwnerToken(req);
  if (db.authSessions && typeof db.authSessions === "object") {
    for (const [tok, s] of Object.entries(db.authSessions)) {
      if (tok !== currentTok && s.role === "ADMIN") {
        delete db.authSessions[tok];
      }
    }
  }
  saveKvKey("config", db.config);
  saveKvKey("authSessions", db.authSessions);
  addAuditLog({
    action: "ADMIN_PIN_CHANGED",
    status: "SUCCESS",
    details: `Admin PIN updated (${cleanNew.length} digits)`,
    req
  });
  res.json({ ok: true });
});

app.get("/api/auth/staff-settings", requireAdmin, (req, res) => {
  res.json({
    ok: true,
    staffPin: getStaffPin(),
    staffLoginEnabled: isStaffLoginEnabled()
  });
});

app.post("/api/auth/staff-pin", requireAdmin, (req, res) => {
  const { newStaffPin, staffLoginEnabled } = req.body || {};
  let revokedCount = 0;

  if (newStaffPin !== undefined && String(newStaffPin).trim() !== "") {
    const cleanStaff = String(newStaffPin).trim();
    if (!/^\d{4,6}$/.test(cleanStaff)) {
      return res.status(400).json({ ok: false, error: "Staff PIN 4 se 6 digits ka number hona chahiye." });
    }
    if (cleanStaff === getOwnerPin()) {
      return res.status(400).json({ ok: false, error: "Staff PIN aur Admin PIN same nahi ho sakte." });
    }
    db.config.staffPin = cleanStaff;
  }

  if (staffLoginEnabled !== undefined) {
    db.config.staffLoginEnabled = !!staffLoginEnabled;
  }

  // Immediately revoke active STAFF sessions when Staff PIN is changed or disabled
  if (db.authSessions && typeof db.authSessions === "object") {
    for (const [tok, sess] of Object.entries(db.authSessions)) {
      if (sess.role === "STAFF") {
        delete db.authSessions[tok];
        revokedCount++;
      }
    }
  }

  saveDb(db);
  addAuditLog({
    action: "STAFF_ACCESS_UPDATED",
    status: "SUCCESS",
    details: `Staff Access: ${isStaffLoginEnabled() ? "ENABLED" : "DISABLED"} • Revoked ${revokedCount} active staff tab(s)`,
    req
  });

  res.json({
    ok: true,
    staffPin: getStaffPin(),
    staffLoginEnabled: isStaffLoginEnabled(),
    revokedCount
  });
});

app.get("/api/security/trusted-devices", requireAdmin, (req, res) => {
  const cur = getMatchedTrustedDevice(req);
  res.json({
    ok: true,
    mode: db.config?.trustedDeviceMode || "HYBRID",
    currentDeviceId: cur ? cur.id : null,
    devices: getTrustedDevicesList().map((d) => ({
      id: d.id,
      label: d.label,
      ip: d.ip,
      userAgent: d.userAgent,
      createdAt: d.createdAt,
      lastSeenAt: d.lastSeenAt
    }))
  });
});

app.post("/api/security/trusted-devices", requireAdmin, (req, res) => {
  const { action, id, label, mode } = req.body || {};
  if (!db.config) db.config = {};
  const list = getTrustedDevicesList();
  const cur = getMatchedTrustedDevice(req);

  if (action === "SET_MODE" && ["STRICT", "HYBRID", "OFF"].includes(mode)) {
    if (mode === "STRICT" && !cur) {
      issueTrustedDeviceCookie(req, res, "Owner Device");
    }
    db.config.trustedDeviceMode = mode;
    saveKvKey("config", db.config);
    return res.json({ ok: true, mode });
  }
  if (action === "CREATE_INVITE") {
    const code = crypto.randomBytes(12).toString("hex");
    if (!Array.isArray(db.config.deviceInviteCodes)) db.config.deviceInviteCodes = [];
    db.config.deviceInviteCodes.push({
      code,
      label: String(label || "").trim().slice(0, 40),
      expiresAt: Date.now() + 10 * 60 * 1000
    });
    saveKvKey("config", db.config);
    const base = (global.LIVE_PUBLIC_BASE_URL || process.env.PUBLIC_INVOICE_BASE_URL || "https://gaavcurry.aurafam.in").replace(/\/$/, "");
    return res.json({ ok: true, inviteUrl: `${base}/trust-device?code=${code}` });
  }
  if (action === "RENAME" && id && label) {
    const d = list.find((x) => x.id === id);
    if (d) {
      d.label = String(label).trim().slice(0, 40);
      saveKvKey("config", db.config);
    }
    return res.json({ ok: true });
  }
  if (action === "REVOKE" && id) {
    if (cur && cur.id === id) {
      return res.status(400).json({ ok: false, error: "Cannot revoke your own current device." });
    }
    db.config.trustedDevices = list.filter((x) => x.id !== id);
    saveKvKey("config", db.config);
    return res.json({ ok: true });
  }
  return res.status(400).json({ ok: false, error: "Invalid action." });
});

app.get("/api/security/allowed-ips", requireAdmin, (req, res) => {
  const { ip } = getClientInfo(req);
  res.json({
    ok: true,
    enabled: db.config?.ipWhitelistEnabled !== false,
    currentIp: normalizeClientIp(ip),
    ips: getAllowedAdminIps()
  });
});

app.post("/api/security/allowed-ips", requireAdmin, (req, res) => {
  const { action, ip, enabled } = req.body || {};
  if (!db.config) db.config = {};
  const list = getAllowedAdminIps();
  if (typeof enabled === "boolean") {
    db.config.ipWhitelistEnabled = enabled;
  }
  const target = normalizeClientIp(ip);
  if (action === "ADD" && target) {
    if (!list.includes(target)) list.push(target);
    db.config.allowedAdminIps = list;
  } else if (action === "REMOVE" && target) {
    const cur = normalizeClientIp(getClientInfo(req).ip);
    if (target === cur) {
      return res.status(400).json({ ok: false, error: "Cannot remove your own current PC IP." });
    }
    db.config.allowedAdminIps = list.filter((x) => x !== target);
  }
  saveKvKey("config", db.config);
  addAuditLog({ action: "IP_WHITELIST_UPDATED", status: "INFO", details: `${action || "TOGGLE"} ${target || ""} (enabled=${db.config.ipWhitelistEnabled !== false})`, req });
  res.json({
    ok: true,
    enabled: db.config.ipWhitelistEnabled !== false,
    currentIp: normalizeClientIp(getClientInfo(req).ip),
    ips: getAllowedAdminIps()
  });
});

app.get("/api/audit-logs", requireAdmin, (req, res) => {
  const curToken = extractOwnerToken(req);
  const now = Date.now();
  const activeSessions = Object.entries(db.authSessions || {})
    .filter(([, s]) => s && (!s.expiresAt || now <= s.expiresAt))
    .map(([tok, s]) => ({
      id: tok.slice(0, 12),
      role: s.role || "ADMIN",
      ip: s.ip || "Unknown",
      userAgent: s.userAgent || "Unknown",
      createdAt: s.createdAt || null,
      isCurrent: tok === curToken
    }))
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  res.json({ ok: true, logs: db.auditLogs || [], activeSessions });
});

app.post("/api/auth/sessions/revoke", requireAdmin, (req, res) => {
  const { id } = req.body || {};
  const prefix = String(id || "").trim();
  if (!prefix) return res.status(400).json({ ok: false, error: "Session id required." });
  const curToken = extractOwnerToken(req);
  let revoked = 0;
  for (const tok of Object.keys(db.authSessions || {})) {
    if (tok !== curToken && tok.startsWith(prefix)) {
      delete db.authSessions[tok];
      revoked++;
    }
  }
  if (revoked > 0) {
    addAuditLog({ action: "SESSION_REVOKED", status: "INFO", details: `Revoked ${revoked} device session(s)`, req });
    saveDb(db);
  }
  res.json({ ok: true, revoked });
});

function getInvoiceUrl(orderId) {
  const base = global.LIVE_PUBLIC_BASE_URL || process.env.PUBLIC_INVOICE_BASE_URL || "https://gaavcurry.aurafam.in";
  const key = computeInvoiceAccessKey(orderId, db, saveDb);
  return `${base.replace(/\/$/, "")}/invoice/${encodeURIComponent(orderId)}?k=${key}`;
}

// ================= PUBLIC CUSTOMER 40KM MAP LOCATION PICKER & INVOICE ROUTES =================
app.get(["/locate", "/map"], (req, res) => {
  res.sendFile(path.join(__dirname, "public", "locate.html"));
});

function isCouponPubliclyActive(c) {
  if (!c || c.active === false) return false;
  if (c.expiresAt) {
    const expStr = String(c.expiresAt).trim();
    const expMs = /^\d{4}-\d{2}-\d{2}$/.test(expStr)
      ? new Date(`${expStr}T23:59:59+05:30`).getTime()
      : new Date(expStr).getTime();
    if (Number.isFinite(expMs) && Date.now() > expMs) return false;
  }
  const maxUses = Number(c.maxTotalUses);
  if (Number.isFinite(maxUses) && maxUses > 0) {
    const codeUpper = String(c.code || "").toUpperCase();
    const usedFromOrders = (db.orders || []).filter(
      (o) => o && !["Cancelled", "Rejected"].includes(o.status) && String(o.couponApplied || "").toUpperCase() === codeUpper
    ).length;
    if (Math.max(Number(c.usedCount || 0), usedFromOrders) >= maxUses) {
      return false;
    }
  }
  return true;
}

app.get("/api/whatsapp/session-info", (req, res) => {
  const info = getClientInfo(req);
  if (!checkRateLimit("wa_session_info", info.ip, 60, 60 * 1000).allowed) {
    return res.status(429).json({ ok: false, error: "Too many requests." });
  }

  const phone = req.query.phone || "";
  const k = String(req.query.k || "").trim();
  const cleanPhone = phone ? normalizePhone(phone) : "";
  if (cleanPhone && (!k || !verifyCustomerAccessKey(cleanPhone, k, db))) {
    return res.status(403).json({ ok: false, error: "Invalid or missing map access link." });
  }
  const session = cleanPhone ? getSession(cleanPhone) : null;
  const pricing = session && session.cart.length > 0
    ? calculateCartPricing({
        items: session.cart,
        location: session.locationInfo || session.address,
        address: session.address,
        thaliSharing: session.thaliSharing,
        couponCode: session.couponCode,
        selectedFreeDish: session.selectedFreeDish
      })
    : null;

  const activeCoupons = (db.config?.coupons || []).filter(isCouponPubliclyActive);
  // Redact street/flat details from public session-info (expose only locality & distanceKm)
  const safeLoc = session?.locationInfo
    ? {
        eligible: !!session.locationInfo.eligible,
        locality: session.locationInfo.locality || "",
        distanceKm: session.locationInfo.distanceKm || 0
      }
    : null;

  res.json({
    ok: true,
    phone: session ? session.phone : "",
    cartCount: session ? session.cart.reduce((s, c) => s + (Number(c.qty) || 1), 0) : 0,
    subtotal: pricing ? pricing.subtotal : 0,
    appliedCoupon: session ? session.couponCode : null,
    locationInfo: safeLoc,
    coupons: activeCoupons,
    botWhatsappNumber: db.config?.botWhatsappNumber || ""
  });
});

app.post("/api/whatsapp/confirm-location", async (req, res) => {
  try {
    const info = getClientInfo(req);
    if (!checkRateLimit("wa_confirm_loc", info.ip, 15, 10 * 60 * 1000).allowed) {
      return res.status(429).json({ ok: false, error: "Too many location confirmations. Please try again later." });
    }

    const { phone, k, lat, lng, flatAddress, couponCode } = req.body || {};
    if (!phone) {
      return res.status(400).json({ ok: false, error: "WhatsApp phone number is required." });
    }
    if (lat === undefined || lng === undefined || isNaN(Number(lat)) || isNaN(Number(lng))) {
      return res.status(400).json({ ok: false, error: "Valid map coordinates (lat, lng) are required." });
    }

    // Anti-spam & IDOR guard: Require valid ?k= signature AND active 24h WhatsApp chat
    const cleanPhone = normalizePhone(phone);
    if (!k || !verifyCustomerAccessKey(cleanPhone, String(k).trim(), db)) {
      return res.status(403).json({
        ok: false,
        error: "Invalid or expired map link. Please tap the map link sent on WhatsApp again."
      });
    }
    const existingThread = db.chatThreads?.[cleanPhone];
    const hasRecentChat = existingThread && Array.isArray(existingThread.messages) && existingThread.messages.some(
      (m) => m.direction === "incoming" && Date.now() - new Date(m.timestamp || 0).getTime() <= 24 * 60 * 60 * 1000
    );
    if (!hasRecentChat) {
      return res.status(403).json({
        ok: false,
        error: "Please send 'Hi' on WhatsApp first to link your order session before confirming map location."
      });
    }

    const result = await confirmWhatsAppCustomerMapLocation({
      phone: cleanPhone,
      lat: Number(lat),
      lng: Number(lng),
      flatAddress: flatAddress || "",
      couponCode: couponCode || ""
    });

    if (!result.ok) {
      return res.status(400).json(result);
    }

    res.json({
      ...result,
      botWhatsappNumber: db.config?.botWhatsappNumber || ""
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ================= PUBLIC 0%-COMMISSION VISUAL WEB ORDER MENU (/order) =================
app.get("/order", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "order.html"));
});

app.get(["/contact", "/contact-us"], (req, res) => {
  res.sendFile(path.join(__dirname, "public", "contact.html"));
});

app.get("/api/public/menu", (req, res) => {
  const info = getClientInfo(req);
  if (!checkRateLimit("pub_menu", info.ip, 120, 60 * 1000).allowed) {
    return res.status(429).json({ ok: false, error: "Too many requests." });
  }

  let savedCustomer = null;
  let customerOrders = [];
  const rawPhone = String(req.query.phone || "").trim();
  const rawCustomerKey = String(req.query.k || "").trim();
  if (rawPhone) {
    const cleanPhone = normalizePhone(rawPhone);
    const hasCustomerKey = verifyCustomerAccessKey(cleanPhone, rawCustomerKey, db, saveDb);
    if (hasCustomerKey) {
      const cust = (db.customers || []).find((c) => normalizePhone(c.phone) === cleanPhone);
      const isRealDeliveryAddr = (a) => Boolean(a && String(a).trim() && !/^(dine-?in|takeaway|counter takeaway|self-?pickup)\b/i.test(String(a).trim()));
      const pastOrd = (db.orders || []).find((o) => normalizePhone(o.customer?.phone) === cleanPhone && isRealDeliveryAddr(o.customer?.address));
      if (cust || pastOrd) {
        const fallbackAddr = isRealDeliveryAddr(cust?.address) ? cust.address : (pastOrd?.customer?.address || "");
        const filteredSaved = Array.isArray(cust?.savedAddresses)
          ? cust.savedAddresses.filter((x) => isRealDeliveryAddr(x?.address))
          : [];
        const list = filteredSaved.length > 0
          ? filteredSaved
          : (fallbackAddr ? [{
              id: "ADDR-DEFAULT",
              label: "Home",
              address: fallbackAddr,
              areaName: cust?.areaName || pastOrd?.customer?.areaName || "",
              distanceKm: cust?.distanceKm || pastOrd?.customer?.distanceKm || null,
              lat: cust?.latitude || pastOrd?.customer?.latitude || null,
              lng: cust?.longitude || pastOrd?.customer?.longitude || null
            }] : []);
        savedCustomer = {
          phone: cleanPhone,
          name: cust?.name && cust.name !== "WhatsApp Customer" ? cust.name : (pastOrd?.customer?.name || ""),
          address: fallbackAddr,
          latitude: cust?.latitude || pastOrd?.customer?.latitude || null,
          longitude: cust?.longitude || pastOrd?.customer?.longitude || null,
          savedAddresses: list
        };
      } else {
        savedCustomer = { phone: cleanPhone, name: "", address: "", savedAddresses: [] };
      }

      customerOrders = (db.orders || [])
        .filter((o) => o && normalizePhone(o.customer?.phone) === cleanPhone)
        .slice(0, 30)
        .map((o) => ({
          orderId: o.orderId,
          createdAt: o.createdAt,
          status: o.status,
          orderType: o.orderType || "LIVE",
          tableNo: o.tableNo || null,
          deliverySlot: o.deliverySlot || "",
          total: o.total,
          items: (o.items || []).map((i) => ({
            name: i.name,
            qty: i.qty || 1,
            price: i.price,
            lineTotal: i.lineTotal
          })),
          paymentStatus: o.payment?.status || "PENDING",
          paymentMethod: o.payment?.method || "UPI",
          billRequested: Boolean(o.billRequested),
          isUpcoming: !["Delivered", "Cancelled", "Rejected"].includes(o.status),
          addItemsWindow: getAddItemsWindowStatus(o),
          payKey: computeInvoiceAccessKey(o.orderId, db, saveDb),
          trackUrl: getOrderTrackUrl(o.orderId),
          invoiceUrl: getInvoiceUrl(o.orderId),
          payUrl:
            o.payment?.status === "PAID" || ["Cancelled", "Rejected"].includes(o.status)
              ? null
              : o.orderType === "DINE_IN"
                ? (o.billRequested ? getDirectUpiPayUrl(o.orderId) : null)
                : o.payment?.status === "PAY_AT_COUNTER"
                  ? null
                  : getDirectUpiPayUrl(o.orderId)
        }));
    }
  }

  const invOverview = getInventoryOverview({ period: "today" });
  const pieceMap = {};
  for (const r of invOverview.recipes || []) {
    if (/\b(soup|fried rice|noodles|pulav|khichdi|dal)\b/i.test(String(r.dishName || ""))) continue;
    const pcsList = (r.ingredients || []).filter(
      (ing) =>
        ing &&
        ing.unit === "pcs" &&
        Number(ing.quantity) > 0 &&
        !["ING-PCS-THALIBOX", "ING-PCS-CONTAINER"].includes(ing.ingredientId)
    );
    if (pcsList.length === 0) continue;
    const isThaliDish = String(r.dishId || "").startsWith("THA-") || String(r.category || "").toLowerCase() === "thalis";
    if (pcsList.length === 1 && !isThaliDish) {
      const q = Number(pcsList[0].quantity);
      pieceMap[r.dishId] = `${q} ${q === 1 ? "pc" : "pcs"}`;
    } else {
      pieceMap[r.dishId] = pcsList
        .slice(0, 2)
        .map((ing) => {
          const q = Number(ing.quantity);
          let shortName = String(ing.ingredientName || "")
            .replace(/\s*\(Pieces\)\s*/gi, "")
            .replace(/\s*Pieces\s*/gi, "")
            .replace(/\s*\([^)]*\)\s*/g, "")
            .split("/")[0]
            .trim()
            .split(/\s+/)
            .slice(-1)[0] || "";
          if (shortName.toLowerCase() === "poli") shortName = "Puran Poli";
          if (shortName.toLowerCase() === "eggs" && q === 1) shortName = "Egg";
          return `${q} ${q === 1 ? "pc" : "pcs"}${shortName ? ` ${shortName}` : ""}`;
        })
        .join(", ");
    }
  }
  const enrichedMenu = (db.menu || []).map((m) => (pieceMap[m.id] ? { ...m, piecesLabel: pieceMap[m.id] } : m));

  const activeCoupons = (db.config?.coupons || []).filter(isCouponPubliclyActive);
  res.json({
    ok: true,
    menu: enrichedMenu,
    categories: db.categories || [],
    coupons: activeCoupons,
    slots: getAvailableTimeSlots(new Date(), 30),
    operatingStatus: getOperatingStatus(db.config),
    thaliSharingVegExtra: db.config?.thaliSharingVegExtra || 100,
    thaliSharingNonVegExtra: db.config?.thaliSharingNonVegExtra || 150,
    freeDeliveryEnabled: db.config?.freeDeliveryEnabled !== false,
    freeDeliveryThreshold: db.config?.freeDeliveryThreshold ?? 499,
    freeDeliveryMaxKm: db.config?.freeDeliveryMaxKm ?? 6,
    checkoutPaymentMode: db.config?.checkoutPaymentMode || "BOTH",
    merchantUpiId: db.config?.merchantUpiId || process.env.MERCHANT_UPI_ID || "paytmqr6vnxny@ptys",
    bankDetails: db.config?.bankDetails || {
      accountName: "Parampara Foods",
      accountNumber: "59209833628782",
      ifscCode: "HDFC0000182",
      branch: "Thakur Complex"
    },
    cashfreeEnabled: isCashfreeConfigured(),
    enableDishAddons: db.config?.enableDishAddons !== false,
    savedCustomer,
    customerOrders
  });
});

function saveCustomerAddressEntry({ phone, name, label = "Home", address, areaName = "", distanceKm = null, lat = null, lng = null }) {
  const cleanPhone = normalizePhone(phone);
  const cleanAddr = String(address || "").trim();
  if (!cleanPhone || !cleanAddr) return [];
  db.customers = db.customers || [];
  let cust = db.customers.find((c) => normalizePhone(c.phone) === cleanPhone);
  if (!cust) {
    cust = {
      phone: cleanPhone,
      name: String(name || "Customer").trim() || "Customer",
      tag: "Regular",
      totalOrders: 0,
      totalSpend: 0,
      address: cleanAddr,
      areaName,
      distanceKm,
      latitude: lat,
      longitude: lng,
      savedAddresses: []
    };
    db.customers.push(cust);
  }
  if (!cleanAddr || /^(dine-?in|takeaway|counter takeaway|self-?pickup)\b/i.test(cleanAddr)) {
    return Array.isArray(db.customers?.find((c) => normalizePhone(c.phone) === cleanPhone)?.savedAddresses)
      ? db.customers.find((c) => normalizePhone(c.phone) === cleanPhone).savedAddresses
      : [];
  }
  if (name && String(name).trim() && String(name).trim() !== "WhatsApp Customer") {
    cust.name = String(name).trim();
  }
  cust.address = cleanAddr;
  if (areaName) cust.areaName = areaName;
  if (distanceKm !== null && distanceKm !== undefined) cust.distanceKm = distanceKm;
  if (lat !== null && lat !== undefined) cust.latitude = lat;
  if (lng !== null && lng !== undefined) cust.longitude = lng;

  const list = Array.isArray(cust.savedAddresses) ? [...cust.savedAddresses] : [];
  const normAddr = cleanAddr.toLowerCase().replace(/\s+/g, " ");
  const existingIdx = list.findIndex((a) => String(a.address || "").toLowerCase().replace(/\s+/g, " ") === normAddr);
  const entry = {
    id: existingIdx >= 0 ? list[existingIdx].id : `ADDR-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    label: String(label || (existingIdx >= 0 ? list[existingIdx].label : "Home")).trim() || "Home",
    address: cleanAddr,
    areaName: areaName || (existingIdx >= 0 ? list[existingIdx].areaName : ""),
    distanceKm: distanceKm ?? (existingIdx >= 0 ? list[existingIdx].distanceKm : null),
    lat: lat ?? (existingIdx >= 0 ? list[existingIdx].lat : null),
    lng: lng ?? (existingIdx >= 0 ? list[existingIdx].lng : null),
    updatedAt: new Date().toISOString()
  };
  if (existingIdx >= 0) list.splice(existingIdx, 1);
  list.unshift(entry);
  cust.savedAddresses = list.slice(0, 5);
  saveDb(db);
  return cust.savedAddresses;
}

app.get("/api/public/saved-addresses", (req, res) => {
  const info = getClientInfo(req);
  if (!checkRateLimit("pub_saved_addr_get", info.ip, 30, 60 * 1000).allowed) {
    return res.status(429).json({ ok: false, error: "Too many requests." });
  }
  const cleanPhone = normalizePhone(req.query.phone || "");
  if (!cleanPhone || cleanPhone.length < 10) {
    return res.json({ ok: true, name: "", savedAddresses: [] });
  }
  const hasCustKey = verifyCustomerAccessKey(cleanPhone, req.query.k, db, saveDb);
  const hasOwnerSession = !!getValidSession(extractOwnerToken(req));
  if (!hasCustKey && !hasOwnerSession) {
    return res.json({ ok: true, name: "", savedAddresses: [] });
  }
  const cust = (db.customers || []).find((c) => normalizePhone(c.phone) === cleanPhone);
  const isRealDeliveryAddr = (a) => Boolean(a && String(a).trim() && !/^(dine-?in|takeaway|counter takeaway|self-?pickup)\b/i.test(String(a).trim()));
  const pastOrd = (db.orders || []).find((o) => normalizePhone(o.customer?.phone) === cleanPhone && isRealDeliveryAddr(o.customer?.address));
  const fallbackAddr = isRealDeliveryAddr(cust?.address) ? cust.address : (pastOrd?.customer?.address || "");
  const filteredSaved = Array.isArray(cust?.savedAddresses)
    ? cust.savedAddresses.filter((x) => isRealDeliveryAddr(x?.address))
    : [];
  const list = filteredSaved.length > 0
    ? filteredSaved
    : (fallbackAddr ? [{
        id: "ADDR-DEFAULT",
        label: "Home",
        address: fallbackAddr,
        areaName: cust?.areaName || pastOrd?.customer?.areaName || "",
        distanceKm: cust?.distanceKm || pastOrd?.customer?.distanceKm || null,
        lat: cust?.latitude || pastOrd?.customer?.latitude || null,
        lng: cust?.longitude || pastOrd?.customer?.longitude || null
      }] : []);
  res.json({
    ok: true,
    name: cust?.name && cust.name !== "WhatsApp Customer" ? cust.name : (pastOrd?.customer?.name || ""),
    savedAddresses: list
  });
});

app.post("/api/public/saved-addresses", (req, res) => {
  const info = getClientInfo(req);
  if (!checkRateLimit("pub_saved_addr_post", info.ip, 25, 60 * 1000).allowed) {
    return res.status(429).json({ ok: false, error: "Too many requests." });
  }
  const { phone, name, label, address, areaName, distanceKm, lat, lng, k } = req.body || {};
  if (!phone || !address) {
    return res.status(400).json({ ok: false, error: "Phone and address are required." });
  }
  const cleanPhone = normalizePhone(phone);
  const hasCustKey = verifyCustomerAccessKey(cleanPhone, req.query.k || k, db, saveDb);
  const hasOwnerSession = !!getValidSession(extractOwnerToken(req));
  if (!hasCustKey && !hasOwnerSession) {
    return res.status(403).json({ ok: false, error: "Valid customer access key is required." });
  }
  const savedAddresses = saveCustomerAddressEntry({ phone, name, label, address, areaName, distanceKm, lat, lng });
  res.json({ ok: true, savedAddresses });
});

app.delete("/api/public/saved-addresses/:id", (req, res) => {
  const info = getClientInfo(req);
  if (!checkRateLimit("pub_saved_addr_del", info.ip, 20, 60 * 1000).allowed) {
    return res.status(429).json({ ok: false, error: "Too many requests." });
  }
  const cleanPhone = normalizePhone(req.query.phone || req.body?.phone || "");
  const addrId = String(req.params.id || "").trim();
  if (!cleanPhone || !addrId) {
    return res.status(400).json({ ok: false, error: "Phone and address ID are required." });
  }
  const hasCustKey = verifyCustomerAccessKey(cleanPhone, req.query.k || req.body?.k, db, saveDb);
  const hasOwnerSession = !!getValidSession(extractOwnerToken(req));
  if (!hasCustKey && !hasOwnerSession) {
    return res.status(403).json({ ok: false, error: "Valid customer access key is required." });
  }
  const cust = (db.customers || []).find((c) => normalizePhone(c.phone) === cleanPhone);
  if (cust && Array.isArray(cust.savedAddresses)) {
    cust.savedAddresses = cust.savedAddresses.filter((a) => a.id !== addrId);
    if (cust.savedAddresses.length > 0) {
      cust.address = cust.savedAddresses[0].address;
    }
    saveDb(db);
  }
  res.json({ ok: true, savedAddresses: cust?.savedAddresses || [] });
});

app.post("/api/public/cart-sync", (req, res) => {
  const { phone = "", orderMode = "DELIVERY", items = [] } = req.body || {};
  const cleanPhone = normalizePhone(String(phone || "").replace(/\D/g, ""));
  if (!cleanPhone || cleanPhone.length < 10) {
    return res.json({ ok: true, skipped: true });
  }
  const sess = getSession(cleanPhone);
  sess.orderMode = String(orderMode || "DELIVERY").toUpperCase();
  if (Array.isArray(items) && items.length > 0 && sess.orderMode === "DELIVERY") {
    sess.cart = items.map((i) => ({ id: i.id, qty: Math.max(1, Number(i.qty) || 1) }));
    sess.cartUpdatedAt = new Date().toISOString();
    sess.abandonedReminderSent = false;
  } else {
    sess.cart = [];
    sess.cartUpdatedAt = null;
  }
  saveWhatsAppSession(sess);
  res.json({ ok: true });
});

async function applyLiveDeliveryQuoteToLocation(resolvedLoc, { address = "", lat, lng, subtotal = 0 } = {}) {
  if (!resolvedLoc || resolvedLoc.eligible === false) return resolvedLoc;
  const activeProvider = String(db?.config?.deliveryApi?.provider || process.env.DELIVERY_PROVIDER || "SHIPROCKET_QUICK").toUpperCase();
  if (activeProvider !== "SHIPROCKET_QUICK" || !shiprocketService.getShiprocketCreds().configured) {
    return resolvedLoc;
  }
  const dropLat = lat !== undefined && lat !== null && !isNaN(Number(lat)) ? Number(lat) : resolvedLoc.latitude;
  const dropLng = lng !== undefined && lng !== null && !isNaN(Number(lng)) ? Number(lng) : resolvedLoc.longitude;
  if (!dropLat || !dropLng) return resolvedLoc;

  const dCfg = db?.config?.deliveryApi || {};
  const liveQ = await shiprocketService.getLiveShiprocketDeliveryQuote({
    pickup: {
      address: dCfg.pickupAddress || process.env.BORZO_PICKUP_ADDRESS,
      lat: dCfg.pickupLat || process.env.BORZO_PICKUP_LAT,
      lng: dCfg.pickupLng || process.env.BORZO_PICKUP_LNG
    },
    customer: {
      address: address || resolvedLoc.locality || "",
      latitude: dropLat,
      longitude: dropLng
    }
  });

  if (liveQ.ok && Number.isFinite(liveQ.deliveryCharge) && liveQ.deliveryCharge > 0) {
    const freeEnabled = db.config?.freeDeliveryEnabled !== false;
    const freeThresh = Number(db.config?.freeDeliveryThreshold ?? 499);
    const freeMaxKm = Number(db.config?.freeDeliveryMaxKm ?? 6);
    const distKm = Number(resolvedLoc.distanceKm || 0);
    const qualifiesFree = freeEnabled && Number(subtotal) >= freeThresh && distKm <= freeMaxKm;
    return {
      ...resolvedLoc,
      standardCharge: liveQ.deliveryCharge,
      deliveryCharge: qualifiesFree ? 0 : liveQ.deliveryCharge,
      isFreeDelivery: qualifiesFree,
      isLiveQuote: true,
      liveCourierName: liveQ.courierName,
      liveEtdHours: liveQ.etdHours
    };
  }
  return resolvedLoc;
}

app.post("/api/public/calculate-bill", async (req, res) => {
  const info = getClientInfo(req);
  if (!checkRateLimit("pub_calc_bill", info.ip, 90, 60 * 1000).allowed) {
    return res.status(429).json({ ok: false, error: "Too many requests." });
  }
  const { items = [], address = "", lat, lng, couponCode = "", thaliSharing = null, phone = "", orderType = "DELIVERY" } = req.body || {};
  const locInput =
    lat !== undefined && lat !== null && lat !== "" && lng !== undefined && lng !== null && lng !== "" && !isNaN(Number(lat)) && !isNaN(Number(lng))
      ? { latitude: Number(lat), longitude: Number(lng), address }
      : address;

  const isDineInOrTakeaway = orderType === "DINE_IN" || orderType === "TAKEAWAY";
  let locationForCalc = isDineInOrTakeaway ? { eligible: true, distanceKm: 0, deliveryCharge: 0 } : locInput;
  if (!isDineInOrTakeaway && (address || (lat !== undefined && lng !== undefined))) {
    const prelim = calculateCartPricing({ items, location: locInput, address, thaliSharing: thaliSharing || null, couponCode: couponCode || null, customerPhone: phone || null });
    const resolved = await resolveMumbaiLocationAsync(locInput, prelim.subtotal || 0, {
      maxDeliveryRadiusKm: Number(db.config?.deliveryRadiusKm) || MAX_DELIVERY_RADIUS_KM,
      freeDeliveryEnabled: db.config?.freeDeliveryEnabled !== false,
      freeDeliveryThreshold: db.config?.freeDeliveryThreshold ?? 499,
      freeDeliveryMaxKm: db.config?.freeDeliveryMaxKm ?? 6
    });
    locationForCalc = await applyLiveDeliveryQuoteToLocation(resolved, { address, lat, lng, subtotal: prelim.subtotal || 0 });
  }

  if (!Array.isArray(items) || items.length === 0 || items.some((it) => !it || !it.id || !Number.isFinite(Number(it?.qty)) || Number(it.qty) <= 0 || Number(it.qty) > 50)) {
    return res.status(400).json({
      ok: false,
      error: "Invalid item or quantity. Quantity must be between 1 and 50."
    });
  }
  const menuById = new Map((db.menu || []).map((m) => [m.id, m]));
  const hasUnknownItem = items.some((it) => !menuById.has(it.id));
  if (hasUnknownItem) {
    return res.status(400).json({
      ok: false,
      error: "One or more selected menu items are invalid or no longer available."
    });
  }
  const soldOutItem = items.map((it) => menuById.get(it.id)).find((m) => m && (!m.inStock || Number(m.price) <= 0));
  if (soldOutItem) {
    return res.status(400).json({
      ok: false,
      soldOutItemId: soldOutItem.id,
      error: `"${soldOutItem.name}" is currently sold out. Please remove it from your cart.`
    });
  }

  const pricing = calculateCartPricing({
    items,
    location: locationForCalc,
    address: orderType === "DINE_IN" ? "Dine-In" : orderType === "TAKEAWAY" ? "Takeaway" : address,
    thaliSharing: thaliSharing || null,
    couponCode: couponCode || null,
    customerPhone: phone || null
  });

  if (isDineInOrTakeaway) {
    pricing.deliveryCharge = 0;
    pricing.baseDeliveryCharge = 0;
    pricing.isFreeDelivery = true;
    if (pricing.gstEnabled && pricing.packingCharge > 0) {
      const taxable = Math.max(0, pricing.subtotal - (pricing.couponDiscount || 0));
      const rate = (pricing.gstRate || 5) / 100;
      pricing.taxableAmount = taxable;
      pricing.gstAmount = pricing.gstType === "INCLUSIVE"
        ? Math.round(taxable - taxable / (1 + rate))
        : Math.round(taxable * rate);
    }
    pricing.packingCharge = 0;
    const gstToAdd = pricing.gstEnabled && pricing.gstType === "EXCLUSIVE" ? (pricing.gstAmount || 0) : 0;
    pricing.total = Math.max(
      0,
      Math.round((pricing.subtotal + (pricing.packingCharge || 0) - (pricing.couponDiscount || 0) + gstToAdd) * 100) / 100
    );
  }
  res.json({ ok: true, pricing });
});

function checkDineInLocationAllowed(req, lat, lng) {
  const clientIpNorm = normalizeClientIp(getClientInfo(req).ip);
  const defaultWifi = ["103.212.143.*", "114.79.136.*", "114.79.178.*"];
  const configuredWifi = Array.isArray(db.config?.kitchenWifiIps) ? db.config.kitchenWifiIps : [];
  const kitchenWifiList = Array.from(new Set([...defaultWifi, ...configuredWifi]));
  const onRestaurantWifi = kitchenWifiList.some((entry) => ipMatchesAllowEntry(clientIpNorm, normalizeClientIp(entry)));
  if (onRestaurantWifi) {
    return { allowed: true, reason: "RESTAURANT_WIFI", distMeters: 0 };
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  const hasCoords =
    lat !== undefined && lng !== undefined && lat !== "" && lng !== "" &&
    Number.isFinite(nLat) && Number.isFinite(nLng);
  if (!hasCoords) {
    return {
      allowed: false,
      code: "DINEIN_GPS_REQUIRED",
      error: "Dine-In orders can only be placed inside the restaurant. Please turn ON Location (GPS), or choose Delivery or Takeaway."
    };
  }
  const kLat = Number(db.config?.deliveryApi?.pickupLat || process.env.BORZO_PICKUP_LAT || 19.1149);
  const kLng = Number(db.config?.deliveryApi?.pickupLng || process.env.BORZO_PICKUP_LNG || 72.8935);
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(nLat - kLat);
  const dLng = toRad(nLng - kLng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(kLat)) * Math.cos(toRad(nLat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const distMeters = 6371000 * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  if (distMeters > 300) {
    return {
      allowed: false,
      code: "DINEIN_OUTSIDE_GEOFENCE",
      distMeters: Math.round(distMeters),
      error: "Dine-In orders can only be placed inside the restaurant (within 300m). Please choose Delivery or Takeaway."
    };
  }
  return { allowed: true, reason: "GPS_VERIFIED", distMeters: Math.round(distMeters) };
}

  const _dineInAlertCooldowns = new Map();
app.post("/api/public/dinein-alert", (req, res) => {
  const rawType = String(req.body?.type || "CALL_WAITER").trim().toUpperCase();
  const isBill = rawType === "REQUEST_BILL";
  const tableNo = String(req.body?.tableNo || "Table 1").trim().slice(0, 32) || "Table 1";
  const orderId = String(req.body?.orderId || "").trim().slice(0, 32);
  const customerName = String(req.body?.customerName || "").trim().slice(0, 60);
  const phone = String(req.body?.phone || "").trim().slice(0, 20);

  let targetOrder = null;
  let payUrl = "";
  const reqPayKey = String(req.body?.payKey || req.query?.k || "").trim();
  if (orderId) {
    targetOrder = (db.orders || []).find((o) => o.orderId === orderId);
    const hasValidKey = targetOrder && reqPayKey && verifyInvoiceAccessKey(targetOrder.orderId, reqPayKey, db);
    if (targetOrder && hasValidKey && isBill && String(targetOrder.orderType || "").toUpperCase() === "DINE_IN") {
      if (!targetOrder.billRequested) {
        targetOrder.billRequested = true;
        targetOrder.billRequestedAt = new Date().toISOString();
        upsertSingleOrder(targetOrder);
      }
      payUrl = getDirectUpiPayUrl(targetOrder.orderId);
    }
  }

  const key = `${tableNo.toLowerCase()}::${isBill ? "BILL" : "WAITER"}`;
  const lastAt = _dineInAlertCooldowns.get(key) || 0;
  const elapsedSec = Math.floor((Date.now() - lastAt) / 1000);
  if (elapsedSec < 25) {
    return res.json({
      ok: true,
      throttled: true,
      waitSeconds: 25 - elapsedSec,
      payUrl: payUrl || undefined,
      message: isBill
        ? `Bill ready for ${tableNo}!`
        : `Waiter already notified for ${tableNo}. Coming right away!`
    });
  }
  _dineInAlertCooldowns.set(key, Date.now());

  const who = [customerName, phone].filter(Boolean).join(" • ");
  const ordTag = orderId ? ` (Order #${orderId})` : "";
  addOwnerNotification({
    type: isBill ? "DINEIN_BILL_REQUEST" : "DINEIN_WAITER_CALL",
    title: isBill ? `🧾 ${tableNo} Requested Bill` : `🙋 ${tableNo} Calling Waiter`,
    message: `${isBill ? "Customer requested the bill" : "Customer needs assistance"} at ${tableNo}${ordTag}${who ? ` — ${who}` : ""}.`,
    tableNo,
    orderId: orderId || undefined
  });
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();

  return res.json({
    ok: true,
    payUrl: payUrl || undefined,
    message: isBill
      ? `✅ Bill ready for ${tableNo}!`
      : `✅ Waiter notified for ${tableNo}!`
  });
});

app.post("/api/public/order/:orderId/dinein-counter-pay", (req, res) => {
  const { orderId } = req.params;
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });
  const keyParam = req.query.k || req.body?.k;
  if (!verifyInvoiceAccessKey(order.orderId, keyParam, db, saveDb) && !getValidSession(extractOwnerToken(req))) {
    return res.status(403).json({ ok: false, error: "Invalid order key." });
  }
  if (String(order.orderType || "").toUpperCase() !== "DINE_IN") {
    return res.status(400).json({ ok: false, error: "Counter pay selection is only for Dine-In orders." });
  }
  if (["Cancelled", "Rejected"].includes(order.status)) {
    return res.status(400).json({ ok: false, error: "Cannot update payment for a cancelled order." });
  }
  if (order.payment?.status === "PAID") {
    return res.json({ ok: true, alreadyPaid: true, trackUrl: getOrderTrackUrl(order.orderId) });
  }
  order.billRequested = true;
  order.billRequestedAt = order.billRequestedAt || new Date().toISOString();
  order.dineInPayChoice = "COUNTER";
  order.payment = {
    ...(order.payment || {}),
    method: "COUNTER",
    status: "PAY_AT_COUNTER"
  };
  upsertSingleOrder(order);
  const tbl = order.tableNo || "Dine-In";
  addOwnerNotification({
    type: "DINEIN_BILL_REQUEST",
    title: `💵 ${tbl} Paying at Counter (₹${order.total})`,
    message: `Customer at ${tbl} (Order #${order.orderId}) chose Cash/Card at Counter.`,
    tableNo: tbl,
    orderId: order.orderId
  });
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, trackUrl: getOrderTrackUrl(order.orderId) });
});

app.get("/api/public/dinein-check", (req, res) => {
  const result = checkDineInLocationAllowed(req, req.query.lat, req.query.lng);
  res.json({ ok: true, ...result });
});

app.post("/api/public/web-order", async (req, res) => {
  const info = getClientInfo(req);
  if (!checkRateLimit("pub_web_order", info.ip, 10, 10 * 60 * 1000).allowed) {
    return res.status(429).json({ ok: false, error: "Too many order attempts. Please wait a few minutes." });
  }

  const operatingStatus = getOperatingStatus(db.config);
  if (operatingStatus.code === "HOLIDAY_CLOSED") {
    return res.status(400).json({ ok: false, error: "Kitchen is currently closed today." });
  }

  const {
    name = "",
    phone = "",
    address = "",
    lat,
    lng,
    deliverySlot = "Deliver Now",
    couponCode = "",
    thaliSharing = null,
    thaliBread = null,
    kitchenNotes = "",
    orderType = "DELIVERY",
    tableNo = "",
    paymentMode = "UPI_NOW",
    editOrderId = "",
    items = []
  } = req.body || {};

  const normOrderType = String(orderType || "DELIVERY").toUpperCase();
  const isDineIn = normOrderType === "DINE_IN";
  const isTakeaway = normOrderType === "TAKEAWAY";
  const isPickupOrDineIn = isDineIn || isTakeaway;
  const cleanTableLabel = isDineIn
    ? (String(tableNo || "1").trim().match(/^\d+$/) ? `Table ${String(tableNo || "1").trim()}` : String(tableNo || "Table 1").trim())
    : "";

  const cleanPhoneDigits = String(phone || "").replace(/\D/g, "");
  const isValidIndianPhone = /^(?:91|0)?\d{10}$/.test(cleanPhoneDigits);
  if (!name.trim() || !isValidIndianPhone || (!isPickupOrDineIn && !address.trim())) {
    return res.status(400).json({
      ok: false,
      error: isPickupOrDineIn
        ? `Name and 10-digit mobile number are required for ${isDineIn ? "Dine-In" : "Takeaway"} order.`
        : "Name, 10-digit WhatsApp number, and full delivery address are required."
    });
  }

  if (isDineIn && operatingStatus.isDineInPaused) {
    return res.status(400).json({
      ok: false,
      error: operatingStatus.bannerMessage || "⏸️ Dine-In ordering is temporarily paused."
    });
  }
  if (isDineIn && operatingStatus.isOpenForDineIn === false) {
    return res.status(400).json({
      ok: false,
      error: "🍽️ Dine-In is open 11:30 AM – 4:00 PM & 7:30 PM – 12:00 AM. Kitchen is currently closed."
    });
  }
  if (isDineIn) {
    const locRes = checkDineInLocationAllowed(req, lat, lng);
    if (!locRes.allowed) {
      return res.status(locRes.code === "DINEIN_OUTSIDE_GEOFENCE" ? 403 : 400).json({
        ok: false,
        code: locRes.code,
        error: locRes.error
      });
    }
  }
  if (!isPickupOrDineIn && isLiveSlotLabel(deliverySlot) && operatingStatus.isDeliveryPaused) {
    return res.status(400).json({
      ok: false,
      error: operatingStatus.bannerMessage || "⏸️ Live Delivery orders are temporarily paused."
    });
  }
  if (!isPickupOrDineIn && isLiveSlotLabel(deliverySlot) && operatingStatus.isOpenForLive === false) {
    return res.status(400).json({
      ok: false,
      error: operatingStatus.bannerMessage || "⏰ Kitchen is currently closed for Deliver Now. Please select a scheduled slot."
    });
  }
  if (isTakeaway && operatingStatus.isOpenForDineIn === false) {
    return res.status(400).json({
      ok: false,
      error: "🛍️ Takeaway is open during kitchen hours (11:30 AM – 4:00 PM & 7:30 PM – 12:00 AM)."
    });
  }
  if (!isPickupOrDineIn && !isLiveSlotLabel(deliverySlot) && operatingStatus.isSchedulePaused) {
    return res.status(400).json({
      ok: false,
      error: "⏸️ Scheduled Pre-Orders are temporarily paused right now."
    });
  }

  const cleanPhone = normalizePhone(cleanPhoneDigits);
  if (!checkRateLimit("pub_web_order_phone", cleanPhone, 8, 10 * 60 * 1000).allowed) {
    return res.status(429).json({
      ok: false,
      error: "Too many order attempts on this mobile number. Please wait a few minutes."
    });
  }

  // Anti-fake-order lock: block new order while an order is awaiting payment verification
  const pendingVerifyOrd = (db.orders || []).find(
    (o) =>
      o &&
      o.orderId !== String(editOrderId || "").trim() &&
      normalizePhone(o.customer?.phone) === cleanPhone &&
      (o.status === "Payment Verification Pending" || o.payment?.status === "AWAITING_OWNER_VERIFY")
  );
  if (pendingVerifyOrd) {
    return res.status(400).json({
      ok: false,
      blockedByPendingVerify: true,
      existingOrderId: pendingVerifyOrd.orderId,
      payUrl: getDirectUpiPayUrl(pendingVerifyOrd.orderId),
      error: `⏳ Order #${pendingVerifyOrd.orderId} is awaiting payment verification. Please wait for confirmation or cancel it before placing another order.`
    });
  }
  let resolvedLoc;
  if (isPickupOrDineIn) {
    resolvedLoc = {
      eligible: true,
      locality: isDineIn ? `Dine-In (${cleanTableLabel})` : "Takeaway (Chandivali Kitchen)",
      distanceKm: 0,
      deliveryCharge: 0,
      latitude: null,
      longitude: null
    };
  } else {
    const cleanAddr = String(address || "").trim();
    if (cleanAddr.length < 10 || /^(dine-?in|takeaway|na|n\/a|none|test|mumbai|india)$/i.test(cleanAddr)) {
      return res.status(400).json({
        ok: false,
        error: "❌ Please enter a complete, valid delivery address (Flat/Building, Road & Area) before placing a Delivery order."
      });
    }
    const locInput =
      lat !== undefined && lat !== null && lat !== "" && lng !== undefined && lng !== null && lng !== "" && !isNaN(Number(lat)) && !isNaN(Number(lng))
        ? { latitude: Number(lat), longitude: Number(lng), address: cleanAddr }
        : cleanAddr;

    const prelimOrder = calculateCartPricing({ items, thaliSharing: thaliSharing || null, couponCode: couponCode || null, customerPhone: cleanPhone });
    resolvedLoc = await resolveMumbaiLocationAsync(locInput, prelimOrder.subtotal || 400, {
      maxDeliveryRadiusKm: Math.min(10, Number(db.config?.deliveryRadiusKm) || MAX_DELIVERY_RADIUS_KM),
      freeDeliveryEnabled: db.config?.freeDeliveryEnabled !== false,
      freeDeliveryThreshold: db.config?.freeDeliveryThreshold ?? 499,
      freeDeliveryMaxKm: db.config?.freeDeliveryMaxKm ?? 6
    });

    if (!resolvedLoc.eligible || Number(resolvedLoc.distanceKm || 0) > 10) {
      return res.status(400).json({
        ok: false,
        error: `❌ Sorry, we are not delivering outside 10 km from Chandivali Kitchen (${resolvedLoc.locality} is ${resolvedLoc.distanceKm} km away). Please switch to Takeaway!`
      });
    }
    resolvedLoc = await applyLiveDeliveryQuoteToLocation(resolvedLoc, { address: address.trim(), lat, lng, subtotal: prelimOrder.subtotal || 0 });
  }

  if (!Array.isArray(items) || items.length === 0 || items.some((it) => !it || !it.id || !Number.isFinite(Number(it?.qty)) || Number(it.qty) <= 0 || Number(it.qty) > 50)) {
    return res.status(400).json({
      ok: false,
      error: "Invalid item or quantity. Quantity must be between 1 and 50."
    });
  }
  const webMenuById = new Map((db.menu || []).map((m) => [m.id, m]));
  const hasUnknownItem = items.some((it) => !webMenuById.has(it.id));
  if (hasUnknownItem) {
    return res.status(400).json({
      ok: false,
      error: "One or more selected menu items are invalid or no longer available."
    });
  }
  const soldOutWebItem = items.map((it) => webMenuById.get(it.id)).find((m) => m && (!m.inStock || Number(m.price) <= 0));
  if (soldOutWebItem) {
    return res.status(400).json({
      ok: false,
      soldOutItemId: soldOutWebItem.id,
      error: `"${soldOutWebItem.name}" just went out of stock. Please remove it from your cart.`
    });
  }

  const pricing = calculateCartPricing({
    items,
    location: resolvedLoc,
    address: isDineIn ? `Dine-In • ${cleanTableLabel}` : isTakeaway ? "Takeaway • Chandivali Kitchen" : address.trim(),
    thaliSharing: thaliSharing || null,
    couponCode: couponCode || null,
    customerPhone: cleanPhone
  });
  if (!pricing.items || pricing.items.length === 0) {
    return res.status(400).json({ ok: false, error: "Your cart is empty or selected items are sold out." });
  }
  if (couponCode && pricing.couponError) {
    return res.status(400).json({ ok: false, error: pricing.couponError });
  }

  if (isPickupOrDineIn) {
    pricing.deliveryCharge = 0;
    pricing.baseDeliveryCharge = 0;
    pricing.isFreeDelivery = true;
    if (pricing.packingCharge > 0 && pricing.gstEnabled) {
      const taxable = Math.max(0, (pricing.subtotal || 0) - (pricing.couponDiscount || 0));
      const rate = (pricing.gstRate || 5) / 100;
      pricing.taxableAmount = taxable;
      pricing.gstAmount = pricing.gstType === "INCLUSIVE"
        ? Math.round(taxable - taxable / (1 + rate))
        : Math.round(taxable * rate);
    }
    pricing.packingCharge = 0;
    const gstToAdd = pricing.gstEnabled && pricing.gstType === "EXCLUSIVE" ? (pricing.gstAmount || 0) : 0;
    pricing.total = Math.max(
      0,
      Math.round((pricing.subtotal + (pricing.packingCharge || 0) - (pricing.couponDiscount || 0) + gstToAdd) * 100) / 100
    );
  }

  if (!Number.isFinite(Number(pricing.total)) || Number(pricing.total) <= 0) {
    return res.status(400).json({ ok: false, error: "Order total must be greater than ₹0." });
  }

  let existingPendingIdx = -1;
  if (editOrderId && String(editOrderId).trim()) {
    const cleanEditId = String(editOrderId).trim();
    const matchIdx = (db.orders || []).findIndex(
      (o) =>
        o &&
        o.orderId === cleanEditId &&
        o.status === "Payment Pending" &&
        o.payment?.status !== "PAID" &&
        o.payment?.status !== "PAY_AT_COUNTER" &&
        normalizePhone(o.customer?.phone) === cleanPhone
    );
    if (matchIdx >= 0) existingPendingIdx = matchIdx;
  }
  const nowPendingCutoff = Date.now() - 60 * 60 * 1000;
  const maxPendingScan = existingPendingIdx >= 0 ? 0 : Math.min((db.orders || []).length, 400);
  for (let i = 0; i < maxPendingScan; i++) {
    const o = db.orders[i];
    if (!o) continue;
    const cMs = new Date(o.createdAt || 0).getTime();
    if (cMs && cMs < nowPendingCutoff) break;
    if (
      o.status === "Payment Pending" &&
      o.payment?.status !== "PAID" &&
      o.payment?.status !== "PAY_AT_COUNTER" &&
      normalizePhone(o.customer?.phone) === cleanPhone
    ) {
      existingPendingIdx = i;
      break;
    }
  }
  const orderId = existingPendingIdx >= 0 ? db.orders[existingPendingIdx].orderId : getNextOrderId();
  const otp = "";
  const isPreOrder = !isPickupOrDineIn && (!operatingStatus.isOpenForLive || !isLiveSlotLabel(deliverySlot));
  const ownerPayCfg = String(db.config?.checkoutPaymentMode || "BOTH").toUpperCase();
  const reqPayMode = String(paymentMode || "").toUpperCase();
  const cfAllowed = !isPickupOrDineIn && ownerPayCfg !== "MANUAL" && isCashfreeConfigured();
  const isCounterPay = isDineIn;
  const useCashfree =
    !isPickupOrDineIn &&
    !isCounterPay &&
    cfAllowed &&
    (reqPayMode === "CASHFREE" || reqPayMode === "UPI_NOW" || ownerPayCfg === "CASHFREE" || !reqPayMode);
  const payKey = computeInvoiceAccessKey(orderId, db, saveDb);
  const payUrl = getDirectUpiPayUrl(orderId);
  const trackUrl = getOrderTrackUrl(orderId);

  const itemBreadById = new Map();
  if (Array.isArray(items)) {
    for (const rawIt of items) {
      const b = String(rawIt?.thaliBread || "").toUpperCase();
      if (rawIt?.id && (b === "CHAPATI" || b === "BHAKARI")) {
        itemBreadById.set(String(rawIt.id), b);
      }
    }
  }
  const fallbackBread = String(thaliBread || "").toUpperCase();
  const finalItems = (pricing.items || []).map((it) => {
    const chosen = itemBreadById.get(String(it.id)) || ((it.isThali && (fallbackBread === "CHAPATI" || fallbackBread === "BHAKARI")) ? fallbackBread : null);
    if (!chosen) return it;
    const tag = chosen === "BHAKARI" ? "1 Bhakri" : "2 Chapatis";
    return {
      ...it,
      thaliBread: chosen,
      name: /\((2 Chapatis|1 Bhakri)\)$/i.test(it.name) ? it.name : `${it.name} (${tag})`
    };
  });
  if (pricing.sharingExtra > 0 && pricing.sharingLabel) {
    finalItems.push({
      id: "SHARING-EXTRA",
      name: pricing.sharingLabel,
      marathi: "थाळी शेअरिंग एक्स्ट्रा",
      price: pricing.sharingExtra,
      qty: 1,
      lineTotal: pricing.sharingExtra,
      isVeg: pricing.thaliSharing === "VEG_SHARING",
      isAddon: true
    });
  }
  if (pricing.freeSolkadhiEligible) {
    finalItems.push({
      id: "OFFER-SOLKADHI",
      name: "Konkani Solkadhi (FREE Thali Welcome Offer)",
      marathi: "मोफत सोलकढी",
      price: 0,
      qty: 1,
      lineTotal: 0,
      isVeg: true,
      isFreeAddon: true
    });
  }
  if (pricing.couponFreeItem) {
    finalItems.push({
      id: "COUPON-FREE-DISH",
      name: `${pricing.couponFreeItem} (FREE Coupon: ${pricing.couponApplied})`,
      marathi: "कूपन मोफत डिश",
      price: 0,
      qty: 1,
      lineTotal: 0,
      isVeg: true,
      isFreeAddon: true
    });
  }

  const customerObj = {
    name: name.trim().slice(0, 80),
    phone: cleanPhone,
    areaId: isDineIn ? "dine_in" : isTakeaway ? "takeaway" : (resolvedLoc.locality || "mumbai").toLowerCase().replace(/[^a-z0-9]/g, ""),
    areaName: isDineIn
      ? `🍽️ Dine-In (${cleanTableLabel})`
      : isTakeaway
      ? "🛍️ Takeaway (Chandivali Kitchen)"
      : `${resolvedLoc.locality || "Mumbai"} (${resolvedLoc.distanceKm} km from Chandivali)`,
    distanceKm: isPickupOrDineIn ? 0 : resolvedLoc.distanceKm,
    deliveryFee: pricing.deliveryCharge,
    address: isDineIn
      ? `Dine-In • ${cleanTableLabel}`
      : isTakeaway
      ? "Takeaway • Chandivali Kitchen"
      : address.trim().slice(0, 260),
    landmark: isDineIn ? cleanTableLabel : isTakeaway ? "Takeaway" : (resolvedLoc.locality || "Mumbai"),
    latitude: isPickupOrDineIn ? null : (resolvedLoc.latitude || null),
    longitude: isPickupOrDineIn ? null : (resolvedLoc.longitude || null)
  };

  const thaliBreadNotes = finalItems
    .filter((it) => it.thaliBread === "CHAPATI" || it.thaliBread === "BHAKARI")
    .map((it) => `${it.thaliBread === "BHAKARI" ? "🌾" : "🫓"} ${it.name}`);
  const breadChoice = fallbackBread;
  const breadLabel = thaliBreadNotes.length > 0
    ? thaliBreadNotes.join(", ")
    : (breadChoice === "BHAKARI" ? "🌾 Thali Bread: 1 Bhakri" : breadChoice === "CHAPATI" ? "🫓 Thali Bread: 2 Chapatis" : "");
  const rawNote = String(kitchenNotes || "").trim();
  const mergedKitchenNotes = [breadLabel, rawNote].filter(Boolean).join(" • ").slice(0, 220);

  const isManualClaimPaid = !isCounterPay && !useCashfree && Boolean(req.body?.alreadyPaidClaim);
  const order = {
    orderId,
    otp,
    createdAt: new Date().toISOString(),
    source: isDineIn
      ? `Dine-In QR (${cleanTableLabel})`
      : isTakeaway
      ? "Direct Web Menu (Takeaway)"
      : "Direct Web Menu (0% Commission)",
    orderType: isDineIn ? "DINE_IN" : isTakeaway ? "TAKEAWAY" : (isPreOrder ? "PRE_ORDER" : "LIVE"),
    tableNo: isDineIn ? cleanTableLabel : null,
    billRequested: false,
    deliverySlot: isDineIn
      ? `Dine-In • ${cleanTableLabel}`
      : isTakeaway
      ? "Takeaway • Ready in 20–25 mins"
      : (deliverySlot || "Deliver Now"),
    status: isDineIn ? "Order Received" : isCounterPay ? "Preparing" : isManualClaimPaid ? "Payment Verification Pending" : "Payment Pending",
    ownerDecision: isDineIn ? "Pending" : "Accepted",
    items: finalItems,
    thaliSharing: pricing.thaliSharing,
    thaliBread: breadChoice === "BHAKARI" || breadChoice === "CHAPATI" ? breadChoice : null,
    subtotal: pricing.subtotal,
    couponApplied: pricing.couponApplied || null,
    couponDiscount: pricing.couponDiscount || 0,
    couponFreeItem: pricing.couponFreeItem || null,
    deliveryCharge: pricing.deliveryCharge,
    isFreeDelivery: pricing.isFreeDelivery,
    baseDeliveryCharge: pricing.baseDeliveryCharge,
    packingCharge: pricing.packingCharge,
    packingChargeEnabled: pricing.packingChargeEnabled,
    gstEnabled: pricing.gstEnabled,
    gstRate: pricing.gstRate,
    gstType: pricing.gstType,
    gstNumber: pricing.gstNumber,
    gstAmount: pricing.gstAmount,
    total: pricing.total,
    customer: customerObj,
    kitchenNotes: mergedKitchenNotes,
    payment: isCounterPay
      ? {
          method: "COUNTER",
          provider: isDineIn ? "Pay at Counter (Dine-In)" : "Pay at Counter (Takeaway)",
          status: "PAY_AT_COUNTER",
          razorpayPaymentId: null,
          razorpayLinkId: null,
          shortUrl: payUrl,
          upiId: db.config?.merchantUpiId || process.env.MERCHANT_UPI_ID || "paytmqr6vnxny@ptys"
        }
      : useCashfree
      ? {
          method: "UPI",
          provider: "Cashfree PG",
          status: "PENDING_CASHFREE",
          razorpayPaymentId: null,
          razorpayLinkId: null,
          shortUrl: payUrl,
          upiId: db.config?.merchantUpiId || process.env.MERCHANT_UPI_ID || "paytmqr6vnxny@ptys"
        }
      : {
          method: "UPI",
          provider: isDineIn ? "Dine-In UPI" : isTakeaway ? "Takeaway UPI" : "Delivery UPI",
          status: isManualClaimPaid ? "AWAITING_OWNER_VERIFY" : "PENDING_UPI_QR",
          submittedAt: isManualClaimPaid ? new Date().toISOString() : undefined,
          razorpayPaymentId: null,
          razorpayLinkId: null,
          shortUrl: payUrl,
          upiId: db.config?.merchantUpiId || process.env.MERCHANT_UPI_ID || "paytmqr6vnxny@ptys"
        },
    partner: isDineIn
      ? {
          provider: "DINE_IN",
          bookingStatus: "DINE_IN",
          name: `🍽️ Dine-In (${cleanTableLabel})`,
          bike: "Table Service",
          phone: "",
          trackingUrl: ""
        }
      : isTakeaway
      ? {
          provider: "TAKEAWAY",
          bookingStatus: "TAKEAWAY",
          name: "🛍️ Self Pickup / Takeaway",
          bike: "Counter Pickup",
          phone: "",
          trackingUrl: ""
        }
      : {
          provider: "BORZO",
          bookingStatus: "PENDING",
          name: "Scheduled after payment",
          bike: "2-Wheeler (Express)",
          phone: "",
          trackingUrl: ""
        },
    kotPrinted: false,
    feedback: null
  };

  if (existingPendingIdx >= 0) {
    db.orders[existingPendingIdx] = order;
  } else {
    db.orders.unshift(order);
  }
  if (isCounterPay) {
    try {
      deductInventoryForOrder(order);
    } catch (invErr) {
      console.error("Inventory deduction error (Web Counter):", invErr.message);
    }
  }
  const sess = getSession(cleanPhone);
  sess.lastOrderId = order.orderId;
  sess.customerName = customerObj.name;
  sess.address = customerObj.address;
  sess.locationInfo = resolvedLoc;
  sess.cart = [];
  sess.abandonedReminderSent = true;
  try { saveWhatsAppSession(sess); } catch (_) {}
  try {
    if (!isPickupOrDineIn) {
      saveCustomerAddressEntry({
        phone: cleanPhone,
        name: customerObj.name,
        label: req.body?.addressLabel || "Home",
        address: customerObj.address,
        areaName: customerObj.areaName,
        distanceKm: customerObj.distanceKm,
        lat: customerObj.latitude,
        lng: customerObj.longitude
      });
    }
  } catch (_) {}

  if (isCounterPay) {
    const itemSummary = finalItems.map((i) => `${i.name} x${i.qty}`).join(", ");
    addOwnerNotification({
      type: isDineIn ? "NEW_DINE_IN_ORDER" : "NEW_TAKEAWAY_ORDER",
      orderId: order.orderId,
      title: isDineIn
        ? `🍽️ Dine-In ${cleanTableLabel} #${order.orderId} • ₹${order.total} (Pay via Counter)`
        : `🛍️ Takeaway #${order.orderId} • ₹${order.total} (Pay via Counter)`,
      message: `${customerObj.name} (+${cleanPhone}) • ${customerObj.areaName} • Items: ${itemSummary}${order.kitchenNotes ? ` • Chef Note: ${order.kitchenNotes}` : ""}`
    });
  } else if (isManualClaimPaid) {
    addOwnerNotification({
      type: "PAYMENT_VERIFY_REQUEST",
      orderId: order.orderId,
      title: `🔔 Verify Payment ₹${order.total} • #${order.orderId}`,
      message: `${customerObj.name} (+${cleanPhone}) clicked "I Have Paid" at checkout. Check UPI app & click ✅ Verify Paid or ❌ Not Paid.`
    });
    const ownerWa = String(db.config?.ownerPhone || process.env.OWNER_WHATSAPP || "").replace(/\D/g, "");
    if (ownerWa) {
      try {
        await sendWhatsAppMessage(ownerWa.length === 10 ? `91${ownerWa}` : ownerWa, {
          type: "interactive",
          interactive: {
            type: "button",
            header: { type: "text", text: `🔔 Verify Payment #${order.orderId}` },
            body: {
              text: `Customer *${customerObj.name}* (${cleanPhone}) clicked *I Have Paid* for *₹${order.total}*.\nCheck your bank/UPI app & tap below:`
            },
            action: {
              buttons: [
                { type: "reply", reply: { id: `OWNER_APPROVE_PAY_${order.orderId}`, title: "✅ Verify Paid" } },
                { type: "reply", reply: { id: `OWNER_REJECT_PAY_${order.orderId}`, title: "❌ Not Paid" } }
              ]
            }
          }
        });
      } catch (_) {}
    }
  }

  // Send ONLY ONE clean "Your order is confirmed" message when confirmed immediately (Pay via Counter).
  // For online Cashfree payments, the single confirmation message is sent automatically upon Cashfree payment verification.
  if (isCounterPay) {
    const modeLabel = isDineIn ? `🍽️ Dine-In (${cleanTableLabel})` : "🛍️ Takeaway";
    await sendWhatsAppMessage(cleanPhone, {
      type: "text",
      text: {
        body:
          `✅ *Your order is confirmed! (#${order.orderId})*\n` +
          `• ${modeLabel}\n` +
          `• Total: *₹${order.total}* (Pay via Counter)\n` +
          `• Invoice: ${getInvoiceUrl(order.orderId)}`
      }
    });
  }

  let cashfreeSession = null;
  if (useCashfree) {
    try {
      const pubBase = (global.LIVE_PUBLIC_BASE_URL || process.env.PUBLIC_INVOICE_BASE_URL || "https://gaavcurry.aurafam.in").replace(/\/$/, "");
      const cfKey = computeInvoiceAccessKey(order.orderId, db, saveDb);
      const cfReturnUrl = `${pubBase}/pay/${encodeURIComponent(order.orderId)}?k=${cfKey}&cf_order={order_id}`;
      const cfNotifyUrl = `${pubBase}/api/webhooks/cashfree`;
      const cfRes = await createCashfreeOrderSession({
        orderId: order.orderId,
        amount: order.total,
        customerName: customerObj.name,
        customerPhone: customerObj.phone,
        returnUrl: cfReturnUrl,
        notifyUrl: cfNotifyUrl
      });
      if (cfRes && cfRes.ok && cfRes.paymentSessionId) {
        order.payment.cashfreeOrderId = cfRes.cfOrderId;
        cashfreeSession = {
          env: cfRes.env || "production",
          cfOrderId: cfRes.cfOrderId,
          paymentSessionId: cfRes.paymentSessionId
        };
      }
    } catch (cfErr) {
      console.error("Cashfree direct session error:", cfErr.message);
    }
  }

  upsertSingleOrder(order, { syncConfig: true });
  res.json({
    ok: true,
    orderId: order.orderId,
    orderType: order.orderType,
    tableNo: order.tableNo,
    paymentMode: isCounterPay ? "PAY_AT_COUNTER" : "UPI_NOW",
    merchantUpiId: db.config?.merchantUpiId || process.env.MERCHANT_UPI_ID || "paytmqr6vnxny@ptys",
    bankDetails: db.config?.bankDetails || {
      accountName: "Parampara Foods",
      accountNumber: "59209833628782",
      ifscCode: "HDFC0000182",
      branch: "Thakur Complex"
    },
    total: order.total,
    payKey,
    payUrl,
    trackUrl,
    cashfreeSession
  });
});

// ================= DINE-IN TABLE QR GENERATOR & OWNER PAYMENT MODE =================
function getConfiguredDineInTables() {
  const saved = Array.isArray(db.config?.dineInTables) ? db.config.dineInTables : null;
  if (saved && saved.length > 0) return saved;
  return Array.from({ length: 10 }, (_, idx) => `Table ${idx + 1}`);
}

app.get("/api/admin/dine-in-qr", requireAdmin, async (req, res) => {
  try {
    const rawTable = String(req.query.table || "1").trim() || "1";
    const tableLabel = /^\d+$/.test(rawTable) ? `Table ${rawTable}` : rawTable;
    const base = String(process.env.PUBLIC_INVOICE_BASE_URL || global.LIVE_PUBLIC_BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
    const url = `${base}/order?mode=dinein&table=${encodeURIComponent(rawTable)}`;
    const qrDataUrl = await QRCode.toDataURL(url, { width: 420, margin: 2 });
    res.json({ ok: true, table: rawTable, tableLabel, url, qrDataUrl });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/api/admin/dine-in-tables", requireAdmin, async (req, res) => {
  try {
    const base = String(process.env.PUBLIC_INVOICE_BASE_URL || global.LIVE_PUBLIC_BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
    const tableNames = getConfiguredDineInTables();
    const tables = await Promise.all(
      tableNames.map(async (tbl) => {
        const label = /^\d+$/.test(String(tbl).trim()) ? `Table ${String(tbl).trim()}` : String(tbl).trim();
        const url = `${base}/order?mode=dinein&table=${encodeURIComponent(label)}`;
        const qrDataUrl = await QRCode.toDataURL(url, { width: 420, margin: 2 });
        return { table: label, url, qrDataUrl };
      })
    );
    res.json({ ok: true, tables });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post("/api/admin/dine-in-tables", requireAdmin, async (req, res) => {
  try {
    const { count, tables } = req.body || {};
    let nextTables = [];
    if (Array.isArray(tables) && tables.length > 0) {
      nextTables = tables
        .map((t) => String(t || "").trim())
        .filter(Boolean)
        .map((t) => (/^\d+$/.test(t) ? `Table ${t}` : t))
        .slice(0, 60);
    } else if (Number(count) > 0) {
      const n = Math.min(60, Math.max(1, Math.round(Number(count))));
      nextTables = Array.from({ length: n }, (_, i) => `Table ${i + 1}`);
    }
    if (nextTables.length === 0) {
      return res.status(400).json({ ok: false, error: "Provide table count (1-60) or list of table names." });
    }
    db.config.dineInTables = [...new Set(nextTables)];
    saveDb(db);
    const base = String(process.env.PUBLIC_INVOICE_BASE_URL || global.LIVE_PUBLIC_BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
    const rendered = await Promise.all(
      db.config.dineInTables.map(async (label) => {
        const url = `${base}/order?mode=dinein&table=${encodeURIComponent(label)}`;
        const qrDataUrl = await QRCode.toDataURL(url, { width: 420, margin: 2 });
        return { table: label, url, qrDataUrl };
      })
    );
    res.json({ ok: true, tables: rendered });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post("/api/admin/payment-mode", requireAdmin, (req, res) => {
  const raw = String(req.body?.checkoutPaymentMode || "").trim().toUpperCase();
  if (!["BOTH", "CASHFREE", "MANUAL"].includes(raw)) {
    return res.status(400).json({ ok: false, error: "Invalid payment mode. Use BOTH, CASHFREE, or MANUAL." });
  }
  db.config.checkoutPaymentMode = raw;
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, checkoutPaymentMode: raw });
});

// ================= PUBLIC DIGITAL TAX INVOICE ROUTE (HMAC KEY OR OWNER TOKEN REQUIRED) =================
app.get("/invoice/:orderId", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "invoice.html"));
});

app.get("/api/invoices/:orderId", async (req, res) => {
  const { orderId } = req.params;
  const order = db.orders.find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Invoice not found." });

  const hasValidKey = verifyInvoiceAccessKey(order.orderId, req.query.k, db, saveDb);
  const hasOwnerSession = !!getValidSession(extractOwnerToken(req));
  if (!hasValidKey && !hasOwnerSession) {
    return res.status(403).json({
      ok: false,
      code: "INVOICE_KEY_REQUIRED",
      error: "Valid invoice access link is required to view customer order details."
    });
  }

  const invoiceUrl = getInvoiceUrl(order.orderId);
  let qrSvg = "";
  try {
    qrSvg = await QRCode.toString(invoiceUrl, { type: "svg", margin: 1, width: 96 });
  } catch (_) {}

  res.json({
    ok: true,
    invoice: {
      ...order,
      invoiceUrl,
      qrSvg,
      restaurant: {
        name: db.config.name || "Gaav Curry • Chav Maharashtrachi",
        tagline: db.config.tagline || "Gavran chav, ghar sarkha!",
        address: db.config.kitchenAddress || "Shop No 2, Chandivali Farm Rd, opp. Boomrang, Chandivali, Powai, Mumbai, Maharashtra 400072",
        fssai: "11522013000289",
        gstin: db.config.gstNumber || "27ABBFP6763D1Z6",
        phone: db.config.ownerPhone || "+91 7834001234"
      }
    }
  });
});

// ================= PUBLIC DYNAMIC DIRECT UPI QR PAYMENT ROUTES (HMAC KEY OR OWNER TOKEN REQUIRED) =================
app.get("/pay/:orderId", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "pay.html"));
});

app.post("/api/public/order/:orderId/claim-paid", async (req, res) => {
  const { orderId } = req.params;
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });

  const keyParam = req.query.k || req.body?.k;
  const hasValidKey = verifyInvoiceAccessKey(order.orderId, keyParam, db, saveDb);
  const hasOwnerSession = !!getValidSession(extractOwnerToken(req));
  if (!hasValidKey && !hasOwnerSession) {
    return res.status(403).json({
      ok: false,
      code: "PAY_KEY_REQUIRED",
      error: "Valid payment link is required."
    });
  }

  if (["Cancelled", "Rejected"].includes(order.status) || order.payment?.status === "EXPIRED") {
    return res.status(400).json({
      ok: false,
      error: "This order was cancelled or rejected. Please place a fresh order."
    });
  }
  if (order.payment?.status === "PAY_AT_COUNTER" && String(order.orderType || "").toUpperCase() !== "DINE_IN") {
    return res.status(400).json({
      ok: false,
      error: "Counter pay orders are verified directly at the counter."
    });
  }
  const isAddonClaim = req.query.addon === "1" || req.body?.addon === true;
  if (isAddonClaim && order.pendingAddon) {
    if (order.pendingAddon.status === "PAID") {
      return res.json({
        ok: true,
        alreadyPaid: true,
        status: order.status,
        paymentStatus: "PAID",
        trackUrl: getOrderTrackUrl(order.orderId)
      });
    }
    order.pendingAddon.status = "AWAITING_OWNER_VERIFY";
    order.pendingAddon.submittedAt = new Date().toISOString();
    order.pendingAddon.rejectedAt = null;
    upsertSingleOrder(order);
    if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
    addOwnerNotification({
      type: "PAYMENT_VERIFY_REQUEST",
      orderId: order.orderId,
      title: `🔔 Verify Add-On Payment ₹${order.pendingAddon.total} • #${order.orderId}`,
      message: `${order.customer?.name || "Customer"} clicked "I Have Paid" for forgotten items (+₹${order.pendingAddon.total}).`
    });
    const ownerWa = String(db.config?.ownerPhone || process.env.OWNER_WHATSAPP || "").replace(/\D/g, "");
    if (ownerWa) {
      try {
        await sendWhatsAppMessage(ownerWa.length === 10 ? `91${ownerWa}` : ownerWa, {
          type: "interactive",
          interactive: {
            type: "button",
            header: { type: "text", text: `🔔 Verify Add-On #${order.orderId}` },
            body: {
              text: `Customer *${order.customer?.name || "Guest"}* clicked *I Have Paid* for *+₹${order.pendingAddon.total}* (extra items on #${order.orderId}).`
            },
            action: {
              buttons: [
                { type: "reply", reply: { id: `OWNER_APPROVE_PAY_${order.orderId}`, title: "✅ Verify Paid" } },
                { type: "reply", reply: { id: `OWNER_REJECT_PAY_${order.orderId}`, title: "❌ Not Paid" } }
              ]
            }
          }
        });
      } catch (_) {}
    }
    return res.json({
      ok: true,
      status: order.status,
      paymentStatus: "AWAITING_OWNER_VERIFY",
      trackUrl: getOrderTrackUrl(order.orderId)
    });
  }

  if (order.payment?.status === "PAID") {
    return res.json({
      ok: true,
      alreadyPaid: true,
      status: order.status,
      paymentStatus: "PAID",
      trackUrl: getOrderTrackUrl(order.orderId)
    });
  }

  const isDineInClaim = String(order.orderType || "").toUpperCase() === "DINE_IN";
  if (isDineInClaim) {
    order.billRequested = true;
    order.billRequestedAt = order.billRequestedAt || new Date().toISOString();
    order.dineInPayChoice = "UPI";
  } else {
    order.status = "Payment Verification Pending";
  }
  order.payment = {
    ...(order.payment || {}),
    method: "UPI",
    status: "AWAITING_OWNER_VERIFY",
    submittedAt: new Date().toISOString(),
    rejectedAt: null
  };
  upsertSingleOrder(order);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();

  addOwnerNotification({
    type: "PAYMENT_VERIFY_REQUEST",
    orderId: order.orderId,
    title: `🔔 Verify Payment ₹${order.total} • #${order.orderId}`,
    message: `${order.customer?.name || "Customer"} clicked "I Have Paid". Check bank/UPI app & click ✅ Verify Paid or ❌ Not Paid.`
  });

  const ownerWa = String(db.config?.ownerPhone || process.env.OWNER_WHATSAPP || "").replace(/\D/g, "");
  if (ownerWa) {
    try {
      await sendWhatsAppMessage(ownerWa.length === 10 ? `91${ownerWa}` : ownerWa, {
        type: "interactive",
        interactive: {
          type: "button",
          header: { type: "text", text: `🔔 Verify Payment #${order.orderId}` },
          body: {
            text: `Customer *${order.customer?.name || "Guest"}* (${order.customer?.phone || ""}) clicked *I Have Paid* for *₹${order.total}*.\nCheck your bank/UPI app & tap below:`
          },
          action: {
            buttons: [
              { type: "reply", reply: { id: `OWNER_APPROVE_PAY_${order.orderId}`, title: "✅ Verify Paid" } },
              { type: "reply", reply: { id: `OWNER_REJECT_PAY_${order.orderId}`, title: "❌ Not Paid" } }
            ]
          }
        }
      });
    } catch (_) {}
  }

  return res.json({
    ok: true,
    status: order.status,
    paymentStatus: "AWAITING_OWNER_VERIFY",
    trackUrl: getOrderTrackUrl(order.orderId)
  });
});

app.post("/api/public/order/:orderId/cancel", (req, res) => {
  const { orderId } = req.params;
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });

  const accessKey = req.query.k || req.body?.k;
  if (!verifyInvoiceAccessKey(order.orderId, accessKey, db, saveDb)) {
    return res.status(403).json({ ok: false, error: "Invalid payment link key." });
  }
  if (
    String(order.orderType || "").toUpperCase() === "DINE_IN" ||
    order.payment?.status === "PAID" ||
    (order.payment?.status === "PAY_AT_COUNTER" && order.status !== "Order Received") ||
    ["Delivered", "Completed", "Out for Delivery", "Partner Picked Up"].includes(order.status)
  ) {
    return res.status(400).json({ ok: false, error: "Paid, preparing, or dispatched orders cannot be cancelled here." });
  }

  order.status = "Cancelled";
  order.cancelledBy = "Customer (I don't wish to continue)";
  order.cancelledAt = new Date().toISOString();
  if (!order.payment) order.payment = {};
  order.payment.status = "EXPIRED";
  try {
    restoreInventoryForOrder(order, "Customer Cancelled");
  } catch (_) {}
  upsertSingleOrder(order);

  addOwnerNotification({
    type: "ORDER_CANCELLED",
    orderId: order.orderId,
    title: `❌ Order Cancelled by Customer • #${order.orderId}`,
    message: `${order.customer?.name || "Customer"} chose "I don't wish to continue" on the payment page.`
  });

  return res.json({
    ok: true,
    status: order.status,
    paymentStatus: "EXPIRED"
  });
});

function getAddItemsWindowStatus(order) {
  if (!order) return { canAddItems: false, remainingSeconds: 0, expiresAtIso: null, unlimited: false };
  const isDineIn = String(order.orderType || "").toUpperCase() === "DINE_IN";
  const paySt = String(order.payment?.status || "").toUpperCase();
  const isPaidOrCounter = paySt === "PAID" || paySt === "PAY_AT_COUNTER";
  if (isDineIn) {
    const isActiveDineIn = !["Delivered", "Cancelled", "Rejected"].includes(order.status) && paySt !== "PAID";
    if (!isActiveDineIn) {
      return { canAddItems: false, remainingSeconds: 0, expiresAtIso: null, unlimited: false };
    }
    return { canAddItems: true, remainingSeconds: 3600, expiresAtIso: null, unlimited: true };
  }
  const isPrepStage = ["Order Received", "Preparing", "Scheduled"].includes(order.status);
  if (!isPaidOrCounter || !isPrepStage) {
    return { canAddItems: false, remainingSeconds: 0, expiresAtIso: null, unlimited: false };
  }
  const refTimeMs = new Date(order.payment?.paidAt || order.createdAt || 0).getTime();
  if (!refTimeMs || isNaN(refTimeMs)) return { canAddItems: false, remainingSeconds: 0, expiresAtIso: null, unlimited: false };
  const expiresMs = refTimeMs + 5 * 60 * 1000;
  const remainingMs = Math.max(0, expiresMs - Date.now());
  return {
    canAddItems: remainingMs > 0,
    remainingSeconds: Math.ceil(remainingMs / 1000),
    expiresAtIso: new Date(expiresMs).toISOString(),
    unlimited: false
  };
}

app.post("/api/public/order/:orderId/add-items", async (req, res) => {
  const { orderId } = req.params;
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });

  const accessKey = req.query.k || req.body?.k;
  if (!verifyInvoiceAccessKey(order.orderId, accessKey, db, saveDb)) {
    return res.status(403).json({ ok: false, error: "Invalid order key." });
  }

  const win = getAddItemsWindowStatus(order);
  if (!win.canAddItems) {
    return res.status(400).json({ ok: false, error: "⏱️ 5-minute add-items window has expired or order is already out for dispatch." });
  }
  if (order.pendingAddon?.status === "AWAITING_OWNER_VERIFY") {
    return res.status(409).json({
      ok: false,
      error: "⏳ Your previous added items payment is awaiting verification.",
      payUrl: `${getDirectUpiPayUrl(order.orderId)}&addon=1`
    });
  }

  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (items.length === 0 || items.some((it) => !Number.isFinite(Number(it?.qty)) || Number(it.qty) <= 0 || Number(it.qty) > 50)) {
    return res.status(400).json({ ok: false, error: "Invalid item quantity (must be 1–50)." });
  }
  const menuById = new Map((db.menu || []).map((m) => [String(m.id), m]));
  for (const it of items) {
    const m = menuById.get(String(it?.id || ""));
    if (!m) {
      return res.status(400).json({ ok: false, error: "One or more selected items are invalid." });
    }
    if (!m.inStock) {
      return res.status(400).json({ ok: false, error: `${m.name} is currently out of stock.` });
    }
  }

  const deltaPricing = calculateCartPricing({
    items,
    location: { eligible: true, distanceKm: 0, deliveryCharge: 0 },
    address: order.customer?.address || "Takeaway",
    thaliSharing: null,
    couponCode: null,
    customerPhone: order.customer?.phone || ""
  });
  if (!deltaPricing.items || deltaPricing.items.length === 0) {
    return res.status(400).json({ ok: false, error: "Selected items are unavailable." });
  }

  let deltaGst = 0;
  if (deltaPricing.gstEnabled && deltaPricing.gstType === "EXCLUSIVE") {
    deltaGst = Math.round((deltaPricing.subtotal || 0) * ((deltaPricing.gstRate || 5) / 100));
  }
  const deltaTotal = Math.round(((deltaPricing.subtotal || 0) + deltaGst) * 100) / 100;

  const isCounter = order.payment?.status === "PAY_AT_COUNTER";
  if (isCounter) {
    for (const ni of deltaPricing.items) {
      const niId = ni.id || ni.dishId;
      const existing = (order.items || []).find((x) => (x.id || x.dishId) === niId && x.name === ni.name);
      if (existing) {
        existing.qty += ni.qty;
        existing.lineTotal = (existing.lineTotal || 0) + ni.lineTotal;
      } else {
        order.items.push(ni);
      }
    }
    order.subtotal = (order.subtotal || 0) + (deltaPricing.subtotal || 0);
    order.gstAmount = (order.gstAmount || 0) + deltaGst;
    order.total = Math.round(((order.total || 0) + deltaTotal) * 100) / 100;
    if (String(order.orderType || "").toUpperCase() === "DINE_IN") {
      order.dineInPayChoice = null;
    }
    try { deductInventoryForOrder({ ...order, items: deltaPricing.items }, { allowAdditional: true }); } catch (_) {}
    upsertSingleOrder(order);
    if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
    addOwnerNotification({
      type: "ORDER_ITEMS_ADDED",
      orderId: order.orderId,
      title: `➕ Extra Items Added (+₹${deltaTotal}) • #${order.orderId}`,
      message: deltaPricing.items.map((i) => `${i.qty}× ${i.name}`).join(", ")
    });
    return res.json({
      ok: true,
      immediate: true,
      addonTotal: deltaTotal,
      trackUrl: getOrderTrackUrl(order.orderId)
    });
  }

  order.pendingAddon = {
    addonId: `ADD-${Date.now()}`,
    items: deltaPricing.items,
    subtotal: deltaPricing.subtotal || 0,
    gstAmount: deltaGst,
    total: deltaTotal,
    status: "PENDING_UPI_QR",
    createdAt: new Date().toISOString(),
    rejectedAt: null
  };
  upsertSingleOrder(order);
  const payKey = computeInvoiceAccessKey(order.orderId, db, saveDb);
  return res.json({
    ok: true,
    immediate: false,
    addonTotal: deltaTotal,
    payUrl: `/pay/${encodeURIComponent(order.orderId)}?addon=1&k=${encodeURIComponent(payKey)}`
  });
});

app.get("/api/pay/:orderId", async (req, res) => {
  const { orderId } = req.params;
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });

  const hasValidKey = verifyInvoiceAccessKey(order.orderId, req.query.k, db, saveDb);
  const hasOwnerSession = !!getValidSession(extractOwnerToken(req));
  if (!hasValidKey && !hasOwnerSession) {
    return res.status(403).json({
      ok: false,
      code: "PAY_KEY_REQUIRED",
      error: "Valid payment link is required to view this order."
    });
  }

  const isAddonView = req.query.addon === "1" && order.pendingAddon;
  const targetTotal = isAddonView ? order.pendingAddon.total : order.total;
  const targetStatus = isAddonView ? (order.pendingAddon.status || "PENDING_UPI_QR") : (order.payment?.status || "PENDING_UPI_QR");
  const upiId = String(db.config?.merchantUpiId || process.env.MERCHANT_UPI_ID || "paytmqr6vnxny@ptys").trim();
  const payeeName = String(db.config?.merchantPayeeName || "Gaav Curry Chandivali").trim();
  const amountFixed = Number(targetTotal || 0).toFixed(2);
  const upiUri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(payeeName)}&am=${amountFixed}&cu=INR&tn=${encodeURIComponent("GaavCurry " + order.orderId + (isAddonView ? " Addon" : ""))}`;

  let qrSvg = "";
  try {
    qrSvg = await QRCode.toString(upiUri, { type: "svg", margin: 1, width: 196 });
  } catch (_) {}

  const itemsSummary = isAddonView
    ? (order.pendingAddon.items || []).map((i) => `${i.qty}x ${i.name}`).join(", ")
    : (order.items || []).map((i) => `${i.qty}x ${i.name}`).join(", ");
  const cfCreds = getCashfreeCredentials();

  const isDineInOrder = String(order.orderType || "").toUpperCase() === "DINE_IN";
  res.json({
    ok: true,
    orderId: order.orderId,
    orderType: order.orderType || "LIVE",
    tableNo: order.tableNo || null,
    billRequested: Boolean(order.billRequested),
    dineInPayChoice: order.dineInPayChoice || null,
    isAddon: Boolean(isAddonView),
    subtotal: order.subtotal || 0,
    gstAmount: order.gstAmount || 0,
    total: targetTotal,
    items: (isAddonView ? order.pendingAddon.items : order.items || []).map((i) => ({
      name: i.name,
      qty: i.qty,
      price: i.price,
      lineTotal: i.lineTotal
    })),
    upiId,
    payeeName,
    upiUri,
    qrSvg,
    itemsSummary,
    deliverySlot: order.deliverySlot,
    orderStatus: order.status,
    paymentStatus: targetStatus,
    createdAt: isAddonView ? order.pendingAddon.createdAt : order.createdAt,
    rejectedAt: order.payment?.rejectedAt || null,
    proofUrl: order.payment?.proofUrl || "",
    trackUrl: getOrderTrackUrl(order.orderId),
    cashfree: {
      enabled: !isDineInOrder && String(order.orderType || "").toUpperCase() !== "TAKEAWAY" && cfCreds.enabled && String(order.payment?.provider || "").toLowerCase().includes("cashfree"),
      env: cfCreds.env
    },
    botWhatsappNumber: db.config?.botWhatsappNumber || ""
  });
});

app.post("/api/pay/:orderId/confirm-paid", (req, res) => {
  return res.status(410).json({
    ok: false,
    error: "Manual payment confirmation is disabled. All online payments are verified automatically via Cashfree."
  });
});

app.post("/api/pay/:orderId/upload-proof", (req, res) => {
  return res.status(410).json({
    ok: false,
    error: "Manual payment screenshot upload is disabled. All online payments are verified automatically via Cashfree."
  });
});

app.post("/api/pay/:orderId/cashfree-session", async (req, res) => {
  const info = getClientInfo(req);
  if (!checkRateLimit("pay_cf_session", info.ip, 12, 10 * 60 * 1000).allowed) {
    return res.status(429).json({ ok: false, error: "Too many requests." });
  }

  const { orderId } = req.params;
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });

  const hasValidKey = verifyInvoiceAccessKey(order.orderId, req.query.k, db, saveDb);
  const hasOwnerSession = !!getValidSession(extractOwnerToken(req));
  if (!hasValidKey && !hasOwnerSession) {
    return res.status(403).json({ ok: false, error: "Valid payment link is required." });
  }

  if (order.payment?.status === "PAID") {
    return res.json({ ok: true, alreadyPaid: true, trackUrl: getOrderTrackUrl(order.orderId) });
  }

  const pubBase = (global.LIVE_PUBLIC_BASE_URL || process.env.PUBLIC_INVOICE_BASE_URL || "https://gaavcurry.aurafam.in").replace(/\/$/, "");
  const key = computeInvoiceAccessKey(order.orderId, db, saveDb);
  const returnUrl = `${pubBase}/pay/${encodeURIComponent(order.orderId)}?k=${key}&cf_order={order_id}`;
  const notifyUrl = `${pubBase}/api/webhooks/cashfree`;

  const cfRes = await createCashfreeOrderSession({
    orderId: order.orderId,
    amount: order.total,
    customerName: order.customer?.name,
    customerPhone: order.customer?.phone,
    returnUrl,
    notifyUrl
  });
  if (!cfRes.ok) {
    return res.status(400).json(cfRes);
  }

  if (!order.payment) order.payment = { method: "UPI" };
  order.payment.cashfreeOrderId = cfRes.cfOrderId;
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();

  res.json({
    ok: true,
    env: cfRes.env,
    cfOrderId: cfRes.cfOrderId,
    paymentSessionId: cfRes.paymentSessionId
  });
});

app.post("/api/pay/:orderId/verify-cashfree", async (req, res) => {
  const { orderId } = req.params;
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });

  const hasValidKey = verifyInvoiceAccessKey(order.orderId, req.query.k, db, saveDb);
  const hasOwnerSession = !!getValidSession(extractOwnerToken(req));
  if (!hasValidKey && !hasOwnerSession) {
    return res.status(403).json({ ok: false, error: "Valid payment link is required." });
  }

  if (["Cancelled", "Rejected"].includes(order.status) || order.payment?.status === "EXPIRED") {
    return res.status(400).json({ ok: false, error: "Cannot verify payment for a cancelled or expired order." });
  }
  if (order.payment?.status === "PAID") {
    return res.json({ ok: true, paid: true, trackUrl: getOrderTrackUrl(order.orderId) });
  }

  const cfOrderId = String(req.body?.cfOrderId || order.payment?.cashfreeOrderId || "").trim();
  const check = await verifyCashfreeOrderPaid(cfOrderId);
  const matchesOrder =
    (check.gaavCurryOrderId && check.gaavCurryOrderId === order.orderId) ||
    (order.payment?.cashfreeOrderId && cfOrderId === order.payment.cashfreeOrderId);
  const amountOk = Number(check.amount || 0) >= Number(order.total || 0);
  if (check.ok && check.paid && matchesOrder && amountOk) {
    order.payment.utr = `CF_${cfOrderId}`;
    order.payment.provider = "Cashfree PG (Auto-Verified)";
    await approveOrderUpiPayment(order.orderId, "Cashfree Instant Gateway");
    return res.json({ ok: true, paid: true, trackUrl: getOrderTrackUrl(order.orderId) });
  }

  res.json({ ok: true, paid: false, orderStatus: check.orderStatus || "PENDING" });
});

// ================= PUBLIC BRANDED LIVE ORDER TRACKER (/track/:orderId) =================
app.get("/track/:orderId", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "track.html"));
});

app.get("/api/track/:orderId", (req, res) => {
  const { orderId } = req.params;
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });

  const hasValidKey = verifyInvoiceAccessKey(order.orderId, req.query.k, db, saveDb);
  const hasOwnerSession = !!getValidSession(extractOwnerToken(req));
  if (!hasValidKey && !hasOwnerSession) {
    return res.status(403).json({ ok: false, code: "TRACK_KEY_REQUIRED", error: "Valid tracking link is required." });
  }

  const hasLivePartner =
    order.partner &&
    order.partner.ok !== false &&
    !["PENDING", "PENDING_PAYMENT", "PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED", "SCHEDULED"].includes(order.partner.bookingStatus);

  res.json({
    ok: true,
    order: {
      orderId: order.orderId,
      createdAt: order.createdAt,
      status: order.status,
      orderType: order.orderType || "LIVE",
      tableNo: order.tableNo || null,
      billRequested: Boolean(order.billRequested),
      deliverySlot: order.deliverySlot || "Now",
      otp: order.partner?.borzoOtp || "",
      total: order.total,
      subtotal: order.subtotal,
      deliveryCharge: order.deliveryCharge,
      couponApplied: order.couponApplied || null,
      couponDiscount: order.couponDiscount || 0,
      kitchenNotes: order.kitchenNotes || "",
      paymentStatus: order.payment?.status || "PENDING_UPI_QR",
      paymentMethod: order.payment?.method || "UPI",
      addItemsWindow: getAddItemsWindowStatus(order),
      payKey: computeInvoiceAccessKey(order.orderId, db, saveDb),
      payUrl: getDirectUpiPayUrl(order.orderId),
      invoiceUrl: getInvoiceUrl(order.orderId),
      customerName: order.customer?.name || "Customer",
      areaName: order.customer?.areaName || "Mumbai",
      address: order.customer?.address || "",
      items: (order.items || []).map((i) => ({ name: i.name, qty: i.qty, price: i.price, lineTotal: i.lineTotal })),
      partner: hasLivePartner
        ? {
            assigned: true,
            name: order.partner.name || "Borzo Express Rider",
            phone: order.partner.phone || "",
            bike: order.partner.bike || "2-Wheeler",
            trackingUrl: order.status !== "Delivered" ? order.partner.trackingUrl || "" : ""
          }
        : {
            assigned: false,
            scheduledAt: order.borzoScheduledAt || null
          },
      feedback: order.feedback || null
    },
    botWhatsappNumber: db.config?.botWhatsappNumber || ""
  });
});

app.post("/api/track/:orderId/feedback", (req, res) => {
  const { orderId } = req.params;
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });

  const hasValidKey = verifyInvoiceAccessKey(order.orderId, req.query.k, db, saveDb);
  const hasOwnerSession = !!getValidSession(extractOwnerToken(req));
  if (!hasValidKey && !hasOwnerSession) {
    return res.status(403).json({ ok: false, error: "Valid tracking link is required." });
  }

  const rating = Math.min(5, Math.max(1, Number(req.body?.rating) || 5));
  const comment = String(req.body?.comment || "").trim().slice(0, 240);
  order.feedback = {
    rating,
    comment: comment || "Rated via Live Order Tracker",
    submittedAt: new Date().toISOString()
  };

  addOwnerNotification({
    type: "CUSTOMER_FEEDBACK",
    orderId: order.orderId,
    title: `⭐ New ${rating}/5 Rating on #${order.orderId}`,
    message: `${order.customer?.name || "Customer"}: "${order.feedback.comment}"`
  });
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, feedback: order.feedback });
});

let _kpiCacheData = null;
let _kpiCacheTs = 0;

function computeKpis() {
  const now = Date.now();
  if (_kpiCacheData && now - _kpiCacheTs < 2000) {
    return _kpiCacheData;
  }

  let validCount = 0;
  let cancelledCount = 0;
  let totalSales = 0;
  let preOrdersCount = 0;
  let ratingSum = 0;
  let ratingCount = 0;

  const orders = db.orders || [];
  for (let i = 0; i < orders.length; i++) {
    const o = orders[i];
    if (!o) continue;
    const st = o.status;
    if (st === "Rejected" || st === "Cancelled") {
      cancelledCount++;
    } else if (st !== "Payment Pending" && st !== "Payment Verification Pending") {
      validCount++;
      totalSales += Number(o.total) || 0;
      if (o.orderType === "PRE_ORDER") preOrdersCount++;
    }
    if (o.feedback && o.feedback.rating) {
      ratingSum += Number(o.feedback.rating) || 0;
      ratingCount++;
    }
  }

  let outOfStockCount = 0;
  let apsItemsCount = 0;
  const menuList = db.menu || [];
  for (let i = 0; i < menuList.length; i++) {
    const m = menuList[i];
    if (!m.inStock) outOfStockCount++;
    if (m.isAPS) apsItemsCount++;
  }

  _kpiCacheData = {
    totalOrders: validCount,
    activeValidOrders: validCount,
    cancelledOrdersCount: cancelledCount,
    totalSales,
    avgOrderValue: validCount > 0 ? Math.round(totalSales / validCount) : 0,
    preOrdersCount,
    avgPrepTimeMins: 18,
    avgRating: ratingCount > 0 ? (ratingSum / ratingCount).toFixed(1) : "4.8",
    totalMenuItems: menuList.length,
    outOfStockCount,
    apsItemsCount
  };
  _kpiCacheTs = now;
  return _kpiCacheData;
}

// ================= 1. BOOTSTRAP, HEALTH & CONFIG ENDPOINTS =================

function getServerBuildVersion() {
  try {
    const files = ["public/app.js", "public/index.html", "public/styles.css"];
    return files
      .map((f) => {
        try { return Math.round(fs.statSync(path.join(__dirname, f)).mtimeMs); } catch (_) { return 0; }
      })
      .join("-");
  } catch (_) {
    return String(Date.now());
  }
}

app.get("/api/bootstrap", async (req, res) => {
  const isStaff = req.authRole === "STAFF";
  const safeConfig = { ...db.config };
  safeConfig.hasCashfreeSecret = Boolean(safeConfig.cashfreeSecretKey || process.env.CASHFREE_SECRET_KEY);
  safeConfig.cashfreeActive = isCashfreeConfigured();
  safeConfig.razorpayKeyId = safeConfig.razorpayKeyId || process.env.RAZORPAY_KEY_ID || "";
  safeConfig.hasRazorpaySecret = Boolean(safeConfig.razorpayKeySecret || process.env.RAZORPAY_KEY_SECRET);
  safeConfig.hasRazorpayWebhookSecret = Boolean(safeConfig.razorpayWebhookSecret || process.env.RAZORPAY_WEBHOOK_SECRET);
  delete safeConfig.ownerPin;
  delete safeConfig.staffPin;
  delete safeConfig.invoiceSigningSecret;
  delete safeConfig.cashfreeSecretKey;
  delete safeConfig.razorpayKeySecret;
  delete safeConfig.razorpayWebhookSecret;
  delete safeConfig.whatsappApi;
  delete safeConfig.deliveryApi;

  const kpis = computeKpis();
  if (isStaff) {
    kpis.totalSales = null;
    kpis.avgOrderValue = null;
  }

  const nowMs = Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const recentClosedLimit = 250;
  let closedAdded = 0;
  const enrichedOrders = [];
  for (const o of (db.orders || [])) {
    if (!o || o.status === "Payment Pending") continue;
    const isClosed = ["Delivered", "Cancelled", "Rejected"].includes(o.status);
    if (isClosed) {
      const createdMs = new Date(o.createdAt || 0).getTime();
      if (isNaN(createdMs) || nowMs - createdMs > sevenDaysMs || closedAdded >= recentClosedLimit) {
        continue;
      }
      closedAdded++;
    }
    enrichedOrders.push({
      ...o,
      otp: o.partner?.borzoOtp || "",
      invoiceKey: computeInvoiceAccessKey(o.orderId, db, saveDb),
      payUrl: getDirectUpiPayUrl(o.orderId),
      trackUrl: getOrderTrackUrl(o.orderId)
    });
  }

  const activeProvider = String(db?.config?.deliveryApi?.provider || process.env.DELIVERY_PROVIDER || "").toUpperCase();
  const walletSnap =
    activeProvider === "SHIPROCKET_QUICK" || shiprocketService.getShiprocketCreds().configured
      ? await shiprocketService.getShiprocketWalletStatus(false)
      : getCachedBorzoWalletSnapshot();
  const borzoWallet = isStaff ? { ...walletSnap, balance: null } : walletSnap;

  const safeNotifications = isStaff
    ? (db.ownerNotifications || []).filter((n) => !["DAILY_CLOSING_REPORT", "LOW_BORZO_WALLET"].includes(n?.type))
    : db.ownerNotifications;

  const invOverview = getInventoryOverview({ period: "today" });
  const dishRecipesMap = {};
  for (const r of invOverview.recipes || []) {
    dishRecipesMap[r.dishId] = r.ingredients || [];
  }

  res.json({
    buildVersion: getServerBuildVersion(),
    role: req.authRole || "ADMIN",
    config: safeConfig,
    operatingStatus: getOperatingStatus(db.config),
    integrationReadiness: getIntegrationReadiness(),
    borzoWallet,
    categories: db.categories,
    menu: db.menu,
    inventoryIngredients: invOverview.ingredients || [],
    dishRecipes: dishRecipesMap,
    orders: enrichedOrders,
    ownerNotifications: safeNotifications,
    webhookLogs: isStaff ? [] : db.webhookLogs,
    kpis
  });
});

app.get(["/api/integrations/borzo/wallet", "/api/integrations/delivery/wallet"], async (req, res) => {
  const force = req.query.refresh === "1";
  const activeProvider = String(db?.config?.deliveryApi?.provider || process.env.DELIVERY_PROVIDER || "").toUpperCase();
  const wallet =
    activeProvider === "SHIPROCKET_QUICK" || shiprocketService.getShiprocketCreds().configured
      ? await shiprocketService.getShiprocketWalletStatus(force)
      : await getBorzoWalletStatus(force);
  const safeWallet = req.authRole === "STAFF" ? { ...wallet, balance: null } : wallet;
  res.json({ ok: true, wallet: safeWallet });
});

app.get("/api/health/integrations", requireAdmin, (req, res) => {
  res.json({
    ok: true,
    readiness: getIntegrationReadiness(),
    operatingStatus: getOperatingStatus(db.config),
    database: getDatabaseHealth()
  });
});

// ================= ADMIN WHATSAPP CLOUD API SETUP =================
app.get("/api/admin/whatsapp-config", requireAdmin, (req, res) => {
  const wa = db.config?.whatsappApi || {};
  const accessToken = String(wa.accessToken || process.env.WHATSAPP_ACCESS_TOKEN || "").trim();
  const phoneNumberId = String(wa.phoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();
  const wabaId = String(wa.wabaId || process.env.WABA_ID || "").trim();
  const appId = String(wa.appId || process.env.META_APP_ID || "").trim();
  const appSecret = String(wa.appSecret || process.env.META_APP_SECRET || "").trim();
  const verifyToken = String(wa.verifyToken || process.env.WHATSAPP_VERIFY_TOKEN || "").trim();
  const apiVersion = String(wa.apiVersion || process.env.WHATSAPP_API_VERSION || "v21.0").trim() || "v21.0";
  const botWhatsappNumber = String(db.config?.botWhatsappNumber || "").trim();
  const publicBase = String(process.env.PUBLIC_INVOICE_BASE_URL || global.LIVE_PUBLIC_BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
  const readiness = getIntegrationReadiness().whatsapp;

  res.json({
    ok: true,
    isConfigured: !!readiness.isConfigured,
    statusLabel: readiness.statusLabel,
    webhookCallbackUrl: `${publicBase}/api/webhooks/whatsapp`,
    config: {
      botWhatsappNumber,
      phoneNumberId,
      wabaId,
      appId,
      verifyToken,
      apiVersion,
      hasAccessToken: !!accessToken,
      accessTokenMasked: maskSecretValue(accessToken),
      hasAppSecret: !!appSecret,
      appSecretMasked: maskSecretValue(appSecret)
    }
  });
});

app.post("/api/admin/whatsapp-config", requireAdmin, (req, res) => {
  const body = req.body || {};
  const existing = db.config?.whatsappApi || {};

  const nextAccessToken =
    typeof body.accessToken === "string" && body.accessToken.trim()
      ? body.accessToken.trim()
      : String(existing.accessToken || process.env.WHATSAPP_ACCESS_TOKEN || "").trim();
  const nextAppSecret =
    typeof body.appSecret === "string" && body.appSecret.trim()
      ? body.appSecret.trim()
      : String(existing.appSecret || process.env.META_APP_SECRET || "").trim();

  db.config.whatsappApi = {
    phoneNumberId: String(body.phoneNumberId ?? existing.phoneNumberId ?? "").trim(),
    wabaId: String(body.wabaId ?? existing.wabaId ?? "").trim(),
    appId: String(body.appId ?? existing.appId ?? "").trim(),
    verifyToken: String(body.verifyToken ?? existing.verifyToken ?? "").trim(),
    apiVersion: String(body.apiVersion ?? existing.apiVersion ?? "v21.0").trim() || "v21.0",
    accessToken: nextAccessToken,
    appSecret: nextAppSecret,
    updatedAt: new Date().toISOString()
  };

  if (typeof body.botWhatsappNumber === "string") {
    db.config.botWhatsappNumber = body.botWhatsappNumber.trim();
  }

  syncWhatsAppConfigToEnv();
  saveDb(db);

  addAuditLog({
    action: "WHATSAPP_API_CONFIG_UPDATED",
    status: "SUCCESS",
    details: `Updated WhatsApp API config (Phone ID: ${db.config.whatsappApi.phoneNumberId || "none"})`,
    req
  });

  const readiness = getIntegrationReadiness().whatsapp;
  res.json({
    ok: true,
    isConfigured: !!readiness.isConfigured,
    statusLabel: readiness.statusLabel,
    integrationReadiness: getIntegrationReadiness()
  });
});

app.post("/api/admin/whatsapp-config/test", requireAdmin, async (req, res) => {
  const token = String(process.env.WHATSAPP_ACCESS_TOKEN || "").trim();
  const phoneId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();
  const apiVer = String(process.env.WHATSAPP_API_VERSION || "v21.0").trim() || "v21.0";

  if (!token || !phoneId) {
    return res.status(400).json({ ok: false, error: "WhatsApp API is not set up. Save Access Token and Phone Number ID first." });
  }

  try {
    const resp = await fetch(`https://graph.facebook.com/${apiVer}/${encodeURIComponent(phoneId)}?fields=display_phone_number,verified_name,quality_rating`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const data = await resp.json();
    if (!resp.ok) {
      return res.status(400).json({ ok: false, error: data?.error?.message || "Meta Graph API test failed", details: data });
    }
    res.json({ ok: true, phoneInfo: data });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.delete("/api/admin/whatsapp-config", requireAdmin, (req, res) => {
  db.config.botWhatsappNumber = "";
  db.config.whatsappApi = {
    phoneNumberId: "",
    wabaId: "",
    appId: "",
    verifyToken: "",
    apiVersion: "v21.0",
    accessToken: "",
    appSecret: "",
    updatedAt: new Date().toISOString()
  };
  syncWhatsAppConfigToEnv();
  saveDb(db);

  addAuditLog({
    action: "WHATSAPP_API_CONFIG_CLEARED",
    status: "SUCCESS",
    details: "Cleared all WhatsApp Cloud API credentials from dashboard",
    req
  });

  const readiness = getIntegrationReadiness().whatsapp;
  res.json({
    ok: true,
    isConfigured: !!readiness.isConfigured,
    statusLabel: readiness.statusLabel,
    integrationReadiness: getIntegrationReadiness()
  });
});

// ================= ADMIN DELIVERY PARTNER SETUP (SHIPROCKET QUICK / BORZO / PORTER / SIMULATED) =================
app.get("/api/admin/delivery-config", requireAdmin, (req, res) => {
  const d = db.config?.deliveryApi || {};
  const provider = String(d.provider || process.env.DELIVERY_PROVIDER || "SIMULATED").toUpperCase();
  const borzoToken = String(d.borzoAuthToken || process.env.BORZO_AUTH_TOKEN || "").trim();
  const porterKey = String(d.porterApiKey || process.env.PORTER_API_KEY || "").trim();
  const srEmail = String(d.shiprocketEmail || process.env.SHIPROCKET_API_EMAIL || "").trim();
  const srPass = String(d.shiprocketPassword || process.env.SHIPROCKET_API_PASSWORD || "").trim();

  res.json({
    ok: true,
    readiness: getIntegrationReadiness().delivery,
    config: {
      provider,
      borzoEnv: String(d.borzoEnv || process.env.BORZO_ENV || "live"),
      hasBorzoToken: !!borzoToken,
      borzoTokenMasked: maskSecretValue(borzoToken),
      hasPorterKey: !!porterKey,
      porterKeyMasked: maskSecretValue(porterKey),
      shiprocketEmail: srEmail,
      hasShiprocketPassword: !!srPass,
      shiprocketPasswordMasked: maskSecretValue(srPass),
      ownRiderEnabled: !!d.ownRiderEnabled,
      ownRiderMaxKm: Number(d.ownRiderMaxKm || 3.5),
      ownRiderName: String(d.ownRiderName || "Own Kitchen Rider"),
      ownRiderPhone: String(d.ownRiderPhone || ""),
      pickupName: String(d.pickupName || process.env.BORZO_PICKUP_NAME || db.config?.name || ""),
      pickupPhone: String(d.pickupPhone || process.env.BORZO_PICKUP_PHONE || db.config?.ownerPhone || ""),
      pickupAddress: String(d.pickupAddress || process.env.BORZO_PICKUP_ADDRESS || db.config?.kitchenAddress || ""),
      pickupLat: String(d.pickupLat || process.env.BORZO_PICKUP_LAT || "19.1149"),
      pickupLng: String(d.pickupLng || process.env.BORZO_PICKUP_LNG || "72.8935")
    }
  });
});

app.post("/api/admin/delivery-config", requireAdmin, (req, res) => {
  const b = req.body || {};
  const existing = db.config?.deliveryApi || {};
  const nextBorzo = typeof b.borzoAuthToken === "string" && b.borzoAuthToken.trim()
    ? b.borzoAuthToken.trim()
    : String(existing.borzoAuthToken || process.env.BORZO_AUTH_TOKEN || "").trim();
  const nextPorter = typeof b.porterApiKey === "string" && b.porterApiKey.trim()
    ? b.porterApiKey.trim()
    : String(existing.porterApiKey || process.env.PORTER_API_KEY || "").trim();
  const nextSrPass = typeof b.shiprocketPassword === "string" && b.shiprocketPassword.trim()
    ? b.shiprocketPassword.trim()
    : String(existing.shiprocketPassword || process.env.SHIPROCKET_API_PASSWORD || "").trim();

  db.config.deliveryApi = {
    provider: String(b.provider || existing.provider || "SIMULATED").toUpperCase(),
    borzoEnv: String(b.borzoEnv || existing.borzoEnv || "live").toLowerCase(),
    borzoAuthToken: nextBorzo,
    porterApiKey: nextPorter,
    shiprocketEmail: String(b.shiprocketEmail ?? existing.shiprocketEmail ?? "").trim(),
    shiprocketPassword: nextSrPass,
    ownRiderEnabled: !!b.ownRiderEnabled,
    ownRiderMaxKm: Math.max(0, Number(b.ownRiderMaxKm) || 0),
    ownRiderName: String(b.ownRiderName || "Own Kitchen Rider").trim(),
    ownRiderPhone: String(b.ownRiderPhone || "").trim(),
    pickupName: String(b.pickupName ?? existing.pickupName ?? "").trim(),
    pickupPhone: String(b.pickupPhone ?? existing.pickupPhone ?? "").trim(),
    pickupAddress: String(b.pickupAddress ?? existing.pickupAddress ?? "").trim(),
    pickupLat: String(b.pickupLat ?? existing.pickupLat ?? "19.1149").trim(),
    pickupLng: String(b.pickupLng ?? existing.pickupLng ?? "72.8935").trim(),
    updatedAt: new Date().toISOString()
  };

  syncDeliveryConfigToEnv();
  saveDb(db);

  addAuditLog({
    action: "DELIVERY_PARTNER_CONFIG_UPDATED",
    status: "SUCCESS",
    details: `Delivery provider set to ${db.config.deliveryApi.provider} (Own Rider Hybrid: ${db.config.deliveryApi.ownRiderEnabled ? db.config.deliveryApi.ownRiderMaxKm + " km" : "OFF"})`,
    req
  });

  res.json({ ok: true, readiness: getIntegrationReadiness().delivery });
});

app.post("/api/admin/delivery-config/test", requireAdmin, async (req, res) => {
  const provider = String(db.config?.deliveryApi?.provider || process.env.DELIVERY_PROVIDER || "SIMULATED").toUpperCase();
  if (provider === "SIMULATED") {
    return res.json({ ok: true, message: "Simulated Test Mode active — riders are simulated with ₹0 wallet deduction." });
  }
  if (provider === "SHIPROCKET_QUICK") {
    const r = await shiprocketService.testShiprocketConnection();
    return res.status(r.ok ? 200 : 400).json(r);
  }
  if (provider === "BORZO") {
    const r = await testBorzoConnection();
    return res.status(r.ok ? 200 : 400).json(r);
  }
  if (provider === "PORTER") {
    const hasKey = !!(process.env.PORTER_API_KEY && !process.env.PORTER_API_KEY.includes("your_api_key"));
    return res.status(hasKey ? 200 : 400).json({
      ok: hasKey,
      message: hasKey ? "Porter API key is configured." : "Porter API key is missing."
    });
  }
  res.json({ ok: true, message: `Provider ${provider} active.` });
});

app.delete("/api/admin/delivery-config", requireAdmin, (req, res) => {
  db.config.deliveryApi = {
    provider: "SIMULATED",
    borzoEnv: "live",
    borzoAuthToken: "",
    porterApiKey: "",
    shiprocketEmail: "",
    shiprocketPassword: "",
    ownRiderEnabled: false,
    ownRiderMaxKm: 3.5,
    ownRiderName: "Own Kitchen Rider",
    ownRiderPhone: "",
    pickupName: db.config?.name || "",
    pickupPhone: db.config?.ownerPhone || "",
    pickupAddress: db.config?.kitchenAddress || "",
    pickupLat: "19.1149",
    pickupLng: "72.8935",
    updatedAt: new Date().toISOString()
  };
  syncDeliveryConfigToEnv();
  saveDb(db);

  addAuditLog({
    action: "DELIVERY_PARTNER_CONFIG_CLEARED",
    status: "SUCCESS",
    details: "Cleared live delivery credentials and switched to Simulated Mode",
    req
  });

  res.json({ ok: true, readiness: getIntegrationReadiness().delivery });
});

// ================= KITCHEN RAW INVENTORY & DISH RECIPE CONSUMPTION API =================
app.get("/api/inventory", (req, res) => {
  try {
    const period = String(req.query.period || "today").trim();
    const ingredientId = String(req.query.ingredientId || "").trim();
    const overview = getInventoryOverview({ period, ingredientId });
    res.json({ ok: true, period, ingredientId, ...overview });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post("/api/inventory/ingredients", requireAdmin, (req, res) => {
  try {
    const ingredient = upsertIngredient(req.body || {});
    addAuditLog({
      action: "INVENTORY_INGREDIENT_UPSERT",
      status: "SUCCESS",
      details: `Saved ingredient ${ingredient.name} (${ingredient.current_stock} ${ingredient.unit})`,
      req
    });
    res.json({ ok: true, ingredient });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.delete("/api/inventory/ingredients/:id", requireAdmin, (req, res) => {
  try {
    deleteIngredient(req.params.id);
    addAuditLog({
      action: "INVENTORY_INGREDIENT_DELETED",
      status: "SUCCESS",
      details: `Deleted ingredient ${req.params.id}`,
      req
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post("/api/inventory/ingredients/:id/adjust", requireAdmin, (req, res) => {
  try {
    const { delta, movementType, note } = req.body || {};
    const updated = adjustIngredientStock({
      id: req.params.id,
      delta: Number(delta),
      movementType: String(movementType || "RESTOCK"),
      note: String(note || "")
    });
    addAuditLog({
      action: "INVENTORY_STOCK_ADJUSTED",
      status: "SUCCESS",
      details: `${movementType || "RESTOCK"} ${delta} ${updated.unit} on ${updated.name} -> Balance: ${updated.current_stock}`,
      req
    });
    res.json({ ok: true, ingredient: updated });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.put("/api/inventory/recipes/:dishId", requireAdmin, (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    setDishRecipe(req.params.dishId, items);
    addAuditLog({
      action: "INVENTORY_RECIPE_UPDATED",
      status: "SUCCESS",
      details: `Updated recipe for ${req.params.dishId} (${items.length} ingredient(s))`,
      req
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.get("/api/database/health", requireAdmin, (req, res) => {
  res.json({
    ok: true,
    ...getDatabaseHealth(),
    backups: listSqliteBackups()
  });
});

app.get("/api/admin/backups", requireAdmin, (req, res) => {
  res.json({
    ok: true,
    backups: listSqliteBackups()
  });
});

app.get("/api/admin/backup-sqlite", requireAdmin, (req, res) => {
  try {
    const snap = createSqliteBackupSnapshot();
    addAuditLog({
      action: "SQLITE_BACKUP_DOWNLOADED",
      status: "SUCCESS",
      details: `Downloaded ${snap.fileName} (${snap.sizeKB} KB)`,
      req
    });
    res.download(snap.backupPath, `GaavCurry_${snap.fileName}`);
  } catch (err) {
    res.status(500).json({ ok: false, error: "Backup failed: " + err.message });
  }
});

app.all("/api/scheduler/tick", async (req, res) => {
  const actions = await processScheduledOrdersTick();
  const isAuth = !!getValidSession(extractOwnerToken(req));
  if (isAuth) {
    return res.json({ ok: true, ...actions });
  }
  res.json({ ok: true });
});

app.patch("/api/config", requireAdmin, (req, res) => {
  const allowedFields = [
    "shopOpen",
    "operatingMode",
    "autoAssignPorter",
    "borzoPrepDelayMins",
    "preOrderWakeupLeadMins",
    "simulatePorterFailure",
    "firstMonthOfferActive",
    "minOrderAmount",
    "packingCharge",
    "packingChargeEnabled",
    "freeDeliveryThreshold",
    "freeDeliveryEnabled",
    "freeDeliveryMaxKm",
    "gstEnabled",
    "gstRate",
    "gstType",
    "gstNumber",
    "thaliSharingVegExtra",
    "thaliSharingNonVegExtra",
    "ownerPhone",
    "bspProvider",
    "merchantUpiId",
    "merchantPayeeName",
    "paymentMode",
    "cashfreeEnabled",
    "cashfreeAppId",
    "cashfreeSecretKey",
    "cashfreeEnv",
    "razorpayKeyId",
    "razorpayKeySecret",
    "razorpayWebhookSecret"
  ];

  allowedFields.forEach((field) => {
    if (req.body[field] !== undefined) {
      if (
        (field === "cashfreeSecretKey" || field === "razorpayKeySecret" || field === "razorpayWebhookSecret") &&
        String(req.body[field]).trim() === ""
      ) {
        return;
      }
      db.config[field] = req.body[field];
    }
  });

  syncPaymentConfigToEnv();
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  const safeCfg = { ...db.config };
  delete safeCfg.ownerPin;
  delete safeCfg.staffPin;
  delete safeCfg.invoiceSigningSecret;
  delete safeCfg.cashfreeSecretKey;
  delete safeCfg.razorpayKeySecret;
  delete safeCfg.razorpayWebhookSecret;
  delete safeCfg.whatsappApi;
  delete safeCfg.deliveryApi;
  res.json({
    ok: true,
    config: safeCfg,
    operatingStatus: getOperatingStatus(db.config)
  });
});

app.post("/api/admin/cashfree-test", requireAdmin, async (req, res) => {
  const creds = getCashfreeCredentials();
  if (!creds.appId || !creds.secretKey) {
    return res.status(400).json({ ok: false, error: "Cashfree App ID aur Secret Key pehle save karein." });
  }
  try {
    const resp = await fetch(`${creds.baseUrl}/orders/__gaavcurry_auth_ping__`, {
      method: "GET",
      headers: {
        "x-api-version": "2023-08-01",
        "x-client-id": creds.appId,
        "x-client-secret": creds.secretKey
      }
    });
    if (resp.status === 401 || resp.status === 403) {
      const errData = await resp.json().catch(() => ({}));
      return res.status(400).json({
        ok: false,
        error: errData.message || `Invalid Cashfree ${creds.env} credentials (HTTP ${resp.status}).`
      });
    }
    // 404 (order not found) or 200 means Cashfree accepted x-client-id + x-client-secret!
    return res.json({
      ok: true,
      env: creds.env,
      enabled: creds.enabled,
      message: `Cashfree ${creds.env.toUpperCase()} API verified!`
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// ================= 2. CART PRICING & 40KM LOCATION ELIGIBILITY ENGINE =================

const {
  KITCHEN_COORDS,
  MAX_DELIVERY_RADIUS_KM,
  resolveMumbaiLocation,
  resolveMumbaiLocationAsync
} = require("./services/mumbaiDeliveryService");

app.post("/api/location/check-eligibility", async (req, res) => {
  const { locationInput, lat, lng, subtotal = 400 } = req.body || {};
  const maxRadiusKm = Number(db.config?.deliveryRadiusKm) || MAX_DELIVERY_RADIUS_KM;

  let input = locationInput;
  if (lat !== undefined && lng !== undefined && lat !== null && lng !== null && lat !== "" && lng !== "") {
    input = {
      latitude: Number(lat),
      longitude: Number(lng),
      address: typeof locationInput === "string" && locationInput.trim() ? locationInput.trim() : undefined
    };
  }

  const resolvedBase = await resolveMumbaiLocationAsync(input, Number(subtotal) || 0, {
    maxDeliveryRadiusKm: maxRadiusKm,
    freeDeliveryEnabled: db.config?.freeDeliveryEnabled !== false,
    freeDeliveryThreshold: db.config?.freeDeliveryThreshold ?? 499,
    freeDeliveryMaxKm: db.config?.freeDeliveryMaxKm ?? 6
  });
  const resolved = await applyLiveDeliveryQuoteToLocation(resolvedBase, {
    address: typeof locationInput === "string" ? locationInput : "",
    lat,
    lng,
    subtotal: Number(subtotal) || 0
  });

  const distanceKm = Number(resolved.distanceKm) || 0;
  const eligible = distanceKm <= maxRadiusKm && resolved.eligible !== false;
  const diffKm = Math.round(Math.abs(maxRadiusKm - distanceKm) * 10) / 10;

  res.json({
    ok: true,
    eligible,
    distanceKm,
    maxRadiusKm,
    remainingRadiusKm: eligible ? diffKm : 0,
    exceededByKm: eligible ? 0 : diffKm,
    locality: resolved.locality,
    slab: resolved.slab || `${distanceKm} km`,
    deliveryCharge: eligible ? resolved.deliveryCharge : 0,
    standardCharge: resolved.standardCharge,
    isFreeDelivery: eligible ? resolved.isFreeDelivery : false,
    isLiveQuote: !!resolved.isLiveQuote,
    liveCourierName: resolved.liveCourierName || null,
    liveEtdHours: resolved.liveEtdHours ?? null,
    latitude: resolved.latitude || KITCHEN_COORDS.lat,
    longitude: resolved.longitude || KITCHEN_COORDS.lng,
    kitchenCoords: KITCHEN_COORDS,
    googleMapsUrl: `https://www.google.com/maps?q=${resolved.latitude || KITCHEN_COORDS.lat},${resolved.longitude || KITCHEN_COORDS.lng}`,
    message: eligible
      ? `✅ Eligible for Delivery! (${distanceKm} km from Chandivali Kitchen — within ${maxRadiusKm} km limit)`
      : `❌ Not delivering outside ${maxRadiusKm} km! (${distanceKm} km from Chandivali Kitchen — ${diffKm} km outside limit. Switch to Takeaway!)`
  });
});

app.get("/api/public/reverse-geocode", async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return res.status(400).json({ ok: false, error: "Invalid GPS coordinates." });
  }

  let building = "";
  let landmark = "";
  let areaPin = "";
  let fullDisplay = "";

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
    const r = await fetch(nomUrl, {
      headers: { "User-Agent": "GaavCurryWebOrder/1.0 (gaavcurry2013@gmail.com)" },
      signal: controller.signal
    });
    clearTimeout(timer);
    if (r.ok) {
      const geo = await r.json();
      const a = geo?.address || {};
      building = [a.house_number, a.building, a.amenity, a.road].filter(Boolean).slice(0, 2).join(", ");
      landmark = a.neighbourhood || a.suburb || a.residential || "";
      const areaParts = [
        a.suburb || a.city_district || a.town || a.village,
        a.city || a.state_district || "Mumbai",
        a.postcode
      ].filter(Boolean);
      areaPin = [...new Set(areaParts)].join(", ");
      fullDisplay = geo?.display_name || "";
    }
  } catch (_) {}

  if (!areaPin) {
    try {
      const fallback = await resolveMumbaiLocationAsync({ latitude: lat, longitude: lng }, 400, {
        maxDeliveryRadiusKm: Number(db.config?.deliveryRadiusKm) || MAX_DELIVERY_RADIUS_KM
      });
      areaPin = fallback?.locality || `Mumbai (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    } catch (_) {
      areaPin = `Mumbai (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    }
  }

  return res.json({
    ok: true,
    lat,
    lng,
    building,
    landmark,
    areaPin,
    fullDisplay
  });
});

app.post("/api/cart/calculate", (req, res) => {
  const { items = [], areaId = "chandivali", location = null, address = "", thaliSharing = null } = req.body;
  if (!Array.isArray(items) || items.length === 0 || items.some((it) => !it || !it.id || !Number.isFinite(Number(it?.qty)) || Number(it.qty) <= 0 || Number(it.qty) > 50)) {
    return res.status(400).json({
      ok: false,
      error: "Invalid item or quantity. Quantity must be between 1 and 50."
    });
  }
  const hasUnknownItem = items.some((it) => !(db.menu || []).some((m) => m.id === it.id));
  if (hasUnknownItem) {
    return res.status(400).json({
      ok: false,
      error: "One or more selected menu items are invalid or no longer available."
    });
  }

  const pricing = calculateCartPricing({ items, areaId, location, address, thaliSharing });
  res.json({
    ok: true,
    pricing,
    operatingStatus: getOperatingStatus(db.config)
  });
});

// ================= 3. ORDER CREATION, RAZORPAY & PORTER DISPATCH =================

app.post("/api/orders", async (req, res) => {
  const operatingStatus = getOperatingStatus(db.config);
  if (operatingStatus.code === "HOLIDAY_CLOSED") {
    return res.status(400).json({
      ok: false,
      error: "Shop is currently turned OFF for holiday / kitchen closed."
    });
  }

  const {
    items = [],
    areaId = "chandivali",
    thaliSharing = null,
    customer = {},
    deliverySlot = "Deliver Now",
    paymentMethod = "UPI",
    paymentProvider = "Direct UPI",
    paymentModeChoice = "ALREADY_PAID",
    kitchenNotes = "",
    thaliBread = null,
    orderType = "DELIVERY",
    tableNo = ""
  } = req.body;

  const isDineInPos = String(orderType || "").toUpperCase() === "DINE_IN";
  const isTakeawayPos = String(orderType || "").toUpperCase() === "TAKEAWAY";
  const isCounterPos = isDineInPos || isTakeawayPos;

  let custLocationInput;
  if (isCounterPos) {
    custLocationInput = { eligible: true, distanceKm: 0, deliveryCharge: 0 };
  } else {
    const cleanAddr = String(customer.address || "").trim();
    if (cleanAddr.length < 10 || /^(dine-?in|takeaway|na|n\/a|none|test|mumbai|india)$/i.test(cleanAddr)) {
      return res.status(400).json({
        ok: false,
        error: "❌ Please enter a complete delivery address (at least 10 characters) for Home Delivery."
      });
    }
    const rawLocIn =
      customer.lat && customer.lng
        ? { latitude: Number(customer.lat), longitude: Number(customer.lng), address: cleanAddr }
        : (customer.mapLocation || cleanAddr || customer.areaId || areaId);
    const prelimPos = calculateCartPricing({ items, thaliSharing });
    const resolvedPos = await resolveMumbaiLocationAsync(rawLocIn, prelimPos.subtotal || 0, {
      maxDeliveryRadiusKm: Math.min(10, Number(db.config?.deliveryRadiusKm) || MAX_DELIVERY_RADIUS_KM),
      freeDeliveryEnabled: db.config?.freeDeliveryEnabled !== false,
      freeDeliveryThreshold: db.config?.freeDeliveryThreshold ?? 499,
      freeDeliveryMaxKm: db.config?.freeDeliveryMaxKm ?? 6
    });
    custLocationInput = await applyLiveDeliveryQuoteToLocation(resolvedPos, {
      address: cleanAddr,
      lat: customer.lat,
      lng: customer.lng,
      subtotal: prelimPos.subtotal || 0
    });
  }

  if (!Array.isArray(items) || items.length === 0 || items.some((it) => !it || !it.id || !Number.isFinite(Number(it?.qty)) || Number(it.qty) <= 0 || Number(it.qty) > 50)) {
    return res.status(400).json({
      ok: false,
      error: "Invalid item or quantity. Quantity must be between 1 and 50."
    });
  }
  const hasUnknownItem = items.some((it) => !(db.menu || []).some((m) => m.id === it.id));
  if (hasUnknownItem) {
    return res.status(400).json({
      ok: false,
      error: "One or more selected menu items are invalid or no longer available."
    });
  }

  const pricing = calculateCartPricing({
    items,
    areaId: customer.areaId || areaId,
    location: custLocationInput,
    address: isCounterPos ? (isDineInPos ? "Dine-In" : "Counter Takeaway") : (customer.address || ""),
    thaliSharing
  });
  if (pricing.items.length === 0) {
    return res.status(400).json({ ok: false, error: "Cart is empty." });
  }
  if (isCounterPos) {
    pricing.deliveryCharge = 0;
    pricing.baseDeliveryCharge = 0;
    pricing.isFreeDelivery = true;
    if (pricing.gstEnabled && pricing.packingCharge > 0) {
      const taxable = Math.max(0, pricing.subtotal - (pricing.couponDiscount || 0));
      const rate = (pricing.gstRate || 5) / 100;
      pricing.taxableAmount = taxable;
      pricing.gstAmount = pricing.gstType === "INCLUSIVE"
        ? Math.round(taxable - taxable / (1 + rate))
        : Math.round(taxable * rate);
    }
    pricing.packingCharge = 0;
    const gstToAdd = pricing.gstEnabled && pricing.gstType === "EXCLUSIVE" ? (pricing.gstAmount || 0) : 0;
    pricing.total = Math.max(0, Math.round((pricing.subtotal - (pricing.couponDiscount || 0) + (pricing.packingCharge || 0) + gstToAdd) * 100) / 100);
  } else if (!pricing.deliveryEligible) {
    const dist = pricing.resolvedLoc?.distanceKm || ">10";
    const locName = pricing.resolvedLoc?.locality || "Selected Location";
    return res.status(400).json({
      ok: false,
      eligible: false,
      distanceKm: dist,
      error: `❌ Delivery Not Eligible: ${locName} (${dist} km) is outside our ${Number(db.config?.deliveryRadiusKm) || MAX_DELIVERY_RADIUS_KM} km delivery radius from Chandivali Kitchen.`
    });
  }

  const orderId = getNextOrderId();
  const otp = "";

  const isPreOrder =
    !operatingStatus.isOpenForLive ||
    (deliverySlot && !deliverySlot.toLowerCase().startsWith("now"));

  const itemBreadById = new Map();
  if (Array.isArray(items)) {
    for (const rawIt of items) {
      const b = String(rawIt?.thaliBread || "").toUpperCase();
      if (rawIt?.id && (b === "CHAPATI" || b === "BHAKARI")) {
        itemBreadById.set(String(rawIt.id), b);
      }
    }
  }
  const fallbackBread = String(thaliBread || "").toUpperCase();
  const finalItems = (pricing.items || []).map((it) => {
    const chosen = itemBreadById.get(String(it.id)) || ((it.isThali && (fallbackBread === "CHAPATI" || fallbackBread === "BHAKARI")) ? fallbackBread : null);
    if (!chosen) return it;
    const tag = chosen === "BHAKARI" ? "1 Bhakri" : "2 Chapatis";
    return {
      ...it,
      thaliBread: chosen,
      name: /\((2 Chapatis|1 Bhakri)\)$/i.test(it.name) ? it.name : `${it.name} (${tag})`
    };
  });
  const breadChoice = fallbackBread;
  const breadLabel = breadChoice === "BHAKARI" ? "🌾 Thali Bread: 1 Bhakri" : breadChoice === "CHAPATI" ? "🫓 Thali Bread: 2 Chapatis" : "";
  const mergedKitchenNotes = [breadLabel, String(kitchenNotes || "").trim()].filter(Boolean).join(" • ").slice(0, 220);
  if (pricing.sharingExtra > 0 && pricing.sharingLabel) {
    finalItems.push({
      id: "ADDON-SHARING",
      name: pricing.sharingLabel,
      marathi: "थाळी शेअरिंग एक्स्ट्रा",
      price: pricing.sharingExtra,
      qty: 1,
      lineTotal: pricing.sharingExtra,
      isVeg: pricing.thaliSharing === "VEG_SHARING",
      isAddon: true
    });
  }
  if (pricing.freeSolkadhiEligible) {
    finalItems.push({
      id: "OFFER-SOLKADHI",
      name: "Konkani Solkadhi (FREE 1st Month Thali Offer)",
      marathi: "मोफत सोलकढी (थाळी ऑफर)",
      price: 0,
      qty: 1,
      lineTotal: 0,
      isVeg: true,
      isFreeAddon: true
    });
  }

  const cleanTableLbl = isDineInPos
    ? (String(tableNo || "1").trim().match(/^\d+$/) ? `Table ${String(tableNo || "1").trim()}` : String(tableNo || "Table 1").trim())
    : "";

  const customerObj = {
    name: customer.name || "Walk-In Customer",
    phone: normalizePhone(customer.phone || "9876543210"),
    areaId: isDineInPos ? "dine_in" : isTakeawayPos ? "takeaway" : pricing.area.id,
    areaName: isDineInPos
      ? `🍽️ Dine-In (${cleanTableLbl})`
      : isTakeawayPos
        ? "🛍️ Counter Takeaway"
        : `${pricing.area.name} (${pricing.area.distanceKm} km • ${pricing.area.slab})`,
    distanceKm: isCounterPos ? 0 : pricing.area.distanceKm,
    address: isDineInPos
      ? `Dine-In • ${cleanTableLbl}`
      : isTakeawayPos
        ? "Counter Takeaway"
        : (customer.address || "Flat 704, Nahar Amrit Shakti, Chandivali"),
    landmark: customer.landmark || (isDineInPos ? cleanTableLbl : pricing.resolvedLoc?.locality || "Chandivali"),
    latitude: isCounterPos ? null : (pricing.resolvedLoc?.latitude || (customer.lat ? Number(customer.lat) : null)),
    longitude: isCounterPos ? null : (pricing.resolvedLoc?.longitude || (customer.lng ? Number(customer.lng) : null))
  };

  const sendUpiLinkMode = paymentModeChoice === "SEND_UPI_LINK";
  const directPayUrl = getDirectUpiPayUrl(orderId);
  const rzpLink =
    sendUpiLinkMode || (paymentMethod !== "COD" && isCashfreeConfigured())
      ? { linkId: null, shortUrl: directPayUrl }
      : paymentMethod === "COD"
        ? { linkId: null, shortUrl: null }
        : await createRazorpayPaymentLink({
            orderId,
            amountRupees: pricing.total,
            customerName: customerObj.name,
            customerPhone: customerObj.phone,
            description: `Gaav Curry Order ${orderId}`
          });

  const order = {
    orderId,
    otp,
    createdAt: new Date().toISOString(),
    source: isCounterPos ? "Keyboard POS" : "Admin Manual Order",
    orderType: isDineInPos ? "DINE_IN" : isTakeawayPos ? "TAKEAWAY" : (isPreOrder ? "PRE_ORDER" : "LIVE"),
    tableNo: isDineInPos ? cleanTableLbl : null,
    deliverySlot: isDineInPos ? `Dine-In • ${cleanTableLbl}` : isTakeawayPos ? "Counter Takeaway" : (deliverySlot || (isPreOrder ? operatingStatus.availableSlots[0] : "Deliver Now")),
    status: sendUpiLinkMode ? "Payment Pending" : (isCounterPos ? "Preparing" : "Order Received"),
    ownerDecision: "Accepted",
    items: finalItems,
    thaliSharing: pricing.thaliSharing,
    thaliBread: breadChoice === "BHAKARI" || breadChoice === "CHAPATI" ? breadChoice : null,
    subtotal: pricing.subtotal,
    deliveryCharge: pricing.deliveryCharge,
    isFreeDelivery: pricing.isFreeDelivery,
    baseDeliveryCharge: pricing.baseDeliveryCharge,
    packingCharge: pricing.packingCharge,
    packingChargeEnabled: pricing.packingChargeEnabled,
    gstEnabled: pricing.gstEnabled,
    gstRate: pricing.gstRate,
    gstType: pricing.gstType,
    gstNumber: pricing.gstNumber,
    gstAmount: pricing.gstAmount,
    total: pricing.total,
    customer: customerObj,
    kitchenNotes: mergedKitchenNotes,
    payment: sendUpiLinkMode
      ? {
          method: "UPI",
          provider: "Direct UPI QR (Sent via Console)",
          status: "PENDING_UPI_QR",
          razorpayPaymentId: null,
          razorpayLinkId: null,
          shortUrl: directPayUrl,
          upiId: db.config?.merchantUpiId || process.env.MERCHANT_UPI_ID || "paytmqr6vnxny@ptys"
        }
      : {
          method: String(paymentMethod || "UPI").toUpperCase() === "COD" ? "COD" : String(paymentMethod || "UPI").toUpperCase() === "COUNTER" ? "COUNTER" : "UPI",
          provider: paymentProvider,
          status: String(paymentMethod || "UPI").toUpperCase() === "COD" ? "COD_COLLECT_ON_DELIVERY" : "PAID",
          razorpayPaymentId: "pay_GaaV" + Math.floor(100000 + Math.random() * 900000),
          razorpayLinkId: rzpLink.linkId,
          shortUrl: rzpLink.shortUrl
        },
    partner: sendUpiLinkMode
      ? {
          provider: "BORZO",
          bookingStatus: "PENDING",
          name: "Scheduled after UPI payment",
          bike: "2-Wheeler (Borzo Express)",
          phone: "",
          trackingUrl: ""
        }
      : null,
    kotPrinted: false,
    feedback: null
  };

  if (!sendUpiLinkMode && !isCounterPos) {
    scheduleOrderAfterPayment(order);
  }
  db.orders.unshift(order);
  try {
    if (customer.phone && String(customer.phone).replace(/\D/g, "").length >= 10) {
      saveCustomerAddressEntry({
        phone: customerObj.phone,
        name: customerObj.name,
        label: "Home",
        address: customerObj.address,
        areaName: customerObj.areaName,
        distanceKm: customerObj.distanceKm,
        lat: customerObj.latitude,
        lng: customerObj.longitude
      });
    }
  } catch (_) {}
  if (!sendUpiLinkMode) {
    try {
      deductInventoryForOrder(order);
    } catch (invErr) {
      console.error("Inventory deduction error (Manual):", invErr.message);
    }
  }

  const itemSummary = finalItems.map((i) => `${i.name} x${i.qty}`).join(", ");
  addOwnerNotification({
    type: "NEW_ORDER",
    orderId: order.orderId,
    title: `🔔 New ${sendUpiLinkMode ? "Unpaid UPI Link Order" : (order.orderType === "PRE_ORDER" ? "PRE-ORDER (" + order.deliverySlot + ")" : "LIVE ORDER")} ${order.orderId} • ₹${order.total}`,
    message: `${order.customer.name} (${order.customer.phone}) • ${order.customer.areaName} • Items: ${itemSummary} • Status: ${order.status}`
  });

  const invoiceUrl = getInvoiceUrl(order.orderId);
  const borzoSchedStr = order.borzoScheduledAt ? formatTimeIST(order.borzoScheduledAt) : "in 15 mins";

  const hasRealCustomerPhone = Boolean(customer?.phone && String(customer.phone).replace(/\D/g, "").length >= 10);
  if (sendUpiLinkMode && hasRealCustomerPhone) {
    await sendWhatsAppMessage(order.customer.phone, {
      type: "text",
      text: {
        body:
          `Namaskar ${order.customer.name}! Complete your *₹${order.total}* payment via Cashfree for Order *#${order.orderId}*:\n` +
          `👉 ${directPayUrl}`
      }
    });
  } else if (hasRealCustomerPhone) {
    await sendWhatsAppMessage(order.customer.phone, {
      type: "text",
      text: {
        body:
          `✅ *Your order is confirmed! (#${order.orderId})*\n` +
          `• Amount: *₹${order.total}*\n` +
          `• Invoice: ${invoiceUrl}`
      }
    });
  }

  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();

  res.json({
    ok: true,
    order,
    kpis: computeKpis()
  });
});

// ================= 4. OWNER ORDER ACTIONS, MANUAL PORTER & KOT =================

app.patch("/api/orders/:orderId/status", async (req, res) => {
  const { orderId } = req.params;
  const { status, ownerDecision, manualPorterRider, kotPrinted } = req.body;

  const order = db.orders.find((o) => o.orderId === orderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: "Order not found." });
  }

  if (status) {
    const isUnpaidOrder =
      order.payment?.status !== "PAID" &&
      order.payment?.status !== "PAY_AT_COUNTER" &&
      order.payment?.method !== "COD";
    if (isUnpaidOrder && ["Preparing", "Out for Delivery", "Partner Picked Up", "Delivered", "Completed"].includes(status)) {
      return res.status(400).json({
        ok: false,
        error: `⚠️ Cannot mark unpaid order #${order.orderId} as "${status}". Please click ✅ Verify Paid first!`
      });
    }
    order.status = status;
    if (["Cancelled", "Rejected"].includes(status)) {
      order.borzoScheduledAt = null;
      order.prepStartAt = null;
      delete order.pendingAddon;
      if (order.payment && order.payment.status !== "PAID" && order.payment.status !== "PAY_AT_COUNTER") {
        order.payment.status = "EXPIRED";
      }
      if (order.partner?.borzoOrderId && !["CANCELLED_BY_OWNER", "DELIVERED"].includes(order.partner.bookingStatus)) {
        try {
          await shiprocketService.cancelShiprocketOrder(order.partner.borzoOrderId);
          order.partner.bookingStatus = "CANCELLED_BY_OWNER";
          order.partner.name = "Delivery Cancelled";
        } catch (_) {}
      } else if (order.partner && order.partner.bookingStatus === "SCHEDULED") {
        order.partner.bookingStatus = "CANCELLED_BY_OWNER";
        order.partner.name = "Auto-Dispatch Cancelled";
      }
      try {
        restoreInventoryForOrder(order, `Order ${status}`);
      } catch (_) {}
    }

    if (status === "Delivered") {
      // Send clean single Delivered + 1–5 Star Rating card (no duplicate raw text with stale partner placeholder!)
      const sess = getSession(order.customer.phone);
      sess.lastOrderId = order.orderId;
      sess.step = "AWAITING_FEEDBACK";
      await sendWhatsAppMessage(order.customer.phone, {
        type: "interactive",
        interactive: {
          type: "button",
          header: { type: "text", text: `Order ${order.orderId} Delivered! 🎉` },
          body: {
            text: `Hope you enjoy your fresh Gavran meal from Gaav Curry Chandivali! 🙏\nHow would you rate today's food & delivery?`
          },
          action: {
            buttons: [
              { type: "reply", reply: { id: "RATE_5", title: "⭐⭐⭐⭐⭐ (5/5)" } },
              { type: "reply", reply: { id: "RATE_4", title: "⭐⭐⭐⭐ (4/5)" } },
              { type: "reply", reply: { id: "RATE_3", title: "⭐⭐⭐ (3/5)" } }
            ]
          }
        }
      });
    } else {
      const hasRealPartner =
        order.partner &&
        ["AUTO_ASSIGNED", "MANUALLY_ASSIGNED"].includes(order.partner.bookingStatus) &&
        order.partner.name &&
        !order.partner.name.includes("Assigning") &&
        !order.partner.name.includes("⚠️");

      const otpBit = order.otp ? ` • Borzo OTP: *${order.otp}*` : "";
      const partnerLine = hasRealPartner
        ? `\nPartner: *${order.partner.name}*${order.partner.phone ? ` (${order.partner.phone})` : ""}${otpBit}`
        : otpBit ? `\n${otpBit.slice(3)}` : "";

      const isTakeawayOrder = order.orderType === "TAKEAWAY";
      const isPickupReadyStatus = ["Partner Picked Up", "Out for Delivery", "Ready"].includes(order.status);
      const statusMsgBody = (isTakeawayOrder && isPickupReadyStatus)
        ? `🛍️ *Ready for Pickup! (${order.orderId})*\nYour Takeaway order is packed & ready at Chandivali Kitchen counter! Please pick it up at your convenience. 🙏`
        : `🛵 *Gaav Curry Order Update (${order.orderId})*\nCurrent Status: *${order.status}*${partnerLine}`;

      await sendWhatsAppMessage(order.customer.phone, {
        type: "text",
        text: {
          body: statusMsgBody
        }
      });
    }
  }

  if (ownerDecision) {
    order.ownerDecision = ownerDecision;
    if (ownerDecision === "Rejected") {
      order.status = "Rejected";
      order.borzoScheduledAt = null;
      order.prepStartAt = null;
      delete order.pendingAddon;
      if (order.payment && order.payment.status !== "PAID" && order.payment.status !== "PAY_AT_COUNTER") {
        order.payment.status = "EXPIRED";
      }
      if (order.partner?.borzoOrderId && !["CANCELLED_BY_OWNER", "DELIVERED"].includes(order.partner.bookingStatus)) {
        try {
          await shiprocketService.cancelShiprocketOrder(order.partner.borzoOrderId);
          order.partner.bookingStatus = "CANCELLED_BY_OWNER";
          order.partner.name = "Delivery Cancelled";
        } catch (_) {}
      } else if (order.partner && order.partner.bookingStatus === "SCHEDULED") {
        order.partner.bookingStatus = "CANCELLED_BY_OWNER";
        order.partner.name = "Auto-Dispatch Cancelled";
      }
      try {
        restoreInventoryForOrder(order, "Order Rejected");
      } catch (_) {}
      addOwnerNotification({
        type: "ORDER_REJECTED",
        orderId: order.orderId,
        title: `❌ Order ${order.orderId} Rejected`,
        message:
          order.payment?.status === "PAID"
            ? `Order ${order.orderId} rejected. Initiate ₹${order.total} refund via Cashfree / UPI (${order.payment?.razorpayPaymentId || "Manual"}).`
            : `Order ${order.orderId} rejected.`
      });
      await sendWhatsAppMessage(order.customer.phone, {
        type: "text",
        text: {
          body: `❌ Sorry, your order *${order.orderId}* could not be accepted by the kitchen right now. ${
            order.payment?.status === "PAID"
              ? `Your refund of ₹${order.total} will be processed via Cashfree / UPI.`
              : ""
          }`
        }
      });
    }
  }

  if (manualPorterRider) {
    order.partner = {
      provider: "Porter (Manually Booked by Owner)",
      name: manualPorterRider.name || "Santosh Sawant",
      phone: manualPorterRider.phone || "+91 98672 33419",
      bike: manualPorterRider.bike || "MH-03-CP-9104",
      rating: "4.8 ★",
      trackingUrl: `https://porter.in/track/${order.orderId}`,
      bookingStatus: "MANUALLY_ASSIGNED"
    };
    addOwnerNotification({
      type: "PORTER_BOOKED",
      orderId: order.orderId,
      title: `🛵 Porter Rider Assigned for ${order.orderId}`,
      message: `Rider ${order.partner.name} (${order.partner.bike}) assigned for pickup from Chandivali kitchen.${order.otp ? ` OTP: ${order.otp}` : ""}`
    });
    await sendWhatsAppMessage(order.customer.phone, {
      type: "text",
      text: {
        body: `🛵 *Delivery Partner Assigned (${order.orderId})*\nRider: *${order.partner.name}* (${order.partner.bike})\nPhone: ${order.partner.phone}${order.otp ? `\nShare OTP *${order.otp}* on delivery.` : ""}`
      }
    });
  }

  if (kotPrinted !== undefined) {
    order.kotPrinted = !!kotPrinted;
  }

  upsertSingleOrder(order);
  res.json({
    ok: true,
    order,
    kpis: computeKpis(),
    ownerNotifications: db.ownerNotifications
  });
});

// Step 9: Post-Delivery Customer Rating & Feedback (PDF Section 3.9)
app.post("/api/orders/:orderId/feedback", (req, res) => {
  const { orderId } = req.params;
  const { rating = 5, comment = "" } = req.body;
  const order = db.orders.find((o) => o.orderId === orderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: "Order not found." });
  }

  order.feedback = {
    rating: Math.min(5, Math.max(1, Number(rating) || 5)),
    comment: comment || "Great Gavran taste!",
    submittedAt: new Date().toISOString()
  };

  addOwnerNotification({
    type: "CUSTOMER_FEEDBACK",
    orderId: order.orderId,
    title: `⭐ New ${order.feedback.rating}/5 Rating on ${order.orderId}`,
    message: `${order.customer.name}: "${order.feedback.comment}"`
  });

  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({
    ok: true,
    order,
    kpis: computeKpis()
  });
});

// ================= OWNER DASHBOARD: EDIT ORDER DETAILS =================
app.post("/api/orders/:orderId/undo-paid", async (req, res) => {
  const { orderId } = req.params;
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });
  if (order.payment?.status !== "PAID") {
    return res.status(400).json({ ok: false, error: "Order is not marked as PAID." });
  }
  if (["Delivered", "Out for Delivery", "Partner Picked Up"].includes(order.status)) {
    return res.status(400).json({ ok: false, error: "Cannot undo payment after rider pickup or delivery." });
  }
  const paidMs = order.payment?.paidAt ? new Date(order.payment.paidAt).getTime() : 0;
  if (!paidMs || Date.now() - paidMs > 60 * 1000) {
    return res.status(400).json({ ok: false, error: "1-minute Undo Paid window has expired. Use Edit Order if needed." });
  }
  const out = await rejectOrderUpiPayment(orderId);
  if (!out.ok) return res.status(400).json(out);
  addOwnerNotification({
    type: "PAYMENT_REVERTED",
    orderId,
    title: `↩️ Payment Reverted to Unpaid • #${orderId}`,
    message: `Owner reverted accidental Verify Paid within 1 min. Customer notified to pay.`
  });
  res.json({ ok: true, order: out.order });
});

app.put("/api/orders/:orderId", requireAdmin, async (req, res) => {
  const { orderId } = req.params;
  const order = db.orders.find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });

  const {
    name,
    phone,
    address,
    landmark,
    areaId,
    deliverySlot,
    status,
    kitchenNotes,
    paymentStatus
  } = req.body;

  const slotChanged = deliverySlot && deliverySlot !== order.deliverySlot;
  if (name) order.customer.name = name;
  if (phone) order.customer.phone = phone;
  if (address) order.customer.address = address;
  if (landmark !== undefined) order.customer.landmark = landmark;
  if (areaId) order.customer.areaId = areaId;
  if (deliverySlot) order.deliverySlot = deliverySlot;
  if (status) {
    const effectivePayStatus = paymentStatus || order.payment?.status;
    const isUnpaidOrder =
      effectivePayStatus !== "PAID" &&
      effectivePayStatus !== "PAY_AT_COUNTER" &&
      order.payment?.method !== "COD";
    if (isUnpaidOrder && ["Preparing", "Out for Delivery", "Partner Picked Up", "Delivered", "Completed"].includes(status)) {
      return res.status(400).json({
        ok: false,
        error: `⚠️ Cannot mark unpaid order #${order.orderId} as "${status}". Please click ✅ Verify Paid first!`
      });
    }
    order.status = status;
    if (["Cancelled", "Rejected"].includes(status)) {
      order.borzoScheduledAt = null;
      order.prepStartAt = null;
      delete order.pendingAddon;
      if (order.payment && order.payment.status !== "PAID" && order.payment.status !== "PAY_AT_COUNTER") {
        order.payment.status = "EXPIRED";
      }
      if (order.partner?.borzoOrderId && !["CANCELLED_BY_OWNER", "DELIVERED"].includes(order.partner.bookingStatus)) {
        try {
          await shiprocketService.cancelShiprocketOrder(order.partner.borzoOrderId);
          order.partner.bookingStatus = "CANCELLED_BY_OWNER";
          order.partner.name = "Delivery Cancelled";
        } catch (_) {}
      } else if (order.partner && order.partner.bookingStatus === "SCHEDULED") {
        order.partner.bookingStatus = "CANCELLED_BY_OWNER";
        order.partner.name = "Auto-Dispatch Cancelled";
      }
      try {
        restoreInventoryForOrder(order, `Order ${status}`);
      } catch (_) {}
    }
  }
  if (kitchenNotes !== undefined) order.kitchenNotes = kitchenNotes;
  if (paymentStatus && order.payment) {
    const wasPaid = order.payment.status === "PAID";
    order.payment.status = paymentStatus;
    if (paymentStatus === "PENDING_UPI_QR") {
      if (String(order.orderType || "").toUpperCase() !== "DINE_IN") {
        order.status = "Payment Pending";
      }
      order.payment.rejectedAt = new Date().toISOString();
      delete order.payment.paidAt;
      order.borzoScheduledAt = null;
      order.prepStartAt = null;
      order.prepAlertSent = false;
      if (wasPaid) {
        try { restoreInventoryForOrder(order, "Edited to Unpaid"); } catch (_) {}
      }
    }
  }

  if (
    order.payment?.status === "PAID" &&
    (slotChanged || paymentStatus === "PAID") &&
    (!order.partner || ["PENDING", "SCHEDULED"].includes(order.partner.bookingStatus))
  ) {
    scheduleOrderAfterPayment(order);
  }

  addOwnerNotification({
    type: "ORDER_EDITED",
    orderId: order.orderId,
    title: `✏️ Order #${order.orderId} Details Updated`,
    message: `Updated: ${order.customer.name} • ${order.deliverySlot} • Status: ${order.status}`
  });

  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, order, kpis: computeKpis() });
});

// ================= OWNER / STAFF DASHBOARD: 1-CLICK UPI PAYMENT VERIFICATION =================
app.post("/api/orders/:orderId/verify-payment", async (req, res) => {
  const { orderId } = req.params;
  const action = String(req.body?.action || "APPROVE").toUpperCase();

  const result =
    action === "REJECT"
      ? await rejectOrderUpiPayment(orderId)
      : await approveOrderUpiPayment(orderId, `${req.authRole || "ADMIN"} Console`);

  if (!result.ok) {
    return res.status(400).json(result);
  }

  addAuditLog({
    action: action === "REJECT" ? "UPI_PAYMENT_MARKED_UNPAID" : "UPI_PAYMENT_VERIFIED",
    status: "SUCCESS",
    details: `Order #${orderId} (${action})`,
    req
  });

  res.json({
    ok: true,
    order: result.order,
    kpis: computeKpis(),
    ownerNotifications: db.ownerNotifications
  });
});

// ================= OWNER DASHBOARD: INSTANT MANUAL BORZO OVERRIDE ("BOOK NOW") =================
app.post("/api/orders/:orderId/book-borzo-now", async (req, res) => {
  const { orderId } = req.params;
  const result = await triggerImmediateBorzoBooking(orderId);
  if (!result.ok) {
    return res.status(400).json(result);
  }
  res.json({
    ok: true,
    order: result.order,
    partner: result.partner,
    kpis: computeKpis(),
    ownerNotifications: db.ownerNotifications
  });
});

// ================= OWNER DASHBOARD: SEND LIVE BORZO TRACKING VIA WHATSAPP (CUSTOMER ONLY, ACTIVE ORDERS ONLY) =================
app.post("/api/orders/:orderId/send-tracking", async (req, res) => {
  const { orderId } = req.params;
  const order = db.orders.find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });

  if (["Delivered", "Cancelled", "Rejected", "Payment Pending", "Payment Verification Pending"].includes(order.status)) {
    return res.status(400).json({
      ok: false,
      error: `Cannot send live tracking for an order in '${order.status}' status.`
    });
  }

  const partnerFailedOrUnbooked =
    !order.partner ||
    ["PENDING", "SCHEDULED", "PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED", "PENDING_DISPATCH", "CANCELLED_BY_OWNER"].includes(
      order.partner.bookingStatus
    ) ||
    !order.partner.trackingUrl;

  if (partnerFailedOrUnbooked) {
    return res.status(400).json({
      ok: false,
      error: order.partner?.needsWalletTopup
        ? "Borzo rider is NOT booked yet (Insufficient Borzo Wallet Balance). Please recharge Borzo & click '🚀 Retry Borzo' first!"
        : "Borzo rider is not booked yet for this order. Click '🚀 Book Now' first to generate a real tracking link!"
    });
  }

  const trackingUrl = order.partner.trackingUrl;
  const hasRealRider =
    order.partner.name &&
    !order.partner.name.includes("Assigning") &&
    !order.partner.name.includes("Finding Rider") &&
    !order.partner.name.includes("⚠️");
  const riderLine = hasRealRider
    ? `\n🛵 *Rider:* ${order.partner.name}${order.partner.phone ? ` (${order.partner.phone})` : ""}`
    : `\n🛵 *Status:* Borzo Express 2-Wheeler Booked`;

  const customerMsg = `🛵 *Gaav Curry Live Delivery Tracking (#${order.orderId})*\n\nNamaskar ${order.customer.name}! Aapka khana pack ho gaya hai aur Borzo Express tracking ready hai.\n\n📍 *Track Live Order:* ${trackingUrl}${order.otp ? `\n🔑 *Borzo Delivery OTP:* *${order.otp}*` : ""}${riderLine}\n\nGarv se Maharashtrian — Gaav Curry Chandivali! 🙏`;

  await sendWhatsAppMessage(
    order.customer.phone,
    {
      type: "text",
      text: { body: customerMsg }
    },
    { skipChatLog: true }
  );

  logChatMessage({
    phone: order.customer.phone,
    name: order.customer.name || "Customer",
    direction: "outgoing",
    sender: "👨‍🍳 Gaav Curry Kitchen",
    text: `[Live Borzo Tracking Sent] 📍 ${trackingUrl}${order.otp ? ` • Borzo OTP: ${order.otp}` : ""}`,
    orderId: order.orderId
  });

  addOwnerNotification({
    type: "TRACKING_SENT",
    orderId: order.orderId,
    title: `📍 Live Tracking Sent for #${order.orderId}`,
    message: `WhatsApp tracking link sent to customer ${order.customer.name} (${order.customer.phone}).`
  });

  res.json({ ok: true, trackingUrl, customerPhone: order.customer.phone });
});

// ================= OWNER DASHBOARD: IST-ACCURATE SALES, BORZO MARGIN & CA GST ANALYTICS (ADMIN ONLY) =================
const _istDateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

function toIstDateKey(inputDate) {
  const d = inputDate instanceof Date ? inputDate : new Date(inputDate);
  if (isNaN(d.getTime())) return "";
  return _istDateFmt.format(d); // "YYYY-MM-DD" in Asia/Kolkata
}

function shiftIstDateKey(baseDateKey, deltaDays) {
  const [y, m, d] = baseDateKey.split("-").map(Number);
  const utcNoon = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return _istDateFmt.format(utcNoon);
}

function buildAnalyticsDataset({ timeframe = "today", from = "", to = "" } = {}) {
  const tf = String(timeframe || "today").toLowerCase();
  const todayIst = toIstDateKey(new Date());
  const yesterdayIst = shiftIstDateKey(todayIst, -1);
  const weekStartIst = shiftIstDateKey(todayIst, -6);
  const monthStartIst = shiftIstDateKey(todayIst, -29);
  const cleanFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(from || "").trim()) ? String(from).trim() : "";
  const cleanTo = /^\d{4}-\d{2}-\d{2}$/.test(String(to || "").trim()) ? String(to).trim() : "";

  const filteredOrders = (db.orders || []).filter((o) => {
    const oKey = toIstDateKey(o?.createdAt);
    if (!oKey) return false;
    if (cleanFrom && cleanTo) return oKey >= cleanFrom && oKey <= cleanTo;
    if (cleanFrom) return oKey >= cleanFrom;
    if (tf === "today") return oKey === todayIst;
    if (tf === "yesterday") return oKey === yesterdayIst;
    if (tf === "week") return oKey >= weekStartIst && oKey <= todayIst;
    if (tf === "month") return oKey >= monthStartIst && oKey <= todayIst;
    return true; // "all"
  });

  const activeValid = filteredOrders.filter(
    (o) =>
      o.status !== "Cancelled" &&
      o.status !== "Rejected" &&
      o.status !== "Payment Pending" &&
      o.status !== "Payment Verification Pending"
  );

  const totalSales = activeValid.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
  const aov = activeValid.length > 0 ? Math.round(totalSales / activeValid.length) : 0;
  const deliveryCollected = activeValid.reduce((sum, o) => sum + (Number(o.deliveryCharge) || 0), 0);
  const borzoActualSpent = activeValid.reduce(
    (sum, o) => sum + (Number(o.partner?.borzoActualFee ?? o.partner?.deliveryFee ?? 0) || 0),
    0
  );
  const deliveryNetMargin = Math.round((deliveryCollected - borzoActualSpent) * 100) / 100;
  const gstCollected = activeValid.reduce((sum, o) => sum + (Number(o.gstAmount) || 0), 0);
  const discountsGiven = activeValid.reduce((sum, o) => sum + (Number(o.couponDiscount) || 0), 0);

  const paidOnlineOrders = activeValid.filter(
    (o) => o.payment && o.payment.status === "PAID" && o.payment.method !== "COD" && o.payment.method !== "COUNTER"
  );
  const paidOnlineTotal = paidOnlineOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
  const codOrders = activeValid.filter((o) => o.payment && o.payment.method === "COD");
  const codTotal = codOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);

  const itemMap = {};
  activeValid.forEach((o) => {
    (o.items || []).forEach((item) => {
      const menuMatch = !item.name && item.id ? (db.menu || []).find((m) => m.id === item.id) : null;
      const dishName = (item.name || menuMatch?.name || "").trim();
      if (!dishName) return;
      if (!itemMap[dishName]) {
        itemMap[dishName] = { name: dishName, count: 0, revenue: 0, isVeg: item.isVeg !== false };
      }
      itemMap[dishName].count += Number(item.qty) || 1;
      itemMap[dishName].revenue += Number(item.lineTotal ?? (Number(item.price) || 0) * (Number(item.qty) || 1)) || 0;
    });
  });
  const allDishStats = Object.values(itemMap).sort((a, b) => b.revenue - a.revenue);
  const topDishes = allDishStats.slice(0, 8);

  const areaMap = {};
  activeValid.forEach((o) => {
    const areaName = o.customer?.areaName?.split("(")[0]?.trim() || o.customer?.areaId || "Chandivali";
    if (!areaMap[areaName]) areaMap[areaName] = { name: areaName, count: 0, revenue: 0 };
    areaMap[areaName].count++;
    areaMap[areaName].revenue += Number(o.total) || 0;
  });
  const areaDistribution = Object.values(areaMap).sort((a, b) => b.count - a.count);

  // Filter Manual Kitchen & Overhead Expenses for same timeframe
  const filteredExpenses = (db.expenses || []).filter((e) => {
    const eKey = e?.dateIst || toIstDateKey(e?.createdAt);
    if (!eKey) return false;
    if (cleanFrom && cleanTo) return eKey >= cleanFrom && eKey <= cleanTo;
    if (cleanFrom) return eKey >= cleanFrom;
    if (tf === "today") return eKey === todayIst;
    if (tf === "yesterday") return eKey === yesterdayIst;
    if (tf === "week") return eKey >= weekStartIst && eKey <= todayIst;
    if (tf === "month") return eKey >= monthStartIst && eKey <= todayIst;
    return true;
  });

  const manualExpensesTotal = Math.round(
    filteredExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0) * 100
  ) / 100;

  const borzoExpenses = activeValid
    .map((o) => {
      const fee = Number(o.partner?.borzoActualFee ?? o.partner?.deliveryFee ?? 0) || 0;
      if (fee <= 0) return null;
      const baseFee = Math.round((fee / 1.18) * 100) / 100;
      const gst18 = Math.round((fee - baseFee) * 100) / 100;
      return {
        id: `BORZO-${o.orderId}`,
        dateIst: toIstDateKey(o.createdAt),
        category: "Borzo Courier (Auto)",
        description: `Delivery for ${o.orderId} (${o.customer?.areaName?.split("(")[0]?.trim() || "Mumbai"})`,
        paymentMode: "Borzo Wallet",
        gstPaid: gst18,
        amount: fee,
        isAuto: true
      };
    })
    .filter(Boolean);

  const totalAllExpenses = Math.round((borzoActualSpent + manualExpensesTotal) * 100) / 100;
  const estimatedNetProfit = Math.round((totalSales - gstCollected - totalAllExpenses) * 100) / 100;

  return {
    timeframe: cleanFrom ? `${cleanFrom}_to_${cleanTo || todayIst}` : tf,
    todayIst,
    filteredOrders,
    activeValid,
    filteredExpenses,
    borzoExpenses,
    allDishStats,
    topDishes,
    areaDistribution,
    summary: {
      totalSales,
      orderCount: activeValid.length,
      aov,
      deliveryCollected,
      borzoActualSpent: Math.round(borzoActualSpent),
      deliveryNetMargin,
      manualExpensesTotal,
      totalAllExpenses,
      estimatedNetProfit,
      gstCollected: Math.round(gstCollected * 100) / 100,
      discountsGiven,
      paidOnlineCount: paidOnlineOrders.length,
      paidOnlineTotal,
      codCount: codOrders.length,
      codTotal,
      dineInCount: activeValid.filter((o) => o.orderType === "DINE_IN").length,
      dineInTotal: Math.round(activeValid.filter((o) => o.orderType === "DINE_IN").reduce((s, o) => s + (Number(o.total) || 0), 0) * 100) / 100,
      takeawayCount: activeValid.filter((o) => o.orderType === "TAKEAWAY").length,
      takeawayTotal: Math.round(activeValid.filter((o) => o.orderType === "TAKEAWAY").reduce((s, o) => s + (Number(o.total) || 0), 0) * 100) / 100,
      deliveryCount: activeValid.filter((o) => o.orderType !== "DINE_IN" && o.orderType !== "TAKEAWAY").length,
      deliveryTotal: Math.round(activeValid.filter((o) => o.orderType !== "DINE_IN" && o.orderType !== "TAKEAWAY").reduce((s, o) => s + (Number(o.total) || 0), 0) * 100) / 100,
      cancelledCount: filteredOrders.filter((o) => o.status === "Cancelled" || o.status === "Rejected").length
    }
  };
}

app.get("/api/analytics", requireAdmin, (req, res) => {
  const ds = buildAnalyticsDataset({
    timeframe: req.query.timeframe || "today",
    from: req.query.from || "",
    to: req.query.to || ""
  });

  res.json({
    ok: true,
    timeframe: ds.timeframe,
    todayIst: ds.todayIst,
    summary: ds.summary,
    topDishes: ds.topDishes,
    areaDistribution: ds.areaDistribution,
    orders: ds.activeValid.slice(0, 25)
  });
});

const { buildGstReportWorkbook, buildMoneyReportWorkbook, buildItemReportWorkbook } = require("./services/excelExportService");

function formatIstTimeOnly(isoStr) {
  try {
    return new Date(isoStr).toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true
    });
  } catch (_) {
    return "";
  }
}

app.get("/api/analytics/export-excel", requireAdmin, async (req, res) => {
  try {
    const ds = buildAnalyticsDataset({
      timeframe: req.query.timeframe || "month",
      from: req.query.from || "",
      to: req.query.to || ""
    });

    const gstin = db.config?.gstNumber || "27ABBFP6763D1Z6";
    const periodLabel = ds.timeframe === "custom" ? `${req.query.from || ""} to ${req.query.to || "Today"}` : String(ds.timeframe).toUpperCase();
    const generatedIst = `${toIstDateKey(new Date().toISOString())} ${formatIstTimeOnly(new Date().toISOString())} IST`;

    const buf = await buildGstReportWorkbook({ ds, gstin, periodLabel, generatedIst });
    const fileName = `GaavCurry-CA-GST-Report-${ds.timeframe}.xlsx`;
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.send(Buffer.from(buf));
  } catch (err) {
    console.error("GST Excel export error:", err);
    res.status(500).json({ ok: false, error: "Could not generate GST Excel: " + err.message });
  }
});

function computeClosingReportKey(kind, period) {
  const secret = String(db.config?.invoiceSecret || process.env.INVOICE_HMAC_SECRET || "gaavcurry-report-secret-v1");
  return crypto.createHmac("sha256", secret).update(`${kind}:${period}`).digest("hex").slice(0, 16);
}

async function buildClosingReportArtifact(kind, period) {
  let from = "";
  let to = "";
  let fileName = "";
  let periodLabel = "";
  if (kind === "monthly" && /^\d{4}-\d{2}$/.test(String(period || ""))) {
    const [yr, mo] = String(period).split("-").map(Number);
    const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    from = `${period}-01`;
    to = `${period}-${String(lastDay).padStart(2, "0")}`;
    periodLabel = `MONTH ${period}`;
    fileName = `GaavCurry-Monthly-Report-${period}.xlsx`;
  } else {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(period || "")) ? String(period) : toIstDateKey(new Date());
    from = d;
    to = d;
    periodLabel = `DAILY ${d}`;
    fileName = `GaavCurry-Daily-Report-${d}.xlsx`;
  }
  const ds = buildAnalyticsDataset({ timeframe: "custom", from, to });
  const gstin = db.config?.gstNumber || "27ABBFP6763D1Z6";
  const generatedIst = `${toIstDateKey(new Date().toISOString())} ${formatIstTimeOnly(new Date().toISOString())} IST`;
  const buf = await buildGstReportWorkbook({ ds, gstin, periodLabel, generatedIst });
  return {
    buf: Buffer.from(buf),
    fileName,
    summary: {
      period: kind === "monthly" ? period : from,
      totalOrders: Number(ds.summary?.orderCount || 0),
      paidSales: Math.round(Number(ds.summary?.totalSales || 0)),
      cancelledCount: Number(ds.summary?.cancelledCount || 0)
    }
  };
}

global.__buildClosingReportArtifact = buildClosingReportArtifact;
global.__getClosingReportDownloadUrl = (kind, period) => {
  const base = (global.LIVE_PUBLIC_BASE_URL || process.env.PUBLIC_INVOICE_BASE_URL || "https://gaavcurry.aurafam.in").replace(/\/$/, "");
  const k = computeClosingReportKey(kind, period);
  return `${base}/api/public/closing-report/${encodeURIComponent(kind)}/${encodeURIComponent(period)}?k=${k}`;
};

app.get("/api/public/closing-report/:kind/:period", async (req, res) => {
  try {
    const { kind, period } = req.params;
    if (!["daily", "monthly"].includes(kind)) {
      return res.status(400).json({ ok: false, error: "Invalid report kind." });
    }
    const expected = computeClosingReportKey(kind, period);
    const provided = String(req.query.k || "");
    if (!provided || !timingSafeEqualStr(provided, expected)) {
      return res.status(403).json({ ok: false, error: "Invalid report link." });
    }
    const art = await buildClosingReportArtifact(kind, period);
    res.setHeader("Content-Disposition", `attachment; filename="${art.fileName}"`);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.send(art.buf);
  } catch (err) {
    res.status(500).json({ ok: false, error: "Could not generate report: " + err.message });
  }
});

// ================= KITCHEN & OVERHEAD EXPENSES CRUD =================
app.get("/api/expenses", requireAdmin, (req, res) => {
  const ds = buildAnalyticsDataset({
    timeframe: req.query.timeframe || "month",
    from: req.query.from || "",
    to: req.query.to || ""
  });
  res.json({
    ok: true,
    expenses: ds.filteredExpenses || [],
    borzoExpenses: ds.borzoExpenses || [],
    manualExpensesTotal: ds.summary.manualExpensesTotal || 0,
    borzoActualSpent: ds.summary.borzoActualSpent || 0,
    totalAllExpenses: ds.summary.totalAllExpenses || 0
  });
});

app.post("/api/expenses", requireAdmin, (req, res) => {
  const { dateIst, category, description, amount, gstPaid = 0, paymentMode = "UPI / Cash" } = req.body || {};
  const cleanAmt = Number(amount);
  const cleanGst = Number(gstPaid || 0);
  if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
    return res.status(400).json({ ok: false, error: "Valid expense amount (> 0) is required." });
  }
  if (!Number.isFinite(cleanGst) || cleanGst < 0) {
    return res.status(400).json({ ok: false, error: "GST paid must be a valid non-negative number." });
  }
  if (!Array.isArray(db.expenses)) db.expenses = [];
  const exp = {
    id: "EXP-" + Date.now() + "-" + Math.floor(100 + Math.random() * 900),
    dateIst: /^\d{4}-\d{2}-\d{2}$/.test(String(dateIst || "")) ? dateIst : toIstDateKey(new Date()),
    category: String(category || "Raw Material / Kitchen").trim(),
    description: String(description || "").trim() || "Kitchen Expense",
    amount: Math.round(cleanAmt * 100) / 100,
    gstPaid: Math.round(cleanGst * 100) / 100,
    paymentMode: String(paymentMode || "UPI / Cash").trim(),
    createdAt: new Date().toISOString()
  };
  db.expenses.unshift(exp);
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, expense: exp });
});

app.delete("/api/expenses/:id", requireAdmin, (req, res) => {
  const { id } = req.params;
  const before = (db.expenses || []).length;
  db.expenses = (db.expenses || []).filter((e) => e.id !== id);
  if (db.expenses.length === before) {
    return res.status(404).json({ ok: false, error: "Expense not found." });
  }
  saveDb(db);
  res.json({ ok: true });
});

// ================= MONEY REPORT & FULL ITEM REPORT =================
function getReportPeriodIsoBounds(timeframe = "today", from = "", to = "") {
  if (from || to) {
    let startIso = null;
    let endIso = null;
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(String(from))) {
      const d = new Date(`${from}T00:00:00+05:30`);
      if (!isNaN(d.getTime())) startIso = d.toISOString();
    }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(String(to))) {
      const d = new Date(`${to}T23:59:59.999+05:30`);
      if (!isNaN(d.getTime())) endIso = d.toISOString();
    }
    return { periodStartIso: startIso, periodEndIso: endIso };
  }
  const now = new Date();
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const istMidnightUtc = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - istOffsetMs;

  if (timeframe === "all") return { periodStartIso: null, periodEndIso: null };
  if (timeframe === "week" || timeframe === "7d") {
    return { periodStartIso: new Date(istMidnightUtc - 6 * 24 * 60 * 60 * 1000).toISOString(), periodEndIso: null };
  }
  if (timeframe === "month" || timeframe === "30d") {
    return { periodStartIso: new Date(istMidnightUtc - 29 * 24 * 60 * 60 * 1000).toISOString(), periodEndIso: null };
  }
  return { periodStartIso: new Date(istMidnightUtc).toISOString(), periodEndIso: null };
}

app.get("/api/reports/money", requireAdmin, (req, res) => {
  const timeframe = String(req.query.timeframe || "today").trim();
  const from = String(req.query.from || "").trim();
  const to = String(req.query.to || "").trim();
  const ds = buildAnalyticsDataset({ timeframe, from, to });
  const report = buildMoneyReport({ db, ds, toIstDateKey });
  res.json({ ok: true, ...report });
});

app.get("/api/reports/money/export", requireAdmin, async (req, res) => {
  try {
    const timeframe = String(req.query.timeframe || "today").trim();
    const from = String(req.query.from || "").trim();
    const to = String(req.query.to || "").trim();
    const ds = buildAnalyticsDataset({ timeframe, from, to });
    const report = buildMoneyReport({ db, ds, toIstDateKey });
    const generatedIst = `${toIstDateKey(new Date().toISOString())} ${formatIstTimeOnly(new Date().toISOString())} IST`;

    const buf = await buildMoneyReportWorkbook({ report, ds, generatedIst });
    const fileName = `GaavCurry-Money-Report-${report.timeframe}.xlsx`;
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.send(Buffer.from(buf));
  } catch (err) {
    console.error("Money Excel export error:", err);
    res.status(500).json({ ok: false, error: "Could not generate Money Excel: " + err.message });
  }
});

app.get("/api/reports/items", requireAdmin, (req, res) => {
  const timeframe = String(req.query.timeframe || "today").trim();
  const from = String(req.query.from || "").trim();
  const to = String(req.query.to || "").trim();
  const ds = buildAnalyticsDataset({ timeframe, from, to });
  const { periodStartIso, periodEndIso } = getReportPeriodIsoBounds(timeframe, from, to);
  const report = buildFullItemReport({ db, ds, periodStartIso, periodEndIso });
  res.json({ ok: true, ...report });
});

app.get("/api/reports/items/export", requireAdmin, async (req, res) => {
  try {
    const timeframe = String(req.query.timeframe || "today").trim();
    const from = String(req.query.from || "").trim();
    const to = String(req.query.to || "").trim();
    const ds = buildAnalyticsDataset({ timeframe, from, to });
    const { periodStartIso, periodEndIso } = getReportPeriodIsoBounds(timeframe, from, to);
    const report = buildFullItemReport({ db, ds, periodStartIso, periodEndIso });
    const generatedIst = `${toIstDateKey(new Date().toISOString())} ${formatIstTimeOnly(new Date().toISOString())} IST`;

    const buf = await buildItemReportWorkbook({ report, generatedIst });
    const fileName = `GaavCurry-Full-Item-Report-${report.timeframe}.xlsx`;
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.send(Buffer.from(buf));
  } catch (err) {
    console.error("Item Excel export error:", err);
    res.status(500).json({ ok: false, error: "Could not generate Item Excel: " + err.message });
  }
});

// ================= OWNER DASHBOARD: STORE CONTROLS (PAUSE / RESUME / TOGGLE) =================
app.post("/api/store/pause", requireAdmin, (req, res) => {
  const { minutes, autoResumeIso, exactTime, exactDate, reason = "Kitchen Rush", pauseChannels } = req.body;
  let targetMs = Date.now();

  if (autoResumeIso) {
    targetMs = new Date(autoResumeIso).getTime();
  } else if (exactTime) {
    const [hStr, mStr] = String(exactTime).split(":");
    const hours = parseInt(hStr, 10);
    const mins = parseInt(mStr, 10);
    if (!Number.isFinite(hours) || !Number.isFinite(mins) || hours < 0 || hours > 23 || mins < 0 || mins > 59) {
      return res.status(400).json({ ok: false, error: "Invalid exactTime format (expected HH:MM)." });
    }
    const baseIstStr = exactDate && /^\d{4}-\d{2}-\d{2}$/.test(String(exactDate))
      ? String(exactDate)
      : new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const hh = String(hours).padStart(2, "0");
    const mm = String(mins).padStart(2, "0");
    targetMs = new Date(`${baseIstStr}T${hh}:${mm}:00+05:30`).getTime();
    if (!exactDate && targetMs <= Date.now()) {
      targetMs += 24 * 60 * 60 * 1000;
    }
  } else {
    targetMs = Date.now() + (Number(minutes) || 30) * 60 * 1000;
  }
  if (!Number.isFinite(targetMs) || targetMs <= Date.now()) {
    return res.status(400).json({ ok: false, error: "Pause resume time must be a valid future time." });
  }

  const ch = {
    delivery: pauseChannels?.delivery !== false,
    schedule: pauseChannels?.schedule === true,
    dineIn: pauseChannels?.dineIn === true
  };
  if (!ch.delivery && !ch.schedule && !ch.dineIn) {
    return res.status(400).json({ ok: false, error: "Select at least one mode to pause (Delivery, Schedule, or Dine-In)." });
  }

  const pausedUntil = new Date(targetMs).toISOString();
  db.config.pausedUntil = pausedUntil;
  db.config.pauseReason = reason;
  db.config.pausedChannels = ch;
  db.config.shopOpen = true;
  saveDb(db);

  const opStatus = getOperatingStatus(db.config);
  const timeFormatted = new Date(pausedUntil).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit"
  });

  const pausedLabel = [ch.delivery ? "Delivery" : null, ch.schedule ? "Schedule" : null, ch.dineIn ? "Dine-In" : null].filter(Boolean).join(" + ");
  addOwnerNotification({
    type: "STORE_PAUSED",
    title: `⏸️ Paused (${pausedLabel}) • Auto-Opens at ${timeFormatted}`,
    message: `Reason: ${reason}. Auto-reopens at ${timeFormatted} (${opStatus.minsLeft || 0}m left). ${!ch.dineIn ? "Dine-In stays OPEN." : ""}`
  });

  res.json({ ok: true, pausedUntil, pausedChannels: ch, operatingStatus: opStatus, minsLeft: opStatus.minsLeft });
});

app.post("/api/store/resume", requireAdmin, (req, res) => {
  delete db.config.pausedUntil;
  delete db.config.pauseReason;
  delete db.config.pausedChannels;
  db.config.shopOpen = true;
  saveDb(db);
  setKvMeta("lastRushAutoPauseMs", String(Date.now()));

  const opStatus = getOperatingStatus(db.config);
  addOwnerNotification({
    type: "STORE_RESUMED",
    title: "🟢 Kitchen Resumed Live Ordering",
    message: "Kitchen is now OPEN and accepting live customer orders."
  });

  res.json({ ok: true, operatingStatus: opStatus });
});

app.post("/api/store/toggle", requireAdmin, (req, res) => {
  db.config.shopOpen = !db.config.shopOpen;
  if (!db.config.shopOpen) {
    delete db.config.pausedUntil;
  }
  saveDb(db);

  const opStatus = getOperatingStatus(db.config);
  addOwnerNotification({
    type: "STORE_TOGGLED",
    title: db.config.shopOpen ? "🟢 Shop Turned ON" : "🔴 Shop Turned OFF",
    message: db.config.shopOpen ? "Master ordering enabled." : "Master ordering turned off for holiday/kitchen closed."
  });

  res.json({ ok: true, shopOpen: db.config.shopOpen, operatingStatus: opStatus });
});

// ================= OWNER DASHBOARD: WHATSAPP CUSTOMER CHAT INBOX (24H WINDOW ENFORCED) =================
const WHATSAPP_REPLY_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours from last customer incoming message

function getChatReplyWindowStatus(thread, nowMs = Date.now()) {
  if (!thread || !Array.isArray(thread.messages) || thread.messages.length === 0) {
    return { canReply: false, lastIncomingAt: null, remainingMs: 0 };
  }
  let latestIncomingMs = 0;
  let latestIncomingIso = null;
  for (const m of thread.messages) {
    if (m && m.direction === "incoming" && m.timestamp) {
      const ms = new Date(m.timestamp).getTime();
      if (!isNaN(ms) && ms > latestIncomingMs) {
        latestIncomingMs = ms;
        latestIncomingIso = m.timestamp;
      }
    }
  }
  if (!latestIncomingMs) {
    return { canReply: false, lastIncomingAt: null, remainingMs: 0 };
  }
  const elapsedMs = nowMs - latestIncomingMs;
  const remainingMs = Math.max(0, WHATSAPP_REPLY_WINDOW_MS - elapsedMs);
  return {
    canReply: elapsedMs <= WHATSAPP_REPLY_WINDOW_MS,
    lastIncomingAt: latestIncomingIso,
    remainingMs
  };
}

app.get("/api/chats", (req, res) => {
  const nowMs = Date.now();
  const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  let totalSent = 0;
  let todaySent = 0;
  let totalReceived = 0;
  const rawThreads = Object.values(db.chatThreads || {});
  for (const t of rawThreads) {
    for (const m of (t.messages || [])) {
      if (m.direction === "outgoing") {
        totalSent++;
        if (m.timestamp) {
          const dIst = new Date(m.timestamp).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
          if (dIst === todayIst) todaySent++;
        }
      } else if (m.direction === "incoming") {
        totalReceived++;
      }
    }
  }
  const threads = rawThreads
    .map((t) => ({
      ...t,
      replyWindow: getChatReplyWindowStatus(t, nowMs)
    }))
    .sort((a, b) => {
      return new Date(b.lastMessageTime).getTime() - new Date(a.lastMessageTime).getTime();
    });
  res.json({
    ok: true,
    threads,
    waStats: { totalSent, todaySent, totalReceived, totalThreads: threads.length }
  });
});

app.get("/api/chats/:phone", (req, res) => {
  const { phone } = req.params;
  const cleanPhone = normalizePhone(phone);
  const thread = db.chatThreads?.[cleanPhone];
  if (!thread) return res.status(404).json({ ok: false, error: "Chat thread not found." });

  thread.unread = false;
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({
    ok: true,
    thread: {
      ...thread,
      replyWindow: getChatReplyWindowStatus(thread)
    }
  });
});

app.post("/api/chats/:phone/reply", async (req, res) => {
  const { phone } = req.params;
  const { text } = req.body;
  if (!text || !text.trim()) {
    return res.status(400).json({ ok: false, error: "Message text is empty." });
  }

  const cleanPhone = normalizePhone(phone);
  const existingThread = db.chatThreads?.[cleanPhone];
  const win = getChatReplyWindowStatus(existingThread);
  if (!win.canReply) {
    return res.status(403).json({
      ok: false,
      code: "WINDOW_EXPIRED_24H",
      error: "🔒 24-Hour Reply Window Closed: Customer ke last message ko 24 ghante poore ho chuke hain. Jab customer dobara WhatsApp pe message karega tabhi reply bheja ja sakega."
    });
  }

  const waReplyRes = await sendWhatsAppMessage(
    cleanPhone,
    {
      type: "text",
      text: { body: text.trim() }
    },
    { skipChatLog: true }
  );
  if (waReplyRes && waReplyRes.ok === false) {
    return res.status(502).json({
      ok: false,
      error: waReplyRes.error || "WhatsApp message delivery failed."
    });
  }

  const senderLabel = req.authRole === "STAFF" ? "👨‍🍳 Staff (Dashboard)" : "👑 Owner (Dashboard)";
  const msgObj = logChatMessage({
    phone: cleanPhone,
    direction: "outgoing",
    sender: senderLabel,
    text: text.trim()
  });

  addAuditLog({
    action: "CHAT_REPLY_SENT",
    status: "INFO",
    details: `To ${cleanPhone}: "${text.trim().slice(0, 70)}"`,
    req
  });

  res.json({
    ok: true,
    message: msgObj,
    thread: {
      ...db.chatThreads[cleanPhone],
      replyWindow: getChatReplyWindowStatus(db.chatThreads[cleanPhone])
    }
  });
});

app.post("/api/chats/new", async (req, res) => {
  const { phone, name = "Customer", text } = req.body;
  if (!phone || !text || !text.trim()) {
    return res.status(400).json({ ok: false, error: "Phone and message text are required." });
  }

  const cleanPhone = normalizePhone(phone);
  const existingThread = db.chatThreads?.[cleanPhone];
  const win = getChatReplyWindowStatus(existingThread);
  if (!win.canReply) {
    return res.status(403).json({
      ok: false,
      code: "WINDOW_EXPIRED_24H",
      error: "🔒 24-Hour Reply Window Closed: Is number se pichle 24 ghante mein koi incoming message nahi aaya hai, isliye manual message block hai."
    });
  }

  const waNewRes = await sendWhatsAppMessage(
    cleanPhone,
    {
      type: "text",
      text: { body: text.trim() }
    },
    { skipChatLog: true }
  );
  if (waNewRes && waNewRes.ok === false) {
    return res.status(502).json({
      ok: false,
      error: waNewRes.error || "WhatsApp message delivery failed."
    });
  }

  const senderLabel = req.authRole === "STAFF" ? "👨‍🍳 Staff (Dashboard)" : "👑 Owner (Dashboard)";
  const msgObj = logChatMessage({
    phone: cleanPhone,
    name,
    direction: "outgoing",
    sender: senderLabel,
    text: text.trim()
  });

  addAuditLog({
    action: "CHAT_NEW_SENT",
    status: "INFO",
    details: `To ${cleanPhone}: "${text.trim().slice(0, 70)}"`,
    req
  });

  res.json({ ok: true, message: msgObj, thread: db.chatThreads[cleanPhone] });
});

app.delete("/api/chats/:phone", requireAdmin, (req, res) => {
  const cleanPhone = normalizePhone(req.params.phone);
  if (!cleanPhone || !db.chatThreads?.[cleanPhone]) {
    return res.status(404).json({ ok: false, error: "Chat thread not found." });
  }
  const custName = db.chatThreads[cleanPhone].customerName || cleanPhone;
  delete db.chatThreads[cleanPhone];
  saveDb(db);

  addAuditLog({
    action: "CHAT_THREAD_DELETED",
    status: "INFO",
    details: `Deleted WhatsApp chat thread for ${custName} (${cleanPhone})`,
    req
  });

  res.json({ ok: true, deletedPhone: cleanPhone });
});

app.post("/api/notifications/clear", (req, res) => {
  db.ownerNotifications = [];
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true });
});

// Customer Support Enquiry -> Stored in Dashboard Notifications Panel ONLY (Never spams Owner WhatsApp)
app.post("/api/chat/talk-to-owner", async (req, res) => {
  const { customerName = "WhatsApp Customer", customerPhone = "98765 43210", message = "" } = req.body;
  if (!message.trim()) {
    return res.status(400).json({ ok: false, error: "Message is empty." });
  }

  const notif = addOwnerNotification({
    type: "TALK_TO_OWNER",
    title: `💬 Customer Support Enquiry (${customerPhone})`,
    message: `From ${customerName}: "${message.trim()}" — Open WhatsApp CRM tab to reply.`
  });

  res.json({
    ok: true,
    notification: notif
  });
});

// ================= 5. MENU MANAGEMENT & EXCEL (.XLSX / .CSV) IMPORT/EXPORT =================

app.patch("/api/menu/:itemId", (req, res) => {
  const { itemId } = req.params;
  const item = db.menu.find((m) => m.id === itemId);
  if (!item) {
    return res.status(404).json({ ok: false, error: "Menu item not found." });
  }

  // Staff role may ONLY toggle dish stock status (inStock); price/name/category changes require Admin
  if (req.authRole === "STAFF") {
    const keys = Object.keys(req.body || {});
    const hasNonStockEdit = keys.some((k) => k !== "inStock");
    if (hasNonStockEdit) {
      return res.status(403).json({
        ok: false,
        code: "ADMIN_REQUIRED",
        error: "👑 Admin Access Required: Staff can toggle In-Stock / Sold-Out, but editing dish prices or details requires Owner PIN."
      });
    }
  }

  const updatable = [
    "name",
    "marathi",
    "category",
    "cuisine",
    "subCategory",
    "price",
    "quantity",
    "description",
    "badge",
    "inStock",
    "isVeg",
    "isThali",
    "thaliType",
    "isAPS",
    "isSeasonal",
    "isAddon",
    "imagePlaceholder",
    "imageUrl"
  ];

  const prevPrice = Number(item.price) || 0;
  if (req.body.price !== undefined) {
    const parsedPrice = Number(req.body.price);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      return res.status(400).json({ ok: false, error: "Invalid price (must be a non-negative number)." });
    }
  }
  updatable.forEach((field) => {
    if (req.body[field] !== undefined) {
      item[field] = field === "price" ? Number(req.body[field]) : req.body[field];
    }
  });

  const nextPrice = Number(item.price) || 0;
  if (nextPrice <= 0) {
    item.price = 0;
    item.inStock = false;
    if (req.body.inStock === true && req.body.price === undefined) {
      return res.status(400).json({
        ok: false,
        error: "Set a price greater than ₹0 first to enable this dish for ordering."
      });
    }
  } else if (prevPrice <= 0 && req.body.price !== undefined) {
    // Automatically re-enable ordering when price changes from 0 to > 0
    item.inStock = true;
  }

  if (Array.isArray(req.body?.recipeItems)) {
    try {
      setDishRecipe(item.id, req.body.recipeItems);
    } catch (_) {}
  }

  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({
    ok: true,
    item,
    menu: db.menu,
    kpis: computeKpis()
  });
});

app.post("/api/menu", requireAdmin, (req, res) => {
  const {
    name,
    marathi = "",
    category = "Thalis",
    cuisine = "",
    subCategory = "",
    price = 199,
    quantity = "1 Portion",
    description = "",
    badge = "",
    isVeg = true,
    isThali = false,
    isAPS = false,
    isSeasonal = false,
    isAddon = false,
    imagePlaceholder = "🍲",
    imageUrl = ""
  } = req.body;

  if (!name) {
    return res.status(400).json({ ok: false, error: "Dish name is required." });
  }

  const autoCls = classifyDishCuisineAndSubCat({ name: name.trim(), category });
  const newItem = {
    id: "GC-" + Math.floor(100 + Math.random() * 900),
    name: name.trim(),
    marathi: marathi.trim(),
    category,
    cuisine: String(cuisine || autoCls.cuisine).trim(),
    subCategory: String(subCategory || autoCls.subCategory).trim(),
    isVeg: !!isVeg,
    price: Number(price) || 0,
    quantity: String(quantity || "1 Portion").trim(),
    description: description.trim(),
    badge: badge.trim(),
    inStock: (Number(price) || 0) > 0,
    isThali: !!isThali || category.toLowerCase().includes("thali"),
    thaliType: isVeg ? "veg" : "nonveg",
    isAPS: !!isAPS,
    isSeasonal: !!isSeasonal,
    isAddon: !!isAddon,
    imagePlaceholder,
    imageUrl: String(imageUrl || "").trim()
  };

  db.menu.unshift(newItem);
  if (!db.categories.includes(category)) {
    db.categories.push(category);
  }
  if (Array.isArray(req.body?.recipeItems)) {
    try {
      setDishRecipe(newItem.id, req.body.recipeItems);
    } catch (_) {}
  }
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();

  res.json({
    ok: true,
    item: newItem,
    menu: db.menu,
    categories: db.categories,
    kpis: computeKpis()
  });
});

// ================= MENU DISH PHOTO UPLOAD (PHONE / PC -> HOSTINGER DISK — ADMIN ONLY) =================
app.post("/api/menu/addons-config", requireAdmin, (req, res) => {
  if (!db.config) db.config = {};
  db.config.enableDishAddons = req.body?.enableDishAddons !== false;
  saveKvKey("config", db.config);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, enableDishAddons: db.config.enableDishAddons });
});

app.post("/api/menu/upload-photo", requireAdmin, upload.single("photo"), (req, res) => {
  if (!req.file || !req.file.buffer) {
    return res.status(400).json({ ok: false, error: "Please choose an image file to upload." });
  }
  const mime = String(req.file.mimetype || "").toLowerCase();
  const extMap = { "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
  const ext = extMap[mime];
  if (!ext) {
    return res.status(400).json({ ok: false, error: "Only JPG, PNG, WEBP, or GIF dish photos are supported." });
  }

  const fileName = `dish-${Date.now()}-${Math.floor(100 + Math.random() * 899)}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_MENU_DIR, fileName), req.file.buffer);
  const imageUrl = `/uploads/menu/${fileName}`;

  const itemId = String(req.body?.itemId || "").trim();
  let updatedItem = null;
  if (itemId) {
    updatedItem = (db.menu || []).find((m) => m.id === itemId) || null;
    if (updatedItem) {
      updatedItem.imageUrl = imageUrl;
      saveDb(db);
    }
  }

  addAuditLog({
    action: "MENU_PHOTO_UPLOADED",
    status: "INFO",
    details: `Uploaded dish photo ${fileName}${itemId ? ` for ${itemId}` : ""}`,
    req
  });

  res.json({ ok: true, imageUrl, item: updatedItem });
});

// ================= MENU ITEM DELETION (CRUD — ADMIN ONLY) =================
app.delete("/api/menu/:itemId", requireAdmin, (req, res) => {
  const { itemId } = req.params;
  const initialLen = db.menu.length;
  db.menu = db.menu.filter((m) => m.id !== itemId);
  if (db.menu.length === initialLen) {
    return res.status(404).json({ ok: false, error: "Menu item not found." });
  }

  addAuditLog({ action: "MENU_DISH_DELETED", status: "INFO", details: `Deleted dish ${itemId}`, req });
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, deletedId: itemId, menu: db.menu, kpis: computeKpis() });
});

// ================= ORDER DELETION / CANCELLATION (AUTO-CANCELS BORZO & NOTIFIES CUSTOMER) =================
app.delete("/api/orders/:orderId", requireAdmin, async (req, res) => {
  const { orderId } = req.params;
  const order = db.orders.find((o) => o.orderId === orderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: "Order not found." });
  }

  order.status = "Cancelled";
  order.borzoScheduledAt = null;
  order.prepStartAt = null;
  delete order.pendingAddon;
  if (order.payment && order.payment.status !== "PAID" && order.payment.status !== "PAY_AT_COUNTER") {
    order.payment.status = "EXPIRED";
  }
  try {
    restoreInventoryForOrder(order, "Order Cancelled");
  } catch (_) {}

  let borzoCancelInfo = "";
  if (
    order.partner?.borzoOrderId &&
    !["CANCELLED_BY_OWNER", "DELIVERED"].includes(order.partner.bookingStatus)
  ) {
    try {
      await shiprocketService.cancelShiprocketOrder(order.partner.borzoOrderId);
      order.partner.bookingStatus = "CANCELLED_BY_OWNER";
      order.partner.name = "Shiprocket Cancelled";
      borzoCancelInfo = ` • Delivery #${order.partner.borzoOrderId} cancelled`;
    } catch (_) {}
  } else if (order.partner && order.partner.bookingStatus === "SCHEDULED") {
    order.partner.bookingStatus = "CANCELLED_BY_OWNER";
    order.partner.name = "Auto-Dispatch Cancelled";
  }

  addOwnerNotification({
    type: "ORDER_CANCELLED",
    orderId: order.orderId,
    title: `❌ Order #${order.orderId} Cancelled`,
    message: `Cancelled by ${req.authRole || "ADMIN"}${borzoCancelInfo}.`
  });

  addAuditLog({
    action: "ORDER_CANCELLED",
    status: "INFO",
    details: `Cancelled Order #${order.orderId}${borzoCancelInfo}`,
    req
  });

  if (order.customer?.phone) {
    await sendWhatsAppMessage(order.customer.phone, {
      type: "text",
      text: {
        body:
          `❌ *Order Cancelled (#${order.orderId})*\n` +
          `Namaskar ${order.customer.name || "Customer"}, your Gaav Curry order *#${order.orderId}* has been cancelled.` +
          (order.payment?.status === "PAID"
            ? `\n💳 Since ₹${order.total} was paid via UPI, please reply here if you need assistance with your refund.`
            : "")
      }
    });
  }

  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, orderId, status: "Cancelled", kpis: computeKpis() });
});

app.get("/api/orders/:orderId", (req, res) => {
  const { orderId } = req.params;
  const order = db.orders.find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });
  res.json({ ok: true, order });
});

// ================= CUSTOMER CRM DIRECTORY (CRUD) =================
let _custDirCacheList = null;
let _custDirCacheTs = 0;
let _custDirCacheOrderLen = -1;

function getCustomersDirectory() {
  const now = Date.now();
  const curLen = (db.orders || []).length;
  if (_custDirCacheList && curLen === _custDirCacheOrderLen && now - _custDirCacheTs < 3000) {
    return _custDirCacheList;
  }
  const customerMap = {};

  (db.orders || []).forEach((order) => {
    if (!order || !["Delivered", "Completed"].includes(order.status)) return;
    const rawPhone = order.customer?.phone || "";
    const cleanPhone = normalizePhone(rawPhone) || rawPhone;
    if (!cleanPhone) return;

    if (!customerMap[cleanPhone]) {
      customerMap[cleanPhone] = {
        phone: cleanPhone,
        name: order.customer?.name || "Customer",
        address: order.customer?.address || "",
        landmark: order.customer?.landmark || "",
        areaName: order.customer?.areaName || "",
        totalOrders: 0,
        totalSpend: 0,
        lastOrderDate: order.createdAt,
        tag: "Regular",
        notes: ""
      };
    }

    const c = customerMap[cleanPhone];
    c.totalOrders++;
    c.totalSpend += (Number(order.total) || 0);
    if (new Date(order.createdAt) > new Date(c.lastOrderDate)) {
      c.lastOrderDate = order.createdAt;
      c.address = order.customer?.address || c.address;
      c.landmark = order.customer?.landmark || c.landmark;
    }
  });

  (db.customers || []).forEach((cust) => {
    const clean = normalizePhone(cust.phone);
    if (customerMap[clean]) {
      Object.assign(customerMap[clean], cust);
    } else if (cust.manuallyAdded) {
      customerMap[clean] = cust;
    }
  });

  const result = Object.values(customerMap)
    .filter((c) => Number(c.totalOrders || 0) > 0 || c.manuallyAdded)
    .map((c) => {
      if (c.totalSpend >= 1000 || c.totalOrders >= 3) {
        c.tag = "⭐ VIP Customer";
      } else if (c.totalOrders > 0) {
        c.tag = "Regular";
      } else {
        c.tag = "Manual";
      }
      return c;
    })
    .sort((a, b) => b.totalSpend - a.totalSpend);
  _custDirCacheList = result;
  _custDirCacheTs = now;
  _custDirCacheOrderLen = curLen;
  return result;
}

function getCustomersDirectoryForRole(role = "ADMIN") {
  const list = getCustomersDirectory();
  if (role === "STAFF") {
    return list.map((c) => ({ ...c, totalSpend: null }));
  }
  return list;
}

app.get("/api/customers", (req, res) => {
  res.json({ ok: true, customers: getCustomersDirectoryForRole(req.authRole) });
});

app.post("/api/customers", (req, res) => {
  const { name, phone, address = "", landmark = "", notes = "", tag = "Regular" } = req.body;
  if (!phone || !name) {
    return res.status(400).json({ ok: false, error: "Name and phone are required." });
  }

  const cleanPhone = normalizePhone(phone);
  if (!db.customers) db.customers = [];

  const existingIdx = db.customers.findIndex((c) => normalizePhone(c.phone) === cleanPhone);
  const profile = { phone: cleanPhone, name: name.trim(), address: address.trim(), landmark: landmark.trim(), notes: notes.trim(), tag, manuallyAdded: true };

  if (existingIdx >= 0) {
    db.customers[existingIdx] = Object.assign(db.customers[existingIdx], profile);
  } else {
    db.customers.push(profile);
  }

  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, customer: profile, customers: getCustomersDirectoryForRole(req.authRole) });
});

app.put("/api/customers/:phone", (req, res) => {
  const { phone } = req.params;
  const cleanPhone = normalizePhone(phone);
  const { name, address, landmark, notes, tag } = req.body;

  if (!db.customers) db.customers = [];
  let cust = db.customers.find((c) => normalizePhone(c.phone) === cleanPhone);
  if (!cust) {
    cust = { phone: cleanPhone, name: name || "Customer", address: address || "", landmark: landmark || "", notes: notes || "", tag: tag || "Regular", manuallyAdded: true };
    db.customers.push(cust);
  } else {
    if (name) cust.name = name.trim();
    if (address !== undefined) cust.address = address.trim();
    if (landmark !== undefined) cust.landmark = landmark.trim();
    if (notes !== undefined) cust.notes = notes.trim();
    if (tag) cust.tag = tag;
  }

  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, customer: cust, customers: getCustomersDirectoryForRole(req.authRole) });
});

app.delete("/api/customers/:phone", requireAdmin, (req, res) => {
  const { phone } = req.params;
  const cleanPhone = normalizePhone(phone);
  if (db.customers) {
    db.customers = db.customers.filter((c) => normalizePhone(c.phone) !== cleanPhone);
    saveDb(db);
  }
  res.json({ ok: true, customers: getCustomersDirectoryForRole(req.authRole) });
});

// ================= DELIVERY AREAS & SLABS CRUD =================
app.get("/api/delivery-areas", (req, res) => {
  res.json({
    ok: true,
    areas: db.config.deliveryAreas || [],
    freeThreshold: db.config.freeDeliveryThreshold !== undefined ? db.config.freeDeliveryThreshold : 499,
    freeDeliveryEnabled: db.config.freeDeliveryEnabled !== false,
    freeDeliveryMaxKm: db.config.freeDeliveryMaxKm || 6,
    packingCharge: db.config.packingCharge !== undefined ? db.config.packingCharge : 20,
    packingChargeEnabled: db.config.packingChargeEnabled !== false,
    gstEnabled: !!db.config.gstEnabled,
    gstRate: db.config.gstRate !== undefined ? db.config.gstRate : 5,
    gstType: db.config.gstType || "EXCLUSIVE",
    gstNumber: db.config.gstNumber || "27ABBFP6763D1Z6",
    merchantUpiId: db.config.merchantUpiId || process.env.MERCHANT_UPI_ID || "paytmqr6vnxny@ptys",
    merchantPayeeName: db.config.merchantPayeeName || "Gaav Curry Chandivali",
    paymentMode: db.config.paymentMode || "AUTO"
  });
});

app.post("/api/delivery-areas", requireAdmin, (req, res) => {
  const { name, distanceKm = 3, charge = 30, slab = "0–3 km" } = req.body;
  if (!name) return res.status(400).json({ ok: false, error: "Area name is required." });
  const distNum = Number(distanceKm);
  const chargeNum = Number(charge);
  if (!Number.isFinite(distNum) || distNum < 0 || !Number.isFinite(chargeNum) || chargeNum < 0) {
    return res.status(400).json({ ok: false, error: "Distance and charge must be valid non-negative numbers." });
  }

  const id = name.toLowerCase().replace(/[^a-z0-9]/g, "_").slice(0, 20) + "_" + Math.floor(100 + Math.random() * 900);
  const newArea = { id, name: name.trim(), distanceKm: distNum, slab, charge: chargeNum };
  if (!db.config.deliveryAreas) db.config.deliveryAreas = [];
  db.config.deliveryAreas.push(newArea);
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, area: newArea, areas: db.config.deliveryAreas });
});

app.put("/api/delivery-areas/:id", requireAdmin, (req, res) => {
  const { id } = req.params;
  const area = (db.config.deliveryAreas || []).find((a) => a.id === id);
  if (!area) return res.status(404).json({ ok: false, error: "Area not found." });

  const { name, distanceKm, charge, slab } = req.body;
  if (distanceKm !== undefined && (!Number.isFinite(Number(distanceKm)) || Number(distanceKm) < 0)) {
    return res.status(400).json({ ok: false, error: "Distance must be a non-negative number." });
  }
  if (charge !== undefined && (!Number.isFinite(Number(charge)) || Number(charge) < 0)) {
    return res.status(400).json({ ok: false, error: "Charge must be a non-negative number." });
  }
  if (name) area.name = name.trim();
  if (distanceKm !== undefined) area.distanceKm = Number(distanceKm);
  if (charge !== undefined) area.charge = Number(charge);
  if (slab) area.slab = slab;

  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, area, areas: db.config.deliveryAreas });
});

app.delete("/api/delivery-areas/:id", requireAdmin, (req, res) => {
  const { id } = req.params;
  db.config.deliveryAreas = (db.config.deliveryAreas || []).filter((a) => a.id !== id);
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, areas: db.config.deliveryAreas });
});

// ================= DISCOUNTS & COUPONS CRUD =================
app.get("/api/coupons", (req, res) => {
  if (!db.config.coupons) {
    db.config.coupons = [
      { code: "GAAV50", discountType: "FLAT", discountValue: 50, minOrder: 350, active: true, description: "Flat ₹50 OFF on orders above ₹350" },
      { code: "MAHA10", discountType: "PERCENT", discountValue: 10, minOrder: 500, active: true, description: "10% OFF on Weekend Family Thali Orders" },
      { code: "FIRSTFREE", discountType: "FREE_ITEM", discountValue: 0, freeItem: "Konkani Solkadhi", freeDishId: "BV-01", minOrder: 250, active: true, description: "Free Konkani Solkadhi on 1st Order" }
    ];
    saveDb(db);
  }
  res.json({ ok: true, coupons: db.config.coupons });
});

function normalizeCouponPayload(body = {}, existing = {}) {
  const rawType = body.discountType !== undefined ? body.discountType : (existing.discountType || "FLAT");
  const numVal = body.discountValue !== undefined && body.discountValue !== "" && body.discountValue !== null
    ? Number(body.discountValue)
    : (existing.discountValue !== undefined ? Number(existing.discountValue) : 0);
  const rawFreeItem = body.freeItem !== undefined ? String(body.freeItem || "").trim() : String(existing.freeItem || "").trim();
  const rawFreeDishId = body.freeDishId !== undefined ? String(body.freeDishId || "").trim() : String(existing.freeDishId || "").trim();

  let discountType = rawType;
  let discountValue = isNaN(numVal) ? 0 : numVal;
  let freeItem = rawFreeItem;
  let freeDishId = rawFreeDishId;

  // If no money value is provided (0 or empty) or type is FREE_ITEM, use complimentary / free dish mode
  if (discountType === "FREE_ITEM" || discountValue <= 0) {
    discountType = "FREE_ITEM";
    discountValue = 0;
    if (!freeItem) {
      freeItem = "Any 1 Dish Free (Complimentary Menu)";
      freeDishId = freeDishId || "ANY_1_DISH";
    }
  }

  const minOrder = body.minOrder !== undefined && body.minOrder !== ""
    ? Number(body.minOrder) || 0
    : (existing.minOrder !== undefined ? Number(existing.minOrder) || 0 : 0);

  let description = body.description !== undefined ? String(body.description || "").trim() : String(existing.description || "").trim();
  if (!description) {
    if (discountType === "FREE_ITEM") {
      description = `Complimentary ${freeItem} on orders above ₹${minOrder}`;
    } else if (discountType === "PERCENT") {
      description = `${discountValue}% OFF on orders above ₹${minOrder}${freeItem ? ` + Free ${freeItem}` : ""}`;
    } else {
      description = `Flat ₹${discountValue} OFF on orders above ₹${minOrder}${freeItem ? ` + Free ${freeItem}` : ""}`;
    }
  }

  const active = body.active !== undefined ? !!body.active : (existing.active !== false);
  const firstOrderOnly =
    body.firstOrderOnly !== undefined ? !!body.firstOrderOnly : Boolean(existing.firstOrderOnly);
  const maxUsesPerCustomer =
    body.maxUsesPerCustomer !== undefined && body.maxUsesPerCustomer !== ""
      ? Math.max(0, Number(body.maxUsesPerCustomer) || 0)
      : Number(existing.maxUsesPerCustomer || 0);
  const maxTotalUses =
    body.maxTotalUses !== undefined && body.maxTotalUses !== ""
      ? Math.max(0, Number(body.maxTotalUses) || 0)
      : Number(existing.maxTotalUses || 0);
  const expiresAt =
    body.expiresAt !== undefined
      ? String(body.expiresAt || "").trim() || null
      : existing.expiresAt || null;

  return {
    discountType,
    discountValue,
    freeItem,
    freeDishId,
    minOrder,
    description,
    active,
    firstOrderOnly,
    maxUsesPerCustomer,
    maxTotalUses,
    expiresAt
  };
}

app.post("/api/coupons", requireAdmin, (req, res) => {
  const { code, originalCode } = req.body;
  if (!code) return res.status(400).json({ ok: false, error: "Coupon code is required." });

  if (!db.config.coupons) db.config.coupons = [];
  const cleanCode = String(code).toUpperCase().trim();
  const lookupCode = originalCode ? String(originalCode).toUpperCase().trim() : cleanCode;

  const existingIdx = db.config.coupons.findIndex((c) => c.code === lookupCode);
  const existing = existingIdx >= 0 ? db.config.coupons[existingIdx] : {};
  const normalized = normalizeCouponPayload(req.body, existing);

  const couponObj = {
    code: cleanCode,
    ...normalized
  };

  if (existingIdx >= 0) {
    db.config.coupons[existingIdx] = couponObj;
  } else {
    const dupIdx = db.config.coupons.findIndex((c) => c.code === cleanCode);
    if (dupIdx >= 0) {
      db.config.coupons[dupIdx] = couponObj;
    } else {
      db.config.coupons.push(couponObj);
    }
  }
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, coupon: couponObj, coupons: db.config.coupons });
});

app.patch("/api/coupons/:code", requireAdmin, (req, res) => {
  const { code } = req.params;
  if (!db.config.coupons) db.config.coupons = [];
  const idx = db.config.coupons.findIndex((c) => c.code === code.toUpperCase());
  if (idx === -1) return res.status(404).json({ ok: false, error: "Coupon not found." });

  const existing = db.config.coupons[idx];
  const newCode = req.body.code ? String(req.body.code).toUpperCase().trim() : existing.code;

  // If only toggling active status, preserve all existing fields
  if (Object.keys(req.body).length === 1 && req.body.active !== undefined) {
    existing.active = !!req.body.active;
  } else {
    const normalized = normalizeCouponPayload(req.body, existing);
    db.config.coupons[idx] = {
      code: newCode,
      ...normalized
    };
  }

  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, coupon: db.config.coupons[idx], coupons: db.config.coupons });
});

app.delete("/api/coupons/:code", requireAdmin, (req, res) => {
  const { code } = req.params;
  db.config.coupons = (db.config.coupons || []).filter((c) => c.code !== code.toUpperCase());
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, coupons: db.config.coupons });
});

// ================= AUTOMATION RULES & WORKFLOWS ENGINE =================
const DEFAULT_AUTOMATIONS = {
  autoBorzoDispatch: true,
  autoWhatsAppReceipt: true,
  autoTrackingWhatsApp: true,
  autoPostDeliveryReview: true,
  autoKitchenRushPause: true,
  rushOrderThreshold: 8,
  rushPauseDurationMins: 30,
  autoAbandonedCartReminder: true,
  abandonedCartDelayMins: 15,
  autoLoyaltyNudge: true,
  loyaltyNudgeDays: 7,
  autoThermalKotPrint: true,
  autoFishPriceMorningAlert: true,
  lowWalletAlert: true,
  lowWalletThreshold: 300
};

app.get("/api/automations", (req, res) => {
  if (!db.config.automations) {
    db.config.automations = { ...DEFAULT_AUTOMATIONS };
    saveDb(db);
  }
  const realAutoDispatches = (db.orders || []).filter(
    (o) => o?.partner && ["AUTO_ASSIGNED", "ORDER_CREATED_PENDING_RIDER", "DELIVERED"].includes(o.partner.bookingStatus)
  ).length;
  const realWaSent = (db.webhookLogs || []).filter((l) => String(l?.source || "").startsWith("OUTBOUND_WHATSAPP")).length;
  const realReviews = (db.orders || []).filter((o) => o?.feedback && o.feedback.rating).length;
  const realRushPauses = (db.ownerNotifications || []).filter((n) => n?.type === "RUSH_AUTO_PAUSE").length;
  const realCartRecov = (db.ownerNotifications || []).filter((n) => n?.type === "LOYALTY_REMINDER").length +
    Object.values(require("./services/whatsappBotEngine").sessions || {}).filter((s) => s?.abandonedReminderSent).length;

  res.json({
    ok: true,
    automations: {
      ...db.config.automations,
      borzoPrepDelayMins: Number(db.config.borzoPrepDelayMins ?? 15),
      preOrderWakeupLeadMins: Number(db.config.preOrderWakeupLeadMins ?? 60)
    },
    stats: {
      autoDispatchesTriggered: realAutoDispatches,
      whatsAppAlertsSent: realWaSent,
      reviewsCollected: realReviews,
      rushPausesTriggered: realRushPauses,
      abandonedCartsRecovered: realCartRecov
    }
  });
});

// ================= ADMIN META WHATSAPP TEMPLATE BROADCAST (WORKS OUTSIDE 24-HOUR WINDOW) =================
app.post("/api/marketing/broadcast-template", requireAdmin, async (req, res) => {
  const {
    templateName = "",
    languageCode = "en",
    segment = "VIP",
    customPhones = "",
    bodyParams = []
  } = req.body || {};

  if (db.config?.disableAllTemplates !== false) {
    return res.status(400).json({
      ok: false,
      error: "All WhatsApp templates are currently paused."
    });
  }

  const cleanTpl = String(templateName || "").trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
  if (!cleanTpl) {
    return res.status(400).json({
      ok: false,
      error: "Approved Meta Template Name (e.g. gaavcurry_weekend_special) is required."
    });
  }

  let recipients = [];
  if (segment === "CUSTOM") {
    recipients = String(customPhones || "")
      .split(/[\s,;]+/)
      .map((p) => normalizePhone(p))
      .filter((p) => p.length >= 10)
      .map((phone) => ({ phone, name: "Customer" }));
  } else {
    const dir = getCustomersDirectory();
    recipients = dir.filter((c) => {
      if (!c.phone || String(c.phone).replace(/\D/g, "").length < 10) return false;
      if (c.notes && String(c.notes).toLowerCase().includes("opt-out")) return false;
      if (segment === "VIP") return String(c.tag || "").includes("VIP") || (c.totalOrders || 0) >= 3;
      if (segment === "REPEAT") return (c.totalOrders || 0) >= 2;
      if (segment === "ORDERED") return (c.totalOrders || 0) >= 1;
      return true; // ALL
    });
  }

  // Deduplicate by normalized phone & cap batch at 100 per click for Meta rate safety
  const uniqueMap = new Map();
  recipients.forEach((r) => {
    const ph = normalizePhone(r.phone);
    if (ph && !uniqueMap.has(ph)) uniqueMap.set(ph, r.name || "Customer");
  });
  const targets = Array.from(uniqueMap.entries()).slice(0, 100);

  if (targets.length === 0) {
    return res.status(400).json({ ok: false, error: "No matching customer phone numbers found for selected segment." });
  }

  let sentCount = 0;
  let failedCount = 0;

  for (const [phone, custName] of targets) {
    const firstName = custName && custName !== "WhatsApp Customer" && custName !== "Customer"
      ? String(custName).trim().split(/\s+/)[0]
      : "Friend";
    const resolvedParams = Array.isArray(bodyParams)
      ? bodyParams.map((p) => String(p || "").replace(/\{\{name\}\}/gi, firstName).trim())
      : [];

    const components = [];
    const isLaunchTpl = cleanTpl === "gaavcurry_whatsapp_ordering_v2" || cleanTpl === "gaavcurry_whatsapp_ordering_en";
    if (isLaunchTpl && resolvedParams.length === 0) {
      resolvedParams.push(firstName);
    }
    if (resolvedParams.length > 0) {
      components.push({
        type: "body",
        parameters: resolvedParams.map((txt) => ({ type: "text", text: txt || "Friend" }))
      });
    }
    if (isLaunchTpl || req.body?.includePersonalizedOrderUrl === true) {
      const custKey = computeCustomerAccessKey(phone, db, saveDb);
      components.push({
        type: "button",
        sub_type: "url",
        index: "0",
        parameters: [{ type: "text", text: `?phone=${encodeURIComponent(phone)}&k=${encodeURIComponent(custKey)}` }]
      });
    }

    const tplPayload = {
      type: "template",
      template: {
        name: cleanTpl,
        language: { code: String(languageCode || "en").trim() },
        ...(components.length > 0 ? { components } : {})
      }
    };

    const sendRes = await sendWhatsAppMessage(phone, tplPayload, {
      senderLabel: "📢 Broadcast Campaign"
    });
    if (sendRes.ok) sentCount++;
    else failedCount++;
  }

  addAuditLog({
    action: "WHATSAPP_TEMPLATE_BROADCAST",
    status: "SUCCESS",
    details: `Template '${cleanTpl}' (${segment}) -> Sent: ${sentCount}, Failed: ${failedCount}`,
    req
  });

  addOwnerNotification({
    type: "MARKETING_BROADCAST",
    title: `📢 Campaign '${cleanTpl}' Dispatched (${sentCount}/${targets.length})`,
    message: `Segment: ${segment} • Delivered/Queued: ${sentCount} • Failed: ${failedCount}`
  });

  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({
    ok: true,
    templateName: cleanTpl,
    segment,
    targetedCount: targets.length,
    sentCount,
    failedCount
  });
});

app.post("/api/automations", requireAdmin, (req, res) => {
  if (!db.config.automations) db.config.automations = { ...DEFAULT_AUTOMATIONS };
  if (req.body.borzoPrepDelayMins !== undefined) {
    db.config.borzoPrepDelayMins = Math.max(1, Math.min(90, Number(req.body.borzoPrepDelayMins) || 15));
  }
  if (req.body.preOrderWakeupLeadMins !== undefined) {
    db.config.preOrderWakeupLeadMins = Math.max(15, Math.min(180, Number(req.body.preOrderWakeupLeadMins) || 60));
  }
  Object.assign(db.config.automations, req.body);
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({
    ok: true,
    automations: {
      ...db.config.automations,
      borzoPrepDelayMins: Number(db.config.borzoPrepDelayMins ?? 15),
      preOrderWakeupLeadMins: Number(db.config.preOrderWakeupLeadMins ?? 60)
    }
  });
});

app.post("/api/automations/test/:rule", requireAdmin, async (req, res) => {
  const { rule } = req.params;
  let testMessage = "";
  if (rule === "autoBorzoDispatch") {
    testMessage = "🛵 [Automated] Order confirmed! Borzo API live motorbike dispatch signal triggered.";
  } else if (rule === "autoWhatsAppReceipt") {
    testMessage = "📲 [Automated] Customer WhatsApp bill & order confirmation dispatched.";
  } else if (rule === "autoTrackingWhatsApp") {
    testMessage = "📍 [Automated] Live Borzo tracking GPS link & Doorstep OTP dispatched.";
  } else if (rule === "autoPostDeliveryReview") {
    testMessage = "⭐ [Automated] Post-delivery feedback prompt dispatched to customer.";
  } else if (rule === "autoKitchenRushPause") {
    testMessage = "⏳ [Automated] Rush detected (8+ orders). Kitchen paused for 30 mins.";
  } else if (rule === "autoAbandonedCartReminder") {
    testMessage = "🛒 [Automated] Abandoned cart recovery WhatsApp message dispatched.";
  } else if (rule === "autoLoyaltyNudge") {
    testMessage = "🎂 [Automated] Loyalty re-order weekend voucher dispatched.";
  } else if (rule === "autoFishPriceMorningAlert") {
    testMessage = "🐟 [Automated] Morning 9:00 AM daily fish market price prompt dispatched.";
  } else if (rule === "lowWalletAlert") {
    testMessage = "⚠️ [Automated] Borzo courier wallet is low (< ₹300). Top up reminder triggered.";
  } else {
    testMessage = `⚡ [Automated] Automation rule '${rule}' executed successfully.`;
  }

  addOwnerNotification({
    type: "AUTOMATION_TEST",
    title: `⚡ Automation Fired: ${rule}`,
    message: testMessage
  });

  res.json({ ok: true, rule, message: testMessage });
});

app.get("/api/menu/export-excel", requireAdmin, (req, res) => {
  const rows = db.menu.map((item) => ({
    ID: item.id,
    Name: item.name,
    Marathi: item.marathi || "",
    Category: item.category,
    Type: item.isVeg ? "Veg" : "Non-Veg",
    Price: item.price,
    Quantity: item.quantity || "1 Portion",
    Description: item.description || "",
    Badge: item.badge || "",
    InStock: item.inStock ? "YES" : "NO",
    IsThali: item.isThali ? "YES" : "NO",
    IsAPS_DailyPrice: item.isAPS ? "YES" : "NO",
    IsSeasonal_PreOrder: item.isSeasonal ? "YES" : "NO"
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Gaav_Curry_Menu");

  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
  res.setHeader("Content-Disposition", 'attachment; filename="Gaav_Curry_Chandivali_Menu.xlsx"');
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.send(buffer);
});

app.post("/api/menu/import-excel", requireAdmin, upload.single("file"), (req, res) => {
  try {
    let rows = [];
    if (req.file) {
      const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
      const firstSheet = workbook.SheetNames[0];
      rows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheet]);
    } else if (Array.isArray(req.body.rows)) {
      rows = req.body.rows;
    } else {
      return res.status(400).json({ ok: false, error: "No Excel/CSV file provided." });
    }

    let importedCount = 0;
    let updatedCount = 0;

    rows.forEach((row, idx) => {
      const name = String(row.Name || row.name || row["Item Name"] || row.Dish || "").trim();
      if (!name) return;

      const explicitId = String(row.ID || row.id || "").trim();
      const id = explicitId || `XL-${Date.now().toString(36)}-${idx}`;
      const category = String(row.Category || row.category || "Veg Main").trim();
      const typeStr = String(row.Type || row.VegNonVeg || row.isVeg || "Veg").toLowerCase();
      const isVeg = !typeStr.includes("non") && typeStr !== "false" && typeStr !== "no";
      const rawPrice = row.Price ?? row.price ?? row.Rate;
      const parsedPrice = rawPrice !== undefined && rawPrice !== null && String(rawPrice).trim() !== ""
        ? Number(String(rawPrice).replace(/[^\d.]/g, ""))
        : NaN;
      const price = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 150;
      const marathi = String(row.Marathi || row.marathi || "").trim();
      const quantity = String(row.Quantity || row.quantity || row.Portion || row.portion || "1 Portion").trim();
      const description = String(row.Description || row.description || "").trim();
      const badge = String(row.Badge || row.badge || "").trim();
      const inStockStr = String(row.InStock ?? row.inStock ?? "YES").toUpperCase();
      const inStock = inStockStr !== "NO" && inStockStr !== "FALSE" && inStockStr !== "0";
      const isThali =
        String(row.IsThali || "").toUpperCase() === "YES" || category.toLowerCase().includes("thali");
      const isAPS =
        String(row.IsAPS_DailyPrice || row.IsAPS || "").toUpperCase() === "YES" ||
        name.toUpperCase().includes("APS");
      const isSeasonal =
        String(row.IsSeasonal_PreOrder || row.IsSeasonal || "").toUpperCase() === "YES" ||
        badge.toLowerCase().includes("seasonal");

      if (!db.categories.includes(category)) {
        db.categories.push(category);
      }

      const existing = db.menu.find(
        (m) => (explicitId && m.id === explicitId) || m.name.toLowerCase() === name.toLowerCase()
      );

      if (existing) {
        existing.name = name;
        existing.category = category;
        existing.isVeg = isVeg;
        existing.price = price;
        if (marathi) existing.marathi = marathi;
        if (quantity) existing.quantity = quantity;
        if (description) existing.description = description;
        if (badge) existing.badge = badge;
        existing.inStock = inStock;
        existing.isThali = isThali;
        existing.isAPS = isAPS;
        existing.isSeasonal = isSeasonal;
        updatedCount++;
      } else {
        db.menu.push({
          id,
          name,
          marathi,
          category,
          isVeg,
          price,
          quantity: quantity || "1 Portion",
          description: description || `${name} — freshly prepared at Gaav Curry Chandivali`,
          badge,
          inStock,
          isThali,
          thaliType: isVeg ? "veg" : "nonveg",
          isAPS,
          isSeasonal,
          imagePlaceholder: isVeg ? "🥘" : "🍗"
        });
        importedCount++;
      }
    });

    addOwnerNotification({
      type: "EXCEL_IMPORT",
      title: `📊 Excel Menu Imported (${importedCount} added, ${updatedCount} updated)`,
      message: `Total active menu size is now ${db.menu.length} items across ${db.categories.length - 1} categories.`
    });

    saveDb(db);
    res.json({
      ok: true,
      importedCount,
      updatedCount,
      totalMenuCount: db.menu.length,
      menu: db.menu,
      categories: db.categories,
      kpis: computeKpis()
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: "Failed to parse Excel file: " + err.message });
  }
});

// ================= 6. PRODUCTION WEBHOOKS (META WHATSAPP CLOUD API / BSP, RAZORPAY, PORTER) =================

// Meta WhatsApp Cloud API Verification Challenge (Zero Token Hints Exposed)
app.get("/api/webhooks/whatsapp", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  const expectedToken = String(process.env.WHATSAPP_VERIFY_TOKEN || "").trim();

  if (mode === "subscribe") {
    if (!expectedToken) {
      return res.status(503).json({ ok: false, error: "WhatsApp API is not set up (verify token missing)" });
    }
    if (token && timingSafeEqualStr(String(token), expectedToken)) {
      return res.status(200).send(String(challenge || ""));
    }
    return res.status(403).json({ ok: false, error: "Invalid webhook verify token" });
  }
  res.status(200).json({ ok: true, status: "Webhook Active" });
});

// Meta WhatsApp Cloud API / BSP Incoming Message Webhook
app.post("/api/webhooks/whatsapp", async (req, res) => {
  const body = req.body || {};

  try {
    // 1. Verify Meta X-Hub-Signature-256 against WHATSAPP_APP_SECRET / META_APP_SECRET (unless authenticated Owner/Staff test)
    const hasDashboardAuth = !!getValidSession(extractOwnerToken(req));
    const metaSig = verifyMetaWebhookSignature(req.rawBody || "", req.headers["x-hub-signature-256"]);
    if (!metaSig.verified && !hasDashboardAuth) {
      return res.status(401).json({ ok: false, error: "Invalid Meta webhook signature" });
    }

    const val = body?.entry?.[0]?.changes?.[0]?.value;

    // 2. Block unauthenticated raw simulator JSON (only real Meta payloads or logged-in Admin/Staff allowed)
    if (!val && (body.from || body.text || body.buttonId)) {
      if (!hasDashboardAuth) {
        return res.status(401).json({ ok: false, error: "Authentication required for simulated webhook payloads." });
      }
    }

    // Handle WhatsApp Business App Coexistence outbound message echoes (smb_message_echoes)
    const echoMsg = val?.message_echoes?.[0];
    if (echoMsg && echoMsg.to) {
      const echoText =
        echoMsg?.text?.body ||
        echoMsg?.interactive?.body?.text ||
        (echoMsg.type ? `[Sent ${echoMsg.type} from WhatsApp App]` : "");
      if (echoText) {
        logChatMessage({
          phone: echoMsg.to,
          direction: "outgoing",
          sender: "📱 Owner (WhatsApp App)",
          text: echoText,
          wamid: echoMsg.id || null
        });
      }
      return res.status(200).send("ECHO_LOGGED");
    }

    // Ignore delivery / read status receipts (do not reply to receipts)
    if (val?.statuses) {
      return res.status(200).send("STATUS_RECEIVED");
    }

    const msg = val?.messages?.[0];
    if (!msg && !body.text && !body.buttonId && !body.from) {
      return res.status(200).send("EVENT_RECEIVED");
    }

    let fromPhone = body.from || "919876543210";
    let text = (body.text || "").trim();
    let buttonId = (body.buttonId || "").trim();
    let customerProfileName = body.customerName || "";
    let location = body.location || null;
    let incomingMediaObj = null;

    if (val?.contacts?.[0]?.profile?.name) {
      customerProfileName = val.contacts[0].profile.name;
    }
    if (msg) {
      fromPhone = msg.from;
      text = msg?.text?.body || msg?.interactive?.button_reply?.title || msg?.interactive?.list_reply?.title || "";
      buttonId = msg?.interactive?.button_reply?.id || msg?.interactive?.list_reply?.id || "";
      if (msg.type === "location" && msg.location) {
        location = {
          latitude: msg.location.latitude,
          longitude: msg.location.longitude,
          name: msg.location.name || "",
          address: msg.location.address || ""
        };
        text = msg.location.address || msg.location.name || "WhatsApp Location Pin";
      } else if (["image", "document", "audio", "voice"].includes(msg.type) && msg[msg.type]) {
        const mInfo = msg[msg.type];
        incomingMediaObj = {
          kind: msg.type,
          mediaId: mInfo.id || "",
          mimeType: mInfo.mime_type || "",
          caption: (mInfo.caption || "").trim(),
          filename: mInfo.filename || ""
        };
      }
    }

    let mediaAlreadyDeduped = false;
    // Handle incoming WhatsApp Media (e.g., GPay/PhonePe Payment Screenshot, Document, or Voice Note)
    if (incomingMediaObj) {
      const incomingWamid = msg?.id || body?.wamid || null;
      if (incomingWamid && hasProcessedWamid(incomingWamid)) {
        return res.status(200).json({ ok: true, duplicateIgnored: true, wamid: incomingWamid });
      }
      if (incomingWamid) {
        markProcessedWamid(incomingWamid);
        mediaAlreadyDeduped = true;
      }

      let savedMediaUrl = "";
      const waToken = process.env.WHATSAPP_ACCESS_TOKEN;
      const apiVer = process.env.WHATSAPP_API_VERSION || "v21.0";
      if (
        incomingMediaObj.mediaId &&
        waToken &&
        !waToken.includes("your_meta_cloud_api") &&
        (incomingMediaObj.kind === "image" || incomingMediaObj.kind === "document")
      ) {
        try {
          const metaLookup = await fetch(`https://graph.facebook.com/${apiVer}/${encodeURIComponent(incomingMediaObj.mediaId)}`, {
            headers: { Authorization: `Bearer ${waToken}` }
          });
          const metaJson = await metaLookup.json();
          if (metaLookup.ok && metaJson.url) {
            const binResp = await fetch(metaJson.url, { headers: { Authorization: `Bearer ${waToken}` } });
            if (binResp.ok) {
              const arrBuf = await binResp.arrayBuffer();
              const buf = Buffer.from(arrBuf);
              if (buf.length > 0 && buf.length <= 6 * 1024 * 1024) {
                const mimeLow = String(incomingMediaObj.mimeType || "").toLowerCase();
                const ext = mimeLow.includes("png")
                  ? "png"
                  : mimeLow.includes("webp")
                  ? "webp"
                  : mimeLow.includes("pdf")
                  ? "pdf"
                  : "jpg";
                const fname = `wa-${normalizePhone(fromPhone)}-${Date.now()}.${ext}`;
                fs.writeFileSync(path.join(UPLOADS_PROOFS_DIR, fname), buf);
                savedMediaUrl = `/uploads/proofs/${fname}`;
              }
            }
          }
        } catch (mErr) {
          console.error("Failed to download Meta media:", mErr.message);
        }
      }

      const cleanSender = normalizePhone(fromPhone);
      const pendingOrder = (db.orders || []).find((o) => {
        if (!o || o.status !== "Payment Pending") return false;
        if (normalizePhone(o.customer?.phone) !== cleanSender) return false;
        const ageHours = (Date.now() - new Date(o.createdAt || 0).getTime()) / (3600 * 1000);
        return ageHours <= 6;
      });

      const mediaLabel =
        incomingMediaObj.kind === "image"
          ? "📷 Photo / Screenshot"
          : incomingMediaObj.kind === "document"
          ? `📄 Document (${incomingMediaObj.filename || "File"})`
          : "🎤 Voice Message";
      const chatText =
        `[${mediaLabel}]${savedMediaUrl ? ` ${savedMediaUrl}` : ""}` +
        (incomingMediaObj.caption ? `\nCaption: ${incomingMediaObj.caption}` : "");

      logChatMessage({
        phone: fromPhone,
        name: customerProfileName || "WhatsApp Customer",
        direction: "incoming",
        text: chatText,
        orderId: pendingOrder ? pendingOrder.orderId : null,
        wamid: incomingWamid
      });

      // Manual payment screenshot auto-claim intentionally removed — all online payments are verified automatically via Cashfree.

      // Otherwise if image had a text caption, process caption; else notify Dashboard CRM
      if (!incomingMediaObj.caption) {
        addOwnerNotification({
          type: "TALK_TO_OWNER",
          phone: cleanSender,
          title: `📷 Customer Sent ${mediaLabel} (+${cleanSender})`,
          message: `${customerProfileName || "Customer"} sent a ${incomingMediaObj.kind} on WhatsApp. Open WhatsApp CRM to view & reply.`
        });
        return res.status(200).json({ ok: true, mediaHandled: true });
      }
      text = incomingMediaObj.caption;
    }

    if (!text && !buttonId && !location) {
      return res.status(200).send("NO_TEXT");
    }

    // 3. Deduplicate retried Meta WhatsApp webhook deliveries by wamid
    const incomingWamid = msg?.id || body?.wamid || null;
    if (!mediaAlreadyDeduped && incomingWamid && hasProcessedWamid(incomingWamid)) {
      return res.status(200).json({
        ok: true,
        duplicateIgnored: true,
        wamid: incomingWamid
      });
    }
    if (!mediaAlreadyDeduped && incomingWamid) {
      markProcessedWamid(incomingWamid);
    }

    logChatMessage({
      phone: fromPhone,
      name: customerProfileName || "WhatsApp Customer",
      direction: "incoming",
      text: text || buttonId || "Shared Location Pin",
      wamid: msg?.id || null
    });

    const result = await handleIncomingWhatsAppMessage({
      fromPhone,
      text,
      buttonId,
      customerProfileName,
      location
    });

    return res.status(200).json({
      ok: true,
      sessionStep: result?.session?.step,
      cartCount: result?.session?.cart?.length,
      orderCreated: result?.order ? result.order.orderId : null,
      replyPayload: result?.reply
    });
  } catch (err) {
    console.error("Error processing WhatsApp webhook:", err);
    return res.status(200).json({ ok: false, error: err.message });
  }
});

// Cashfree Payment Gateway Webhook (PAYMENT_SUCCESS_WEBHOOK — HMAC + Live REST Verification)
app.get("/api/webhooks/cashfree", (req, res) => {
  res.json({ ok: true, service: "Gaav Curry Cashfree Webhook Ready" });
});

app.post("/api/webhooks/cashfree", async (req, res) => {
  const body = req.body || {};
  const sigHeader = req.headers["x-webhook-signature"];
  const tsHeader = req.headers["x-webhook-timestamp"];
  const sigCheck = verifyCashfreeWebhookSignature(req.rawBody || "", sigHeader, tsHeader);
  const hasDashboardAuth = !!getValidSession(extractOwnerToken(req));

  // Cashfree Dashboard "Test" button sometimes sends an unsigned or signed ping
  const isCashfreeTestPing =
    body?.type === "WEBHOOK_TEST" ||
    Boolean(body?.data?.test_object) ||
    (!sigHeader && !tsHeader && Object.keys(body).length === 0);

  if (isCashfreeTestPing) {
    return res.json({ ok: true, testPing: true, message: "Cashfree webhook test endpoint active!" });
  }

  if (!sigCheck.verified && !hasDashboardAuth) {
    return res.status(401).json({ ok: false, error: "Invalid Cashfree webhook signature" });
  }

  const cfOrderId =
    body?.data?.order?.order_id ||
    body?.order?.order_id ||
    body?.cfOrderId ||
    "";
  const rawOrderId =
    body?.data?.order?.order_tags?.gaavcurry_order_id ||
    body?.orderId ||
    String(cfOrderId).split("_")[0] ||
    "";

  if (!rawOrderId) {
    if (sigCheck.verified) {
      return res.json({ ok: true, acknowledged: true, type: body?.type || "PING" });
    }
    return res.status(400).json({ ok: false, error: "Missing order identifier in Cashfree webhook." });
  }

  const order = (db.orders || []).find((o) => o.orderId === rawOrderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: "Matching Gaav Curry order not found." });
  }

  const payStatus = String(body?.data?.payment?.payment_status || body?.payment_status || "").toUpperCase();
  const paidAmt = Number(body?.data?.payment?.payment_amount ?? body?.data?.order?.order_amount ?? 0);
  const notCancelled = !["Cancelled", "Rejected"].includes(order.status) && order.payment?.status !== "EXPIRED";
  if ((payStatus === "SUCCESS" || payStatus === "PAID") && notCancelled && paidAmt >= Number(order.total || 0)) {
    if (order.payment?.status !== "PAID") {
      if (!order.payment) order.payment = { method: "UPI" };
      order.payment.utr = body?.data?.payment?.bank_reference || `CF_${cfOrderId || Date.now()}`;
      order.payment.provider = "Cashfree PG (Auto-Webhook)";
      await approveOrderUpiPayment(order.orderId, "Cashfree Webhook");
    }
  }

  addWebhookLog({
    source: "CASHFREE_WEBHOOK",
    event: body?.type || "PAYMENT_SUCCESS_WEBHOOK",
    payload: body,
    response: { ok: true, orderId: order.orderId }
  });
  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, orderId: order.orderId });
});

// Razorpay Payment Webhook (payment_link.paid / payment.captured — Strict Verification)
app.post("/api/webhooks/razorpay", async (req, res) => {
  const body = req.body || {};
  const sigHeader = req.headers["x-razorpay-signature"];
  const sigCheck = verifyRazorpaySignature(req.rawBody || JSON.stringify(body), sigHeader);

  if (!sigCheck.verified) {
    return res.status(401).json({ ok: false, error: "Invalid Razorpay signature" });
  }

  // Never fall back to db.orders[0]! Require explicit matching orderId
  const orderId =
    body.orderId ||
    body?.payload?.payment_link?.entity?.reference_id ||
    body?.payload?.payment?.entity?.notes?.orderId ||
    null;

  if (!orderId) {
    return res.status(400).json({ ok: false, error: "Missing orderId in Razorpay webhook payload." });
  }

  const order = db.orders.find((o) => o.orderId === orderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: "Matching order not found." });
  }

  // If RAZORPAY_WEBHOOK_SECRET is not set in .env, prevent external spoofing by requiring EITHER:
  // (a) Authenticated Owner/Staff Dashboard session (for manual test), OR
  // (b) Live Razorpay REST API verification confirming the payment link is genuinely PAID!
  if (sigCheck.mode === "SIMULATION_NO_SECRET_SET") {
    const hasDashboardAuth = !!getValidSession(extractOwnerToken(req));
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    const isLiveRzp = keyId && keySecret && !keyId.includes("your_key_id");

    if (!hasDashboardAuth && isLiveRzp) {
      const linkId = order.payment?.razorpayLinkId;
      if (!linkId || linkId.startsWith("plink_GaaV_") || linkId.startsWith("plink_fallback_")) {
        return res.status(401).json({ ok: false, error: "Unverified Razorpay webhook rejected." });
      }
      try {
        const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
        const verifyResp = await fetch(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(linkId)}`, {
          headers: { Authorization: `Basic ${auth}` }
        });
        const linkData = await verifyResp.json();
        if (!verifyResp.ok || linkData.status !== "paid") {
          return res.status(401).json({ ok: false, error: "Razorpay API confirmed link is NOT paid." });
        }
      } catch (err) {
        return res.status(502).json({ ok: false, error: "Failed to verify payment with Razorpay API." });
      }
    } else if (!hasDashboardAuth && !isLiveRzp) {
      return res.status(401).json({ ok: false, error: "Authentication required for simulated payment webhook." });
    }
  }

  const paymentId = body.razorpayPaymentId || body?.payload?.payment?.entity?.id || "pay_Rzp" + Date.now();
  if (order && order.payment.status !== "PAID") {
    order.payment.status = "PAID";
    order.payment.razorpayPaymentId = paymentId;

    // Schedule Borzo (15m after payment for LIVE orders, or 1hr-prior kitchen wakeup + timed Borzo for Slot orders)
    if (!order.partner || order.partner.bookingStatus === "PENDING") {
      scheduleOrderAfterPayment(order);
    }

    const invoiceUrl = getInvoiceUrl(order.orderId);
    const totalItemQty = (order.items || []).reduce((sum, i) => sum + (Number(i.qty) || 1), 0);
    const prepDelayMins = Number(order.prepDelayMins ?? (totalItemQty > 5 ? 20 : 10));
    const borzoTimeStr = order.borzoScheduledAt ? formatTimeIST(order.borzoScheduledAt) : `in ${prepDelayMins} mins`;
    const itemSummary = (order.items || []).map((i) => `${i.name} x${i.qty}`).join(", ");

    addOwnerNotification({
      type: "PAYMENT_CONFIRMED",
      orderId: order.orderId,
      title: `💳 PAID ₹${order.total} • #${order.orderId} (${order.deliverySlot})`,
      message:
        order.orderType === "PRE_ORDER" && order.status === "Scheduled"
          ? `Slot Order Scheduled! Kitchen wakeup at ${formatTimeIST(order.prepStartAt)} • Rider auto-books at ${borzoTimeStr}`
          : `Start Cooking Now! Rider auto-books at ${borzoTimeStr} (${prepDelayMins}m prep • ${totalItemQty} items)`
    });

    // Notify customer on WhatsApp that payment is verified & share accurate prep/dispatch timeline
    const custTimelineMsg =
      order.orderType === "PRE_ORDER" && order.status === "Scheduled"
        ? `📅 *Scheduled Slot:* ${order.deliverySlot}\n⏰ *Kitchen Prep Starts:* ${formatTimeIST(order.prepStartAt)} (1 hr before slot)\n🛵 *Express Rider Auto-Dispatch:* ${borzoTimeStr}`
        : order.orderType === "PRE_ORDER"
          ? `📅 *Delivery Slot:* ${order.deliverySlot}\n👨‍🍳 *Kitchen Status:* Cooking Fresh Now for Your Slot!\n🛵 *Express Rider Auto-Books:* ${borzoTimeStr}`
          : `👨‍🍳 *Kitchen Status:* Cooking Fresh Meal Now!\n🛵 *Express Rider Auto-Books:* ${borzoTimeStr} (in ~${prepDelayMins} mins once packed)`;

    await sendWhatsAppMessage(order.customer.phone, {
      type: "text",
      text: {
        body:
          `✅ *Payment Received! Order #${order.orderId} Confirmed*\n` +
          `────────────────────────\n` +
          `• Amount Paid: *₹${order.total}* (Ref: ${paymentId})\n` +
          `• Deliver To: ${order.customer.address}\n` +
          (order.otp ? `• Borzo OTP: *${order.otp}*\n` : "") +
          `────────────────────────\n` +
          `${custTimelineMsg}\n\n` +
          `🧾 *Tax Invoice:* ${invoiceUrl}\n` +
          `📲 Live Borzo GPS tracking link will be shared automatically upon rider assignment! 🙏`
      }
    });
  }

  const response = {
    ok: true,
    signatureVerification: sigCheck.mode,
    orderId: order ? order.orderId : orderId,
    paymentId,
    status: "PAYMENT_VERIFIED_SENT_TO_KITCHEN_AND_PORTER"
  };

  addWebhookLog({
    source: "RAZORPAY_WEBHOOK",
    event: body.event || "payment_link.paid",
    payload: body,
    response
  });

  saveDb(db);
  res.json(response);
});

// ================= 7. BORZO BUSINESS API ENDPOINTS & LIVE WEBHOOK =================

app.get("/api/integrations/borzo/test", requireAdmin, (req, res) => {
  res.status(410).json({ ok: false, error: "Borzo integration has been removed. Only Shiprocket Quick is active." });
});

app.post("/api/integrations/borzo/test", requireAdmin, (req, res) => {
  res.status(410).json({ ok: false, error: "Borzo integration has been removed. Only Shiprocket Quick is active." });
});

app.post("/api/integrations/borzo/calculate", (req, res) => {
  res.status(410).json({ ok: false, error: "Borzo integration has been removed. Only Shiprocket Quick is active." });
});

// Shiprocket Quick Delivery Cancellation Endpoint
app.post("/api/orders/:orderId/cancel-delivery", requireAdmin, async (req, res) => {
  const { orderId } = req.params;
  const order = db.orders.find((o) => o.orderId === orderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: "Order not found" });
  }

  const shiprocketOrderId = order.partner?.borzoOrderId;
  const result = shiprocketOrderId
    ? await shiprocketService.cancelShiprocketOrder(shiprocketOrderId)
    : { ok: true, skipped: true };

  if (order.partner) {
    order.partner.bookingStatus = "CANCELLED_BY_OWNER";
  }

  addOwnerNotification({
    type: "DELIVERY_CANCELLED",
    orderId,
    title: `🛑 Shiprocket Delivery Cancelled for ${orderId}`,
    message: `Delivery booking (#${shiprocketOrderId || "Manual"}) was cancelled.`
  });

  saveDb(db);
  if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  res.json({ ok: true, result, orderId });
});

app.post("/api/webhooks/borzo", (req, res) => {
  return res.status(410).json({ ok: false, error: "Borzo integration has been removed. Use Shiprocket Quick webhook." });
});

// Legacy placeholder removed below:
if (false) app.post("/api/webhooks/borzo_disabled", async (req, res) => {
  const body = req.body || {};
  const callbackSecret = process.env.BORZO_WEBHOOK_SECRET;
  if (callbackSecret) {
    const sig = req.headers["x-dv-signature"] || "";
    const expected = crypto.createHmac("sha256", callbackSecret).update(req.rawBody || "").digest("hex");
    if (!sig || !timingSafeEqualStr(String(sig), expected)) {
      return res.status(401).json({ ok: false, error: "Invalid Borzo webhook signature" });
    }
  }

  const clientOrderId = body.client_order_id || body.order?.client_order_id || body.orderId || null;
  const borzoOrderId = body.order_id || body.order?.order_id || null;

  if (!clientOrderId && !borzoOrderId) {
    return res.status(400).json({ ok: false, error: "Missing order identifier in Borzo webhook." });
  }

  // Require real borzoOrderId match unless caller is authenticated Dashboard user
  const hasDashboardAuth = !!getValidSession(extractOwnerToken(req));
  let order = null;
  if (borzoOrderId) {
    order = db.orders.find(
      (o) => o.partner && o.partner.borzoOrderId && String(o.partner.borzoOrderId) === String(borzoOrderId)
    );
  }
  if (!order && clientOrderId && hasDashboardAuth) {
    order = db.orders.find((o) => o.orderId === clientOrderId);
  }
  if (!order) {
    return res.status(200).json({ is_successful: true, ignored: true, reason: "NO_MATCHING_BORZO_ORDER" });
  }

  const rawStatus = String(body.status || body.order?.status || body.event || body.event_type || "").toLowerCase();

  // Map Borzo states to GaavCurry 5-stage order workflow
  let newStage = "Out for Delivery";
  if (["planned", "new", "courier_assigned", "courier_found"].includes(rawStatus)) {
    newStage = "Preparing";
  } else if (["courier_arrived_to_pickup", "courier_at_point"].includes(rawStatus)) {
    newStage = "Ready";
  } else if (["order_picked_up", "parcel_picked_up", "active", "in_transit", "courier_arrived_to_destination"].includes(rawStatus)) {
    newStage = "Out for Delivery";
  } else if (["delivered", "finished", "completed"].includes(rawStatus)) {
    newStage = "Delivered";
  } else if (["canceled", "cancelled", "failed", "delivery_failed"].includes(rawStatus)) {
    newStage = "Delivery Canceled";
  }

  const courier = body.courier || body.order?.courier;

  if (order) {
    order.status = newStage === "Delivery Canceled" ? order.status : newStage;

    if (!order.partner) {
      order.partner = {
        provider: "Borzo Delivery API (Live)",
        borzoOrderId: borzoOrderId || `BORZO_${Date.now()}`
      };
    }

    if (courier) {
      if (courier.name) order.partner.name = courier.name;
      if (courier.phone) order.partner.phone = courier.phone;
      if (courier.vehicle_type) order.partner.bike = `${courier.vehicle_type} (Borzo)`;
    }

    const trackingUrl = body.tracking_url || body.order?.tracking_url;
    if (trackingUrl) {
      order.partner.trackingUrl = trackingUrl;
    }

    // Outbound WhatsApp alert to customer
    const riderInfo = order.partner?.name ? `\n🛵 Rider: *${order.partner.name}* (${order.partner.phone || ""})` : "";
    const trackInfo = order.partner?.trackingUrl ? `\n📍 Live Tracking: ${order.partner.trackingUrl}` : "";

    await sendWhatsAppMessage(order.customer.phone, {
      type: "text",
      text: {
        body: `🛵 *Borzo Delivery Update (${order.orderId})*\nStatus: *${newStage}*${riderInfo}${order.otp ? `\nBorzo OTP: *${order.otp}*` : ""}${trackInfo}`
      }
    });

    if (newStage === "Delivered") {
      const sess = getSession(order.customer.phone);
      sess.lastOrderId = order.orderId;
      sess.step = "AWAITING_FEEDBACK";
      await sendWhatsAppMessage(order.customer.phone, {
        type: "interactive",
        interactive: {
          type: "button",
          header: { type: "text", text: `Order ${order.orderId} Delivered! 🎉` },
          body: {
            text: `Hope you enjoy your fresh Gavran meal from Gaav Curry Chandivali! 🙏\nPlease tap a button below to rate your experience:`
          },
          action: {
            buttons: [
              { type: "reply", reply: { id: "RATE_5", title: "⭐⭐⭐⭐⭐ (5/5)" } },
              { type: "reply", reply: { id: "RATE_4", title: "⭐⭐⭐⭐ (4/5)" } },
              { type: "reply", reply: { id: "RATE_3", title: "⭐⭐⭐ (3/5)" } }
            ]
          }
        }
      });
    }
  }

  const response = {
    is_successful: true,
    ok: true,
    orderId: order?.orderId,
    borzoOrderId,
    mappedStage: newStage,
    rawStatus
  };

  addWebhookLog({
    source: "BORZO_WEBHOOK",
    event: body.event_type || `borzo_status -> ${rawStatus}`,
    payload: body,
    response
  });

  saveDb(db);
  // Borzo documentation requires HTTP 200 OK so it doesn't retry
  res.status(200).json(response);
});

// Live Shiprocket Quick / Hyperlocal Delivery Status Webhook (alias without "shiprocket" keyword)
app.post(["/api/webhooks/delivery-updates", "/api/webhooks/shiprocket"], async (req, res) => {
  const body = req.body || {};
  const expectedToken = String(process.env.SHIPROCKET_WEBHOOK_TOKEN || "").trim();
  if (expectedToken) {
    const provided = String(req.headers["x-api-key"] || req.query.token || "").trim();
    if (!provided || !timingSafeEqualStr(provided, expectedToken)) {
      return res.status(401).json({ ok: false, error: "Invalid Shiprocket webhook token" });
    }
  }

  const rawStatus = String(body.current_status || body.shipment_status || body.status || "").trim().toUpperCase();
  const srOrderId = String(body.sr_order_id || body.order_id || "").trim();
  const srShipmentId = String(body.shipment_id || "").trim();
  const awb = String(body.awb || body.awb_code || "").trim();

  const order = db.orders.find(
    (o) =>
      (srOrderId && (o.orderId === srOrderId || String(o.partner?.borzoOrderId || "") === srOrderId)) ||
      (srShipmentId && String(o.partner?.shipmentId || "") === srShipmentId) ||
      (awb && o.partner?.trackingUrl && o.partner.trackingUrl.includes(awb))
  );

  let newStage = null;
  if (["PICKED UP", "PICKED_UP"].includes(rawStatus)) {
    newStage = "Partner Picked Up";
  } else if (["IN TRANSIT", "OUT FOR DELIVERY", "REACHED DESTINATION HUB", "SHIPPED"].includes(rawStatus)) {
    newStage = "Out for Delivery";
  } else if (["DELIVERED"].includes(rawStatus)) {
    newStage = "Delivered";
  } else if (["CANCELED", "CANCELLED", "RTO INITIATED", "RTO DELIVERED", "LOST"].includes(rawStatus)) {
    newStage = "Delivery Canceled";
  }

  if (order && newStage && !["Cancelled", "Rejected"].includes(order.status)) {
    const prevStatus = order.status;
    if (newStage !== "Delivery Canceled") {
      order.status = newStage;
    }
    if (!order.partner) order.partner = { provider: "Shiprocket Quick (2-Wheeler)" };
    if (body.courier_name) order.partner.name = `Shiprocket (${body.courier_name})`;
    if (body.rider_name) order.partner.name = `${body.rider_name}${body.courier_name ? ` (${body.courier_name})` : ""}`;
    if (body.rider_phone) order.partner.phone = String(body.rider_phone);
    if (awb && !order.partner.trackingUrl) {
      order.partner.trackingUrl = `https://shiprocket.co/tracking/${awb}`;
    }

    if (newStage === "Delivery Canceled" && order.partner.bookingStatus !== "CANCELLED_BY_COURIER") {
      order.partner.bookingStatus = "FAILED_MANUAL_NEEDED";
      order.partner.name = "⚠️ Courier Cancelled — Retry Dispatch";
      addOwnerNotification({
        type: "DELIVERY_COURIER_CANCELLED",
        orderId: order.orderId,
        title: `⚠️ Shiprocket Courier Cancelled • #${order.orderId}`,
        message: `Courier reported "${rawStatus}" for #${order.orderId}. Open Live Orders to re-book delivery.`
      });
    }

    if (prevStatus !== newStage && order.customer?.phone) {
      const trackInfo = order.partner?.trackingUrl ? `\n📍 Live Tracking: ${order.partner.trackingUrl}` : "";
      if (newStage === "Partner Picked Up" || newStage === "Out for Delivery") {
        await sendWhatsAppMessage(order.customer.phone, {
          type: "text",
          text: {
            body: `🛵 *Gaav Curry Delivery Update (${order.orderId})*\nStatus: *${newStage}*${order.partner?.name ? `\nPartner: *${order.partner.name}*` : ""}${order.partner?.phone ? ` (${order.partner.phone})` : ""}${trackInfo}`
          }
        });
      } else if (newStage === "Delivered") {
        const sess = getSession(order.customer.phone);
        sess.lastOrderId = order.orderId;
        sess.step = "AWAITING_FEEDBACK";
        saveWhatsAppSession(sess);
        await sendWhatsAppMessage(order.customer.phone, {
          type: "interactive",
          interactive: {
            type: "button",
            header: { type: "text", text: `Order ${order.orderId} Delivered! 🎉` },
            body: {
              text: `Hope you enjoy your fresh Gavran meal from Gaav Curry Chandivali! 🙏\nPlease tap a button below to rate your experience:`
            },
            action: {
              buttons: [
                { type: "reply", reply: { id: "RATE_5", title: "⭐⭐⭐⭐⭐ (5/5)" } },
                { type: "reply", reply: { id: "RATE_4", title: "⭐⭐⭐⭐ (4/5)" } },
                { type: "reply", reply: { id: "RATE_3", title: "⭐⭐⭐ (3/5)" } }
              ]
            }
          }
        });
      }
    }
    if (typeof global.__broadcastLivePulse === "function") global.__broadcastLivePulse();
  }

  addWebhookLog({
    source: "SHIPROCKET_WEBHOOK",
    event: `shiprocket_status -> ${rawStatus || "PING"}`,
    payload: body,
    response: { ok: true, orderId: order?.orderId || null, mappedStage: newStage }
  });

  saveDb(db);
  res.status(200).json({ ok: true, orderId: order?.orderId || null, mappedStage: newStage });
});

// Porter / Simulator Delivery Status Webhook (Authenticated or Signed Only)
app.post("/api/webhooks/porter", async (req, res) => {
  const porterSecret = process.env.PORTER_WEBHOOK_SECRET;
  const hasDashboardAuth = !!getValidSession(extractOwnerToken(req));
  if (porterSecret) {
    const provided = req.headers["x-porter-signature"] || "";
    if (!provided || !timingSafeEqualStr(String(provided), porterSecret)) {
      return res.status(401).json({ ok: false, error: "Invalid Porter webhook signature" });
    }
  } else if (!hasDashboardAuth) {
    return res.status(401).json({ ok: false, error: "Authentication required for simulated Porter webhook." });
  }

  const body = req.body || {};
  const orderId = body.orderId || null;
  if (!orderId) {
    return res.status(400).json({ ok: false, error: "Missing orderId." });
  }
  const statusMap = {
    order_accepted: "Preparing",
    rider_picked_up: "Partner Picked Up",
    out_for_delivery: "Out for Delivery",
    order_delivered: "Delivered"
  };

  const order = db.orders.find((o) => o.orderId === orderId);
  const newStage = statusMap[body.event] || body.status || "Out for Delivery";
  if (order) {
    order.status = newStage;
    if (body.riderName && order.partner) {
      order.partner.name = body.riderName;
    }

    await sendWhatsAppMessage(order.customer.phone, {
      type: "text",
      text: {
        body: `🛵 *Delivery Update (${order.orderId})*\nStatus: *${newStage}*\nRider: ${order.partner?.name} (${order.partner?.bike})${order.otp ? ` • OTP: *${order.otp}*` : ""}`
      }
    });

    if (newStage === "Delivered") {
      const sess = getSession(order.customer.phone);
      sess.lastOrderId = order.orderId;
      sess.step = "AWAITING_FEEDBACK";
      await sendWhatsAppMessage(order.customer.phone, {
        type: "interactive",
        interactive: {
          type: "button",
          header: { type: "text", text: `Order ${order.orderId} Delivered! 🎉` },
          body: {
            text: `Hope you enjoy your fresh Gavran meal from Gaav Curry Chandivali! 🙏\nPlease tap a button below to rate your experience:`
          },
          action: {
            buttons: [
              { type: "reply", reply: { id: "RATE_5", title: "⭐⭐⭐⭐⭐ (5/5)" } },
              { type: "reply", reply: { id: "RATE_4", title: "⭐⭐⭐⭐ (4/5)" } },
              { type: "reply", reply: { id: "RATE_3", title: "⭐⭐⭐ (3/5)" } }
            ]
          }
        }
      });
    }
  }

  const response = {
    ok: true,
    orderId,
    updatedOrderStage: newStage,
    triggerCustomerFeedbackPrompt: newStage === "Delivered"
  };

  addWebhookLog({
    source: "PORTER_BORZO_WEBHOOK",
    event: body.event || `status_update -> ${newStage}`,
    payload: body,
    response
  });

  saveDb(db);
  res.json(response);
});

startDispatchScheduler();

const PORT = process.env.PORT || 3050;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`Gaav Curry WhatsApp Automation Server running at http://localhost:${PORT}`);
});
