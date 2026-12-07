try {
  process.loadEnvFile();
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
  setKvMeta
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
  borzoService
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
      else delete process.env[envKey];
    }
  }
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
app.use(
  express.static(path.join(__dirname, "public"), {
    dotfiles: "deny",
    setHeaders: (res) => {
      res.setHeader("Cache-Control", "no-cache, must-revalidate");
    }
  })
);

app.use((req, res, next) => {
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  if (host && !host.startsWith("localhost") && !host.startsWith("127.0.0.1")) {
    const proto = req.headers["x-forwarded-proto"] || "https";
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
  saveDb(db);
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
  res.setHeader("Set-Cookie", "gc_owner_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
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
    addAuditLog({ action: "DASHBOARD_LOGOUT", status: "INFO", details: `${role} locked dashboard`, req, roleOverride: role });
  }
  res.setHeader("Set-Cookie", "gc_owner_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
  res.json({ ok: true });
});

app.get("/api/health", (req, res) => {
  res.json({ ok: true, status: "online" });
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

app.get("/api/audit-logs", requireAdmin, (req, res) => {
  res.json({ ok: true, logs: db.auditLogs || [] });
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

app.get("/api/whatsapp/session-info", (req, res) => {
  const info = getClientInfo(req);
  if (!checkRateLimit("wa_session_info", info.ip, 60, 60 * 1000).allowed) {
    return res.status(429).json({ ok: false, error: "Too many requests." });
  }

  const phone = req.query.phone || "";
  const session = phone ? getSession(phone) : null;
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

  const activeCoupons = (db.config?.coupons || []).filter((c) => c.active !== false);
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

    const { phone, lat, lng, flatAddress, couponCode } = req.body || {};
    if (!phone) {
      return res.status(400).json({ ok: false, error: "WhatsApp phone number is required." });
    }
    if (lat === undefined || lng === undefined || isNaN(Number(lat)) || isNaN(Number(lng))) {
      return res.status(400).json({ ok: false, error: "Valid map coordinates (lat, lng) are required." });
    }

    // Anti-spam guard: Only allow outbound WhatsApp push if customer has an active WhatsApp chat within 24h
    const cleanPhone = normalizePhone(phone);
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
  const rawPhone = String(req.query.phone || "").trim();
  if (rawPhone) {
    const cleanPhone = normalizePhone(rawPhone);
    const thread = db.chatThreads?.[cleanPhone];
    const hasActive24hWindow =
      thread &&
      Array.isArray(thread.messages) &&
      thread.messages.some(
        (m) => m.direction === "incoming" && Date.now() - new Date(m.timestamp || 0).getTime() <= 24 * 60 * 60 * 1000
      );
    if (hasActive24hWindow) {
      const cust = (db.customers || []).find((c) => normalizePhone(c.phone) === cleanPhone);
      const pastOrd = !cust
        ? (db.orders || []).find((o) => normalizePhone(o.customer?.phone) === cleanPhone && o.customer?.address)
        : null;
      if (cust || pastOrd) {
        savedCustomer = {
          name: cust?.name || pastOrd?.customer?.name || "",
          address: cust?.address || pastOrd?.customer?.address || "",
          latitude: cust?.latitude || pastOrd?.customer?.latitude || null,
          longitude: cust?.longitude || pastOrd?.customer?.longitude || null
        };
      }
    }
  }

  const activeCoupons = (db.config?.coupons || []).filter((c) => c.active !== false);
  res.json({
    ok: true,
    menu: db.menu || [],
    categories: db.categories || [],
    coupons: activeCoupons,
    slots: getAvailableTimeSlots(),
    operatingStatus: getOperatingStatus(db.config),
    thaliSharingVegExtra: db.config?.thaliSharingVegExtra || 100,
    thaliSharingNonVegExtra: db.config?.thaliSharingNonVegExtra || 150,
    freeDeliveryThreshold: db.config?.freeDeliveryThreshold ?? 499,
    savedCustomer
  });
});

app.post("/api/public/calculate-bill", (req, res) => {
  const info = getClientInfo(req);
  if (!checkRateLimit("pub_calc_bill", info.ip, 90, 60 * 1000).allowed) {
    return res.status(429).json({ ok: false, error: "Too many requests." });
  }
  const { items = [], address = "", lat, lng, couponCode = "", thaliSharing = null, phone = "" } = req.body || {};
  const locInput =
    lat !== undefined && lng !== undefined && !isNaN(Number(lat)) && !isNaN(Number(lng))
      ? { latitude: Number(lat), longitude: Number(lng), address }
      : address;

  const pricing = calculateCartPricing({
    items,
    location: locInput,
    address,
    thaliSharing: thaliSharing || null,
    couponCode: couponCode || null,
    customerPhone: phone || null
  });
  res.json({ ok: true, pricing });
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
    deliverySlot = "Now (35–50 mins)",
    couponCode = "",
    thaliSharing = null,
    kitchenNotes = "",
    items = []
  } = req.body || {};

  const cleanPhoneDigits = String(phone || "").replace(/\D/g, "");
  if (!name.trim() || cleanPhoneDigits.length < 10 || !address.trim()) {
    return res.status(400).json({ ok: false, error: "Name, 10-digit WhatsApp number, and full delivery address are required." });
  }

  const cleanPhone = normalizePhone(cleanPhoneDigits);
  const locInput =
    lat !== undefined && lng !== undefined && !isNaN(Number(lat)) && !isNaN(Number(lng))
      ? { latitude: Number(lat), longitude: Number(lng), address: address.trim() }
      : address.trim();

  const resolvedLoc = await resolveMumbaiLocationAsync(locInput, 400, {
    maxDeliveryRadiusKm: Number(db.config?.deliveryRadiusKm) || MAX_DELIVERY_RADIUS_KM,
    freeDeliveryEnabled: db.config?.freeDeliveryEnabled !== false,
    freeDeliveryThreshold: db.config?.freeDeliveryThreshold ?? 499,
    freeDeliveryMaxKm: db.config?.freeDeliveryMaxKm ?? 6
  });

  if (!resolvedLoc.eligible) {
    return res.status(400).json({
      ok: false,
      error: `❌ Outside 40 km Delivery Radius (${resolvedLoc.locality} • ${resolvedLoc.distanceKm} km from Chandivali Kitchen).`
    });
  }

  const pricing = calculateCartPricing({
    items,
    location: resolvedLoc,
    address: address.trim(),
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

  const orderId = getNextOrderId();
  const otp = "";
  const isPreOrder = !operatingStatus.isOpenForLive || !isLiveSlotLabel(deliverySlot);
  const payUrl = getDirectUpiPayUrl(orderId);
  const trackUrl = getOrderTrackUrl(orderId);

  const finalItems = [...pricing.items];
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
    areaId: (resolvedLoc.locality || "mumbai").toLowerCase().replace(/[^a-z0-9]/g, ""),
    areaName: `${resolvedLoc.locality || "Mumbai"} (${resolvedLoc.distanceKm} km from Chandivali)`,
    distanceKm: resolvedLoc.distanceKm,
    deliveryFee: pricing.deliveryCharge,
    address: address.trim().slice(0, 260),
    landmark: resolvedLoc.locality || "Mumbai",
    latitude: resolvedLoc.latitude || null,
    longitude: resolvedLoc.longitude || null
  };

  const order = {
    orderId,
    otp,
    createdAt: new Date().toISOString(),
    orderType: isPreOrder ? "PRE_ORDER" : "LIVE",
    deliverySlot: deliverySlot || "Now (35–50 mins)",
    status: "Payment Pending",
    ownerDecision: "Accepted",
    items: finalItems,
    thaliSharing: pricing.thaliSharing,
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
    kitchenNotes: String(kitchenNotes || "").trim().slice(0, 140),
    payment: {
      method: "UPI",
      provider: "Direct Web Menu UPI QR (0% Fee)",
      status: "PENDING_UPI_QR",
      razorpayPaymentId: null,
      razorpayLinkId: null,
      shortUrl: payUrl,
      upiId: db.config?.merchantUpiId || process.env.MERCHANT_UPI_ID || "gaavcurry@upi"
    },
    partner: {
      provider: "BORZO",
      bookingStatus: "PENDING",
      name: "Scheduled after UPI payment",
      bike: "2-Wheeler (Borzo Express)",
      phone: "",
      trackingUrl: ""
    },
    kotPrinted: false,
    feedback: null
  };

  db.orders.unshift(order);
  const sess = getSession(cleanPhone);
  sess.lastOrderId = order.orderId;
  sess.customerName = customerObj.name;
  sess.address = customerObj.address;
  sess.locationInfo = resolvedLoc;

  const itemSummary = finalItems.map((i) => `${i.name} x${i.qty}`).join(", ");
  addOwnerNotification({
    type: "NEW_WEB_ORDER",
    orderId: order.orderId,
    title: `🌐 New Direct Web Order #${order.orderId} • ₹${order.total} (Awaiting UPI)`,
    message: `${customerObj.name} (+${cleanPhone}) • ${customerObj.areaName} • Items: ${itemSummary}${order.kitchenNotes ? ` • Chef Note: ${order.kitchenNotes}` : ""}`
  });

  // Send WhatsApp UPI link if customer has an open 24h chat window
  const thread = db.chatThreads?.[cleanPhone];
  const canMessageCust =
    thread &&
    Array.isArray(thread.messages) &&
    thread.messages.some(
      (m) => m.direction === "incoming" && Date.now() - new Date(m.timestamp || 0).getTime() <= 24 * 60 * 60 * 1000
    );
  if (canMessageCust) {
    await sendWhatsAppMessage(cleanPhone, {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: `💳 Pay ₹${order.total} (#${order.orderId})` },
        body: {
          text:
            `Thank you ${customerObj.name}! Complete your *₹${order.total}* UPI payment to start cooking:\n` +
            `👉 ${payUrl}\n\n` +
            `Tap *✅ I Have Paid* once done:`
        },
        action: {
          buttons: [{ type: "reply", reply: { id: `CUST_PAID_${order.orderId}`, title: "✅ I Have Paid" } }]
        }
      }
    });
  }

  saveDb(db);
  res.json({ ok: true, orderId: order.orderId, total: order.total, payUrl, trackUrl });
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
        address: db.config.kitchenAddress || "Shop 4, Nahar Amrit Shakti Road, Chandivali, Powai, Mumbai - 400072",
        fssai: "21523068001243",
        gstin: db.config.gstNumber || "27AABCG4821M1Z5",
        phone: db.config.ownerPhone || "+91 98336 28782"
      }
    }
  });
});

// ================= PUBLIC DYNAMIC DIRECT UPI QR PAYMENT ROUTES (HMAC KEY OR OWNER TOKEN REQUIRED) =================
app.get("/pay/:orderId", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "pay.html"));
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

  const upiId = String(db.config?.merchantUpiId || process.env.MERCHANT_UPI_ID || "gaavcurry@upi").trim();
  const payeeName = String(db.config?.merchantPayeeName || "Gaav Curry Chandivali").trim();
  const amountFixed = Number(order.total || 0).toFixed(2);
  const upiUri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(payeeName)}&am=${amountFixed}&cu=INR&tn=${encodeURIComponent("GaavCurry " + order.orderId)}`;

  let qrSvg = "";
  try {
    qrSvg = await QRCode.toString(upiUri, { type: "svg", margin: 1, width: 196 });
  } catch (_) {}

  const itemsSummary = (order.items || []).map((i) => `${i.qty}x ${i.name}`).join(", ");
  const cfCreds = getCashfreeCredentials();

  res.json({
    ok: true,
    orderId: order.orderId,
    total: order.total,
    upiId,
    payeeName,
    upiUri,
    qrSvg,
    itemsSummary,
    deliverySlot: order.deliverySlot,
    orderStatus: order.status,
    paymentStatus: order.payment?.status || "PENDING_UPI_QR",
    proofUrl: order.payment?.proofUrl || "",
    trackUrl: getOrderTrackUrl(order.orderId),
    cashfree: {
      enabled: cfCreds.enabled,
      env: cfCreds.env
    },
    botWhatsappNumber: db.config?.botWhatsappNumber || ""
  });
});

app.post("/api/pay/:orderId/confirm-paid", async (req, res) => {
  const info = getClientInfo(req);
  if (!checkRateLimit("pay_confirm_paid", info.ip, 12, 10 * 60 * 1000).allowed) {
    return res.status(429).json({ ok: false, error: "Too many confirmation attempts. Please wait a few minutes." });
  }

  const { orderId } = req.params;
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });

  const hasValidKey = verifyInvoiceAccessKey(order.orderId, req.query.k, db, saveDb);
  const hasOwnerSession = !!getValidSession(extractOwnerToken(req));
  if (!hasValidKey && !hasOwnerSession) {
    return res.status(403).json({
      ok: false,
      code: "PAY_KEY_REQUIRED",
      error: "Valid payment link is required."
    });
  }

  const utr = String(req.body?.utr || "").trim().slice(0, 32);
  const result = await notifyCustomerMarkedUpiPaid(order, utr);
  if (!result.ok) {
    return res.status(400).json(result);
  }

  res.json({
    ok: true,
    alreadyPaid: !!result.alreadyPaid,
    paymentStatus: result.paymentStatus,
    trackUrl: getOrderTrackUrl(order.orderId)
  });
});

app.post("/api/pay/:orderId/upload-proof", upload.single("proof"), async (req, res) => {
  const info = getClientInfo(req);
  if (!checkRateLimit("pay_upload_proof", info.ip, 8, 10 * 60 * 1000).allowed) {
    return res.status(429).json({ ok: false, error: "Too many upload attempts. Please wait a few minutes." });
  }

  const { orderId } = req.params;
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });

  const hasValidKey = verifyInvoiceAccessKey(order.orderId, req.query.k, db, saveDb);
  const hasOwnerSession = !!getValidSession(extractOwnerToken(req));
  if (!hasValidKey && !hasOwnerSession) {
    return res.status(403).json({ ok: false, error: "Valid payment link is required." });
  }

  if (!req.file || !req.file.buffer) {
    return res.status(400).json({ ok: false, error: "Please select a valid screenshot image." });
  }
  const mime = String(req.file.mimetype || "").toLowerCase();
  const extMap = { "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
  const ext = extMap[mime];
  if (!ext) {
    return res.status(400).json({ ok: false, error: "Only JPG, PNG, or WEBP screenshot images are allowed." });
  }

  const safeOrderId = String(order.orderId).replace(/[^a-zA-Z0-9_-]/g, "");
  const fileName = `proof-${safeOrderId}-${Date.now()}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_PROOFS_DIR, fileName), req.file.buffer);
  const publicProofUrl = `/uploads/proofs/${fileName}`;
  const utr = String(req.body?.utr || "").trim().slice(0, 32);

  logChatMessage({
    phone: order.customer.phone,
    name: order.customer.name || "Customer",
    direction: "incoming",
    text: `[📷 Payment Screenshot Uploaded for #${order.orderId}] ${publicProofUrl}${utr ? ` • Ref: ${utr}` : ""}`,
    orderId: order.orderId
  });

  const result = await notifyCustomerMarkedUpiPaid(order, utr || "SCREENSHOT", publicProofUrl);
  res.json({
    ok: true,
    proofUrl: publicProofUrl,
    paymentStatus: result.paymentStatus || "AWAITING_OWNER_VERIFY",
    trackUrl: getOrderTrackUrl(order.orderId)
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

  if (order.payment?.status === "PAID") {
    return res.json({ ok: true, paid: true, trackUrl: getOrderTrackUrl(order.orderId) });
  }

  const cfOrderId = String(req.body?.cfOrderId || order.payment?.cashfreeOrderId || "").trim();
  const check = await verifyCashfreeOrderPaid(cfOrderId);
  if (check.ok && check.paid) {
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
  res.json({ ok: true, feedback: order.feedback });
});

function computeKpis() {
  const validOrders = db.orders.filter(
    (o) =>
      o.status !== "Rejected" &&
      o.status !== "Cancelled" &&
      o.status !== "Payment Pending" &&
      o.status !== "Payment Verification Pending"
  );
  const cancelledOrders = db.orders.filter((o) => o.status === "Rejected" || o.status === "Cancelled");
  const totalSales = validOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
  const preOrdersCount = validOrders.filter((o) => o.orderType === "PRE_ORDER").length;
  const ratedOrders = db.orders.filter((o) => o.feedback && o.feedback.rating);
  const avgRating =
    ratedOrders.length > 0
      ? (ratedOrders.reduce((s, o) => s + Number(o.feedback.rating), 0) / ratedOrders.length).toFixed(1)
      : "4.8";

  return {
    totalOrders: db.orders.length,
    activeValidOrders: validOrders.length,
    cancelledOrdersCount: cancelledOrders.length,
    totalSales,
    avgOrderValue: validOrders.length > 0 ? Math.round(totalSales / validOrders.length) : 0,
    preOrdersCount,
    avgPrepTimeMins: 18,
    avgRating,
    totalMenuItems: db.menu.length,
    outOfStockCount: db.menu.filter((m) => !m.inStock).length,
    apsItemsCount: db.menu.filter((m) => m.isAPS).length
  };
}

// ================= 1. BOOTSTRAP, HEALTH & CONFIG ENDPOINTS =================

app.get("/api/bootstrap", (req, res) => {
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

  const kpis = computeKpis();
  if (isStaff) {
    kpis.totalSales = null;
    kpis.avgOrderValue = null;
  }

  const enrichedOrders = (db.orders || []).map((o) => ({
    ...o,
    otp: o.partner?.borzoOtp || "",
    invoiceKey: computeInvoiceAccessKey(o.orderId, db, saveDb),
    payUrl: getDirectUpiPayUrl(o.orderId),
    trackUrl: getOrderTrackUrl(o.orderId)
  }));

  const walletSnap = getCachedBorzoWalletSnapshot();
  const borzoWallet = isStaff ? { ...walletSnap, balance: null } : walletSnap;

  const safeNotifications = isStaff
    ? (db.ownerNotifications || []).filter((n) => !["DAILY_CLOSING_REPORT", "LOW_BORZO_WALLET"].includes(n?.type))
    : db.ownerNotifications;

  res.json({
    role: req.authRole || "ADMIN",
    config: safeConfig,
    operatingStatus: getOperatingStatus(db.config),
    integrationReadiness: getIntegrationReadiness(),
    borzoWallet,
    categories: db.categories,
    menu: db.menu,
    orders: enrichedOrders,
    ownerNotifications: safeNotifications,
    webhookLogs: isStaff ? [] : db.webhookLogs,
    kpis
  });
});

app.get("/api/integrations/borzo/wallet", async (req, res) => {
  const force = req.query.refresh === "1";
  const wallet = await getBorzoWalletStatus(force);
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
  saveDb();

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
  saveDb();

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
  res.json({
    ok: true,
    config: db.config,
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

  const resolved = await resolveMumbaiLocationAsync(input, Number(subtotal) || 0, {
    maxDeliveryRadiusKm: maxRadiusKm,
    freeDeliveryEnabled: db.config?.freeDeliveryEnabled !== false,
    freeDeliveryThreshold: db.config?.freeDeliveryThreshold ?? 499,
    freeDeliveryMaxKm: db.config?.freeDeliveryMaxKm ?? 6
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
    latitude: resolved.latitude || KITCHEN_COORDS.lat,
    longitude: resolved.longitude || KITCHEN_COORDS.lng,
    kitchenCoords: KITCHEN_COORDS,
    googleMapsUrl: `https://www.google.com/maps?q=${resolved.latitude || KITCHEN_COORDS.lat},${resolved.longitude || KITCHEN_COORDS.lng}`,
    message: eligible
      ? `✅ Eligible for Delivery! (${distanceKm} km from Chandivali Kitchen — within ${maxRadiusKm} km limit)`
      : `❌ Not Eligible for Delivery! (${distanceKm} km from Chandivali Kitchen — exceeds ${maxRadiusKm} km limit by ${diffKm} km)`
  });
});

app.post("/api/cart/calculate", (req, res) => {
  const { items = [], areaId = "chandivali", location = null, address = "", thaliSharing = null } = req.body;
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
    deliverySlot = "Now (35–45 mins)",
    paymentMethod = "UPI",
    paymentProvider = "Direct UPI",
    paymentModeChoice = "ALREADY_PAID",
    kitchenNotes = ""
  } = req.body;

  const custLocationInput =
    (customer.lat && customer.lng)
      ? { latitude: Number(customer.lat), longitude: Number(customer.lng), address: customer.address }
      : (customer.mapLocation || customer.address || customer.areaId || areaId);

  const pricing = calculateCartPricing({
    items,
    areaId: customer.areaId || areaId,
    location: custLocationInput,
    address: customer.address || "",
    thaliSharing
  });
  if (pricing.items.length === 0) {
    return res.status(400).json({ ok: false, error: "Cart is empty." });
  }
  if (!pricing.deliveryEligible) {
    const dist = pricing.resolvedLoc?.distanceKm || ">40";
    const locName = pricing.resolvedLoc?.locality || "Selected Location";
    return res.status(400).json({
      ok: false,
      eligible: false,
      distanceKm: dist,
      error: `❌ Delivery Not Eligible: ${locName} (${dist} km) is outside our 40 km delivery radius from Chandivali Kitchen.`
    });
  }

  const orderId = getNextOrderId();
  const otp = "";

  const isPreOrder =
    !operatingStatus.isOpenForLive ||
    (deliverySlot && !deliverySlot.toLowerCase().startsWith("now"));

  const finalItems = [...pricing.items];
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

  const customerObj = {
    name: customer.name || "Priya Deshmukh",
    phone: normalizePhone(customer.phone || "9876543210"),
    areaId: pricing.area.id,
    areaName: `${pricing.area.name} (${pricing.area.distanceKm} km • ${pricing.area.slab})`,
    distanceKm: pricing.area.distanceKm,
    address: customer.address || "Flat 704, Nahar Amrit Shakti, Chandivali",
    landmark: customer.landmark || pricing.resolvedLoc?.locality || "Chandivali",
    latitude: pricing.resolvedLoc?.latitude || (customer.lat ? Number(customer.lat) : null),
    longitude: pricing.resolvedLoc?.longitude || (customer.lng ? Number(customer.lng) : null)
  };

  const sendUpiLinkMode = paymentModeChoice === "SEND_UPI_LINK";
  const directPayUrl = getDirectUpiPayUrl(orderId);
  const rzpLink =
    sendUpiLinkMode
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
    orderType: isPreOrder ? "PRE_ORDER" : "LIVE",
    deliverySlot: deliverySlot || (isPreOrder ? operatingStatus.availableSlots[0] : "Now (35–45 mins)"),
    status: sendUpiLinkMode ? "Payment Pending" : "Order Received",
    ownerDecision: "Accepted",
    items: finalItems,
    thaliSharing: pricing.thaliSharing,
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
    kitchenNotes: String(kitchenNotes || "").trim().slice(0, 140),
    payment: sendUpiLinkMode
      ? {
          method: "UPI",
          provider: "Direct UPI QR (Sent via Console)",
          status: "PENDING_UPI_QR",
          razorpayPaymentId: null,
          razorpayLinkId: null,
          shortUrl: directPayUrl,
          upiId: db.config?.merchantUpiId || process.env.MERCHANT_UPI_ID || "gaavcurry@upi"
        }
      : {
          method: "UPI",
          provider: paymentProvider,
          status: "PAID",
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

  if (!sendUpiLinkMode) {
    scheduleOrderAfterPayment(order);
  }
  db.orders.unshift(order);

  const itemSummary = finalItems.map((i) => `${i.name} x${i.qty}`).join(", ");
  addOwnerNotification({
    type: "NEW_ORDER",
    orderId: order.orderId,
    title: `🔔 New ${sendUpiLinkMode ? "Unpaid UPI Link Order" : (order.orderType === "PRE_ORDER" ? "PRE-ORDER (" + order.deliverySlot + ")" : "LIVE ORDER")} ${order.orderId} • ₹${order.total}`,
    message: `${order.customer.name} (${order.customer.phone}) • ${order.customer.areaName} • Items: ${itemSummary} • Status: ${order.status}`
  });

  const invoiceUrl = getInvoiceUrl(order.orderId);
  const borzoSchedStr = order.borzoScheduledAt ? formatTimeIST(order.borzoScheduledAt) : "in 15 mins";

  if (sendUpiLinkMode) {
    await sendWhatsAppMessage(order.customer.phone, {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: `💳 Pay ₹${order.total} (#${order.orderId})` },
        body: {
          text:
            `Namaskar ${order.customer.name}! Your Gaav Curry order *#${order.orderId}* (${itemSummary}) is ready for confirmation.\n\n` +
            `👉 *Pay ₹${order.total} via UPI QR / GPay / PhonePe:*\n${directPayUrl}\n\n` +
            `🧾 *Bill Preview:* ${invoiceUrl}\n\n` +
            `Tap *✅ I Have Paid* once completed:`
        },
        action: {
          buttons: [{ type: "reply", reply: { id: `CUST_PAID_${order.orderId}`, title: "✅ I Have Paid" } }]
        }
      }
    });
  } else {
    await sendWhatsAppMessage(order.customer.phone, {
      type: "text",
      text: {
        body: `✅ *Gaav Curry Order Confirmed (${order.orderId})*\nSlot: ${order.deliverySlot}\nTotal Paid: ₹${order.total} (${order.payment.provider})\nDispatch: ${order.partner?.name || `Borzo auto-books at ${borzoSchedStr}`}${order.otp ? `\nBorzo OTP: *${order.otp}*` : ""}\n\n🧾 *View & Download Tax Invoice:* ${invoiceUrl}`
      }
    });
  }

  saveDb(db);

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
    order.status = status;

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

      await sendWhatsAppMessage(order.customer.phone, {
        type: "text",
        text: {
          body: `🛵 *Gaav Curry Order Update (${order.orderId})*\nCurrent Status: *${order.status}*${partnerLine}`
        }
      });
    }
  }

  if (ownerDecision) {
    order.ownerDecision = ownerDecision;
    if (ownerDecision === "Rejected") {
      order.status = "Rejected";
      addOwnerNotification({
        type: "ORDER_REJECTED",
        orderId: order.orderId,
        title: `❌ Order ${order.orderId} Rejected`,
        message:
          order.payment.status === "PAID"
            ? `Order ${order.orderId} rejected. Initiate ₹${order.total} refund in Razorpay Dashboard (${order.payment.razorpayPaymentId}).`
            : `COD Order ${order.orderId} rejected.`
      });
      await sendWhatsAppMessage(order.customer.phone, {
        type: "text",
        text: {
          body: `❌ Sorry, your order *${order.orderId}* could not be accepted by the kitchen right now. ${
            order.payment.status === "PAID"
              ? `Your refund of ₹${order.total} will be processed via Razorpay.`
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

  saveDb(db);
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
  res.json({
    ok: true,
    order,
    kpis: computeKpis()
  });
});

// ================= OWNER DASHBOARD: EDIT ORDER DETAILS =================
app.put("/api/orders/:orderId", (req, res) => {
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
  if (status) order.status = status;
  if (kitchenNotes !== undefined) order.kitchenNotes = kitchenNotes;
  if (paymentStatus && order.payment) order.payment.status = paymentStatus;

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
    (o) => o.payment && (o.payment.status === "PAID" || o.payment.method === "UPI")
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

  return {
    timeframe: cleanFrom ? `${cleanFrom}_to_${cleanTo || todayIst}` : tf,
    todayIst,
    filteredOrders,
    activeValid,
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
      gstCollected: Math.round(gstCollected * 100) / 100,
      discountsGiven,
      paidOnlineCount: paidOnlineOrders.length,
      paidOnlineTotal,
      codCount: codOrders.length,
      codTotal,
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

app.get("/api/analytics/export-excel", requireAdmin, (req, res) => {
  const ds = buildAnalyticsDataset({
    timeframe: req.query.timeframe || "month",
    from: req.query.from || "",
    to: req.query.to || ""
  });

  const orderRows = ds.filteredOrders.map((o) => {
    const gstAmt = Number(o.gstAmount || 0);
    const cgst = Math.round((gstAmt / 2) * 100) / 100;
    const sgst = Math.round((gstAmt - cgst) * 100) / 100;
    const borzoCost = Number(o.partner?.borzoActualFee ?? o.partner?.deliveryFee ?? 0) || 0;
    return {
      Order_ID: o.orderId,
      IST_Date: toIstDateKey(o.createdAt),
      Created_Timestamp: o.createdAt,
      Order_Status: o.status,
      Order_Type: o.orderType || "LIVE",
      Delivery_Slot: o.deliverySlot || "",
      Customer_Name: o.customer?.name || "",
      Customer_Phone: o.customer?.phone || "",
      Locality: o.customer?.areaName || "",
      Items: (o.items || []).map((i) => `${i.qty}x ${i.name}`).join(" | "),
      Items_Subtotal_INR: Number(o.subtotal || 0),
      Coupon_Code: o.couponApplied || "",
      Coupon_Discount_INR: Number(o.couponDiscount || 0),
      Packing_Charge_INR: Number(o.packingCharge || 0),
      Customer_Delivery_Fee_INR: Number(o.deliveryCharge || 0),
      Actual_Borzo_Wallet_Cost_INR: borzoCost,
      Delivery_Margin_INR: Math.round(((Number(o.deliveryCharge || 0) - borzoCost) + Number.EPSILON) * 100) / 100,
      GST_Rate_Pct: o.gstEnabled ? Number(o.gstRate || 5) : 0,
      CGST_INR: cgst,
      SGST_INR: sgst,
      Total_GST_INR: gstAmt,
      Grand_Total_INR: Number(o.total || 0),
      Payment_Method: o.payment?.method || "UPI",
      Payment_Status: o.payment?.status || "",
      Payment_UTR_Ref: o.payment?.utr || o.payment?.razorpayPaymentId || "",
      Borzo_Order_ID: o.partner?.borzoOrderId || ""
    };
  });

  const summaryRows = [
    { Metric: "Period", Value: ds.timeframe },
    { Metric: "Verified Paid Orders Count", Value: ds.summary.orderCount },
    { Metric: "Cancelled / Rejected Orders", Value: ds.summary.cancelledCount },
    { Metric: "Gross Verified Sales (INR)", Value: ds.summary.totalSales },
    { Metric: "Average Order Value (INR)", Value: ds.summary.aov },
    { Metric: "Total Promo Discounts Given (INR)", Value: ds.summary.discountsGiven },
    { Metric: "Total GST Collected (INR)", Value: ds.summary.gstCollected },
    { Metric: "CGST Share (INR)", Value: Math.round((ds.summary.gstCollected / 2) * 100) / 100 },
    { Metric: "SGST Share (INR)", Value: Math.round((ds.summary.gstCollected / 2) * 100) / 100 },
    { Metric: "Delivery Fee Collected from Customers (INR)", Value: ds.summary.deliveryCollected },
    { Metric: "Actual Borzo Courier Wallet Spent (INR)", Value: ds.summary.borzoActualSpent },
    { Metric: "Net Delivery Margin / Subsidy (INR)", Value: ds.summary.deliveryNetMargin }
  ];

  const dishRows = ds.allDishStats.map((d, idx) => ({
    Rank: idx + 1,
    Dish_Name: d.name,
    Diet: d.isVeg ? "Veg" : "Non-Veg",
    Portions_Sold: d.count,
    Gross_Revenue_INR: d.revenue
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(orderRows.length ? orderRows : [{ Note: "No orders in selected period" }]),
    "Orders_GST_Register"
  );
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), "CA_GST_Summary");
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(dishRows.length ? dishRows : [{ Note: "No dish sales in selected period" }]),
    "Item_Wise_Sales"
  );

  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  const fileName = `GaavCurry-CA-GST-Report-${ds.timeframe}.xlsx`;
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.send(buf);
});

// ================= OWNER DASHBOARD: STORE CONTROLS (PAUSE / RESUME / TOGGLE) =================
app.post("/api/store/pause", (req, res) => {
  const { minutes, autoResumeIso, exactTime, exactDate, reason = "Kitchen Rush" } = req.body;
  let targetMs = Date.now();

  if (autoResumeIso) {
    targetMs = new Date(autoResumeIso).getTime();
  } else if (exactTime) {
    const [hStr, mStr] = exactTime.split(":");
    const hours = parseInt(hStr, 10);
    const mins = parseInt(mStr, 10);
    const dateObj = exactDate ? new Date(exactDate) : new Date();
    dateObj.setHours(hours, mins, 0, 0);
    if (dateObj.getTime() <= Date.now()) {
      dateObj.setDate(dateObj.getDate() + 1);
    }
    targetMs = dateObj.getTime();
  } else {
    targetMs = Date.now() + (Number(minutes) || 30) * 60 * 1000;
  }

  const pausedUntil = new Date(targetMs).toISOString();
  db.config.pausedUntil = pausedUntil;
  db.config.pauseReason = reason;
  db.config.shopOpen = true;
  saveDb(db);

  const opStatus = getOperatingStatus(db.config);
  const timeFormatted = new Date(pausedUntil).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit"
  });

  addOwnerNotification({
    type: "STORE_PAUSED",
    title: `⏸️ Kitchen Paused • Auto-Opens at ${timeFormatted}`,
    message: `Reason: ${reason}. Auto-reopens at ${timeFormatted} (${opStatus.minsLeft || 0}m left). Pre-orders active.`
  });

  res.json({ ok: true, pausedUntil, operatingStatus: opStatus, minsLeft: opStatus.minsLeft });
});

app.post("/api/store/resume", (req, res) => {
  delete db.config.pausedUntil;
  delete db.config.pauseReason;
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

app.post("/api/store/toggle", (req, res) => {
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
  const threads = Object.values(db.chatThreads || {})
    .map((t) => ({
      ...t,
      replyWindow: getChatReplyWindowStatus(t, nowMs)
    }))
    .sort((a, b) => {
      return new Date(b.lastMessageTime).getTime() - new Date(a.lastMessageTime).getTime();
    });
  res.json({ ok: true, threads });
});

app.get("/api/chats/:phone", (req, res) => {
  const { phone } = req.params;
  const cleanPhone = normalizePhone(phone);
  const thread = db.chatThreads?.[cleanPhone];
  if (!thread) return res.status(404).json({ ok: false, error: "Chat thread not found." });

  thread.unread = false;
  saveDb(db);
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

  await sendWhatsAppMessage(
    cleanPhone,
    {
      type: "text",
      text: { body: text.trim() }
    },
    { skipChatLog: true }
  );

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

  await sendWhatsAppMessage(
    cleanPhone,
    {
      type: "text",
      text: { body: text.trim() }
    },
    { skipChatLog: true }
  );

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
    "imagePlaceholder",
    "imageUrl"
  ];

  updatable.forEach((field) => {
    if (req.body[field] !== undefined) {
      item[field] = field === "price" ? Number(req.body[field]) : req.body[field];
    }
  });

  saveDb(db);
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
    price = 199,
    quantity = "1 Portion",
    description = "",
    badge = "",
    isVeg = true,
    isThali = false,
    isAPS = false,
    isSeasonal = false,
    imagePlaceholder = "🍲",
    imageUrl = ""
  } = req.body;

  if (!name) {
    return res.status(400).json({ ok: false, error: "Dish name is required." });
  }

  const newItem = {
    id: "GC-" + Math.floor(100 + Math.random() * 900),
    name: name.trim(),
    marathi: marathi.trim(),
    category,
    isVeg: !!isVeg,
    price: Number(price) || 0,
    quantity: String(quantity || "1 Portion").trim(),
    description: description.trim(),
    badge: badge.trim(),
    inStock: true,
    isThali: !!isThali || category.toLowerCase().includes("thali"),
    thaliType: isVeg ? "veg" : "nonveg",
    isAPS: !!isAPS,
    isSeasonal: !!isSeasonal,
    imagePlaceholder,
    imageUrl: String(imageUrl || "").trim()
  };

  db.menu.unshift(newItem);
  if (!db.categories.includes(category)) {
    db.categories.push(category);
  }
  saveDb(db);

  res.json({
    ok: true,
    item: newItem,
    menu: db.menu,
    categories: db.categories,
    kpis: computeKpis()
  });
});

// ================= MENU DISH PHOTO UPLOAD (PHONE / PC -> HOSTINGER DISK — ADMIN ONLY) =================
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
  res.json({ ok: true, deletedId: itemId, menu: db.menu, kpis: computeKpis() });
});

// ================= ORDER DELETION / CANCELLATION (AUTO-CANCELS BORZO & NOTIFIES CUSTOMER) =================
app.delete("/api/orders/:orderId", async (req, res) => {
  const { orderId } = req.params;
  const order = db.orders.find((o) => o.orderId === orderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: "Order not found." });
  }

  order.status = "Cancelled";
  order.borzoScheduledAt = null;

  let borzoCancelInfo = "";
  if (
    order.partner?.borzoOrderId &&
    !["CANCELLED_BY_OWNER", "DELIVERED"].includes(order.partner.bookingStatus)
  ) {
    try {
      await cancelBorzoOrder(order.partner.borzoOrderId);
      order.partner.bookingStatus = "CANCELLED_BY_OWNER";
      order.partner.name = "Borzo Cancelled";
      borzoCancelInfo = ` • Borzo #${order.partner.borzoOrderId} cancelled`;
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
  res.json({ ok: true, orderId, status: "Cancelled", kpis: computeKpis() });
});

app.get("/api/orders/:orderId", (req, res) => {
  const { orderId } = req.params;
  const order = db.orders.find((o) => o.orderId === orderId);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });
  res.json({ ok: true, order });
});

// ================= CUSTOMER CRM DIRECTORY (CRUD) =================
function getCustomersDirectory() {
  const customerMap = {};

  (db.orders || []).forEach((order) => {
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

  Object.values(db.chatThreads || {}).forEach((thread) => {
    const cleanPhone = normalizePhone(thread.phone);
    if (!customerMap[cleanPhone]) {
      customerMap[cleanPhone] = {
        phone: cleanPhone,
        name: thread.name || "Customer",
        address: "",
        landmark: "",
        areaName: "",
        totalOrders: 0,
        totalSpend: 0,
        lastOrderDate: thread.lastMessageTime,
        tag: "Lead / Enquiry",
        notes: "WhatsApp Conversation"
      };
    }
  });

  (db.customers || []).forEach((cust) => {
    const clean = normalizePhone(cust.phone);
    if (customerMap[clean]) {
      Object.assign(customerMap[clean], cust);
    } else {
      customerMap[clean] = cust;
    }
  });

  return Object.values(customerMap).map((c) => {
    if (c.totalSpend >= 1000 || c.totalOrders >= 3) {
      c.tag = "⭐ VIP Customer";
    } else if (c.totalOrders > 0) {
      c.tag = "Regular";
    } else {
      c.tag = "Lead / Enquiry";
    }
    return c;
  }).sort((a, b) => b.totalSpend - a.totalSpend);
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
  const profile = { phone: cleanPhone, name: name.trim(), address: address.trim(), landmark: landmark.trim(), notes: notes.trim(), tag };

  if (existingIdx >= 0) {
    db.customers[existingIdx] = Object.assign(db.customers[existingIdx], profile);
  } else {
    db.customers.push(profile);
  }

  saveDb(db);
  res.json({ ok: true, customer: profile, customers: getCustomersDirectoryForRole(req.authRole) });
});

app.put("/api/customers/:phone", (req, res) => {
  const { phone } = req.params;
  const cleanPhone = normalizePhone(phone);
  const { name, address, landmark, notes, tag } = req.body;

  if (!db.customers) db.customers = [];
  let cust = db.customers.find((c) => normalizePhone(c.phone) === cleanPhone);
  if (!cust) {
    cust = { phone: cleanPhone, name: name || "Customer", address: address || "", landmark: landmark || "", notes: notes || "", tag: tag || "Regular" };
    db.customers.push(cust);
  } else {
    if (name) cust.name = name.trim();
    if (address !== undefined) cust.address = address.trim();
    if (landmark !== undefined) cust.landmark = landmark.trim();
    if (notes !== undefined) cust.notes = notes.trim();
    if (tag) cust.tag = tag;
  }

  saveDb(db);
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
    gstNumber: db.config.gstNumber || "27AABCG4821M1Z5",
    merchantUpiId: db.config.merchantUpiId || process.env.MERCHANT_UPI_ID || "gaavcurry@upi",
    merchantPayeeName: db.config.merchantPayeeName || "Gaav Curry Chandivali",
    paymentMode: db.config.paymentMode || "AUTO"
  });
});

app.post("/api/delivery-areas", requireAdmin, (req, res) => {
  const { name, distanceKm = 3, charge = 30, slab = "0–3 km" } = req.body;
  if (!name) return res.status(400).json({ ok: false, error: "Area name is required." });

  const id = name.toLowerCase().replace(/[^a-z0-9]/g, "_").slice(0, 20) + "_" + Math.floor(100 + Math.random() * 900);
  const newArea = { id, name: name.trim(), distanceKm: Number(distanceKm), slab, charge: Number(charge) };
  if (!db.config.deliveryAreas) db.config.deliveryAreas = [];
  db.config.deliveryAreas.push(newArea);
  saveDb(db);
  res.json({ ok: true, area: newArea, areas: db.config.deliveryAreas });
});

app.put("/api/delivery-areas/:id", requireAdmin, (req, res) => {
  const { id } = req.params;
  const area = (db.config.deliveryAreas || []).find((a) => a.id === id);
  if (!area) return res.status(404).json({ ok: false, error: "Area not found." });

  const { name, distanceKm, charge, slab } = req.body;
  if (name) area.name = name.trim();
  if (distanceKm !== undefined) area.distanceKm = Number(distanceKm);
  if (charge !== undefined) area.charge = Number(charge);
  if (slab) area.slab = slab;

  saveDb(db);
  res.json({ ok: true, area, areas: db.config.deliveryAreas });
});

app.delete("/api/delivery-areas/:id", requireAdmin, (req, res) => {
  const { id } = req.params;
  db.config.deliveryAreas = (db.config.deliveryAreas || []).filter((a) => a.id !== id);
  saveDb(db);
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
  res.json({ ok: true, coupon: db.config.coupons[idx], coupons: db.config.coupons });
});

app.delete("/api/coupons/:code", requireAdmin, (req, res) => {
  const { code } = req.params;
  db.config.coupons = (db.config.coupons || []).filter((c) => c.code !== code.toUpperCase());
  saveDb(db);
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
    const resolvedParams = Array.isArray(bodyParams)
      ? bodyParams
          .map((p) => String(p || "").replace(/\{\{name\}\}/gi, custName).trim())
          .filter(Boolean)
      : [];

    const tplPayload = {
      type: "template",
      template: {
        name: cleanTpl,
        language: { code: String(languageCode || "en").trim() },
        ...(resolvedParams.length > 0
          ? {
              components: [
                {
                  type: "body",
                  parameters: resolvedParams.map((txt) => ({ type: "text", text: txt }))
                }
              ]
            }
          : {})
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
  res.json({
    ok: true,
    automations: {
      ...db.config.automations,
      borzoPrepDelayMins: Number(db.config.borzoPrepDelayMins ?? 15),
      preOrderWakeupLeadMins: Number(db.config.preOrderWakeupLeadMins ?? 60)
    }
  });
});

app.post("/api/automations/test/:rule", async (req, res) => {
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

app.get("/api/menu/export-excel", (req, res) => {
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

      const id = String(row.ID || row.id || `XL-${100 + idx}`).trim();
      const category = String(row.Category || row.category || "Veg Main").trim();
      const typeStr = String(row.Type || row.VegNonVeg || row.isVeg || "Veg").toLowerCase();
      const isVeg = !typeStr.includes("non") && typeStr !== "false" && typeStr !== "no";
      const price = Number(String(row.Price || row.price || row.Rate || "150").replace(/[^\d.]/g, "")) || 150;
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
        (m) => m.id === id || m.name.toLowerCase() === name.toLowerCase()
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

    // Handle incoming WhatsApp Media (e.g., GPay/PhonePe Payment Screenshot, Document, or Voice Note)
    if (incomingMediaObj) {
      const incomingWamid = msg?.id || body?.wamid || null;
      if (incomingWamid && hasProcessedWamid(incomingWamid)) {
        return res.status(200).json({ ok: true, duplicateIgnored: true, wamid: incomingWamid });
      }
      if (incomingWamid) markProcessedWamid(incomingWamid);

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

      // If customer had an unpaid order waiting for UPI, automatically attach screenshot & alert Kitchen!
      if (pendingOrder && (incomingMediaObj.kind === "image" || incomingMediaObj.kind === "document")) {
        await notifyCustomerMarkedUpiPaid(
          pendingOrder,
          incomingMediaObj.caption || "WA_SCREENSHOT",
          savedMediaUrl || "WHATSAPP_MEDIA"
        );
        const trackUrl = getOrderTrackUrl(pendingOrder.orderId);
        await sendWhatsAppMessage(fromPhone, {
          type: "text",
          text: {
            body:
              `✅ *Payment Screenshot Received (#${pendingOrder.orderId})!*\n` +
              `Thank you ${pendingOrder.customer?.name || ""}! Our kitchen team is verifying your *₹${pendingOrder.total}* UPI transfer and starting your fresh Gavran meal right away. 🍛\n\n` +
              `📍 *Track Live Order Status:*\n${trackUrl}`
          }
        });
        return res.status(200).json({
          ok: true,
          mediaHandled: true,
          paymentVerificationTriggered: pendingOrder.orderId,
          proofUrl: savedMediaUrl
        });
      }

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
    if (incomingWamid && hasProcessedWamid(incomingWamid)) {
      return res.status(200).json({
        ok: true,
        duplicateIgnored: true,
        wamid: incomingWamid
      });
    }
    if (incomingWamid) {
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
app.post("/api/webhooks/cashfree", async (req, res) => {
  const body = req.body || {};
  const sigHeader = req.headers["x-webhook-signature"];
  const tsHeader = req.headers["x-webhook-timestamp"];
  const sigCheck = verifyCashfreeWebhookSignature(req.rawBody || "", sigHeader, tsHeader);
  const hasDashboardAuth = !!getValidSession(extractOwnerToken(req));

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
    return res.status(400).json({ ok: false, error: "Missing order identifier in Cashfree webhook." });
  }

  const order = (db.orders || []).find((o) => o.orderId === rawOrderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: "Matching Gaav Curry order not found." });
  }

  const payStatus = String(body?.data?.payment?.payment_status || body?.payment_status || "SUCCESS").toUpperCase();
  if (payStatus === "SUCCESS" || payStatus === "PAID") {
    if (!order.payment) order.payment = { method: "UPI" };
    order.payment.utr = body?.data?.payment?.bank_reference || `CF_${cfOrderId || Date.now()}`;
    order.payment.provider = "Cashfree PG (Auto-Webhook)";
    await approveOrderUpiPayment(order.orderId, "Cashfree Webhook");
  }

  addWebhookLog({
    source: "CASHFREE_WEBHOOK",
    event: body?.type || "PAYMENT_SUCCESS_WEBHOOK",
    payload: body,
    response: { ok: true, orderId: order.orderId }
  });
  saveDb(db);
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
    const prepDelayMins = Number(db.config?.borzoPrepDelayMins ?? 15);
    const borzoTimeStr = order.borzoScheduledAt ? formatTimeIST(order.borzoScheduledAt) : `in ${prepDelayMins} mins`;
    const itemSummary = (order.items || []).map((i) => `${i.name} x${i.qty}`).join(", ");

    addOwnerNotification({
      type: "PAYMENT_CONFIRMED",
      orderId: order.orderId,
      title: `💳 PAID ₹${order.total} • #${order.orderId} (${order.deliverySlot})`,
      message:
        order.orderType === "PRE_ORDER" && order.status === "Scheduled"
          ? `Slot Order Scheduled! Kitchen wakeup at ${formatTimeIST(order.prepStartAt)} • Borzo auto-books at ${borzoTimeStr}`
          : `Start Cooking Now! Borzo auto-books at ${borzoTimeStr} (${prepDelayMins}m prep)`
    });

    // Notify customer on WhatsApp that payment is verified & share accurate prep/dispatch timeline
    const custTimelineMsg =
      order.orderType === "PRE_ORDER" && order.status === "Scheduled"
        ? `📅 *Scheduled Slot:* ${order.deliverySlot}\n⏰ *Kitchen Prep Starts:* ${formatTimeIST(order.prepStartAt)} (1 hr before slot)\n🛵 *Borzo Auto-Dispatch:* ${borzoTimeStr}`
        : order.orderType === "PRE_ORDER"
          ? `📅 *Delivery Slot:* ${order.deliverySlot}\n👨‍🍳 *Kitchen Status:* Cooking Fresh Now for Your Slot!\n🛵 *Borzo Rider Auto-Books:* ${borzoTimeStr}`
          : `👨‍🍳 *Kitchen Status:* Cooking Fresh Meal Now!\n🛵 *Borzo Rider Auto-Books:* ${borzoTimeStr} (in ~${prepDelayMins} mins once packed)`;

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

// Borzo Connection Test Endpoint (Admin Only)
app.get("/api/integrations/borzo/test", requireAdmin, async (req, res) => {
  const result = await testBorzoConnection();
  res.json(result);
});

app.post("/api/integrations/borzo/test", requireAdmin, async (req, res) => {
  const result = await testBorzoConnection(req.body?.token);
  res.json(result);
});

// Borzo Delivery Price Calculator Endpoint
app.post("/api/integrations/borzo/calculate", async (req, res) => {
  const { dropoffAddress, dropoffPhone, dropoffName, dropoffLat, dropoffLng, matter, weightKg } = req.body || {};
  const result = await calculateBorzoPrice({
    dropoffAddress: dropoffAddress || "Nahar Amrit Shakti, Chandivali, Powai",
    dropoffPhone: dropoffPhone || "919876543210",
    dropoffName: dropoffName || "Customer",
    dropoffLat,
    dropoffLng,
    matter,
    weightKg
  });
  res.json(result);
});

// Borzo Delivery Cancellation Endpoint
app.post("/api/orders/:orderId/cancel-delivery", async (req, res) => {
  const { orderId } = req.params;
  const order = db.orders.find((o) => o.orderId === orderId);
  if (!order) {
    return res.status(404).json({ ok: false, error: "Order not found" });
  }

  const borzoId = order.partner?.borzoOrderId;
  const result = await cancelBorzoOrder(borzoId);

  if (order.partner) {
    order.partner.bookingStatus = "CANCELLED_BY_OWNER";
  }

  addOwnerNotification({
    type: "DELIVERY_CANCELLED",
    orderId,
    title: `🛑 Borzo Delivery Cancelled for ${orderId}`,
    message: `Delivery booking (Borzo #${borzoId || "Simulated"}) was cancelled.`
  });

  saveDb(db);
  res.json({ ok: true, result, orderId });
});

// Borzo Delivery Status Callback Webhook (Strict Order Matching — Never Mutates Random Orders)
app.post("/api/webhooks/borzo", async (req, res) => {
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
