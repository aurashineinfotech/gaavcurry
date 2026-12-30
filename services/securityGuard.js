/**
 * Gaav Curry Zero-Loophole Security Guard Module
 * - Constant-time PIN & HMAC verification (timing-attack safe)
 * - IP Brute-Force Lockout on PIN Login (5 wrong attempts -> 15-min IP lock)
 * - Public Endpoint Rate Limiting (anti-flood / anti-spam)
 * - Cryptographic Invoice Access Keys (?k=...) preventing sequential order scraping
 * - Strict HTTP Security Headers & Anti-Clickjacking CSP
 */

const crypto = require("crypto");

const PIN_MAX_FAILED_ATTEMPTS = 5;
const PIN_LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

const _pinFailedAttempts = new Map(); // ip -> { count, firstFailedAt, lockedUntil }
const _endpointRateBuckets = new Map(); // `${bucket}:${ip}` -> { count, resetAt }

// Periodic cleanup of expired rate-limit entries every 10 minutes
const _cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of _pinFailedAttempts.entries()) {
    const expiry = rec.lockedUntil || rec.firstFailedAt + PIN_LOCKOUT_WINDOW_MS;
    if (now > expiry) _pinFailedAttempts.delete(ip);
  }
  for (const [key, rec] of _endpointRateBuckets.entries()) {
    if (now > rec.resetAt) _endpointRateBuckets.delete(key);
  }
}, 10 * 60 * 1000);
if (typeof _cleanupTimer.unref === "function") _cleanupTimer.unref();

/**
 * Timing-safe string equality check (prevents digit-by-digit PIN timing side-channels)
 */
function timingSafeEqualStr(a, b) {
  const strA = String(a ?? "");
  const strB = String(b ?? "");
  if (!strA || !strB) return false;
  const hashA = crypto.createHash("sha256").update(strA).digest();
  const hashB = crypto.createHash("sha256").update(strB).digest();
  return crypto.timingSafeEqual(hashA, hashB) && strA.length === strB.length;
}

/**
 * Checks if an IP is currently locked out from PIN attempts
 */
function checkPinBruteForce(ip) {
  const key = String(ip || "unknown");
  const rec = _pinFailedAttempts.get(key);
  if (!rec) return { allowed: true, remainingAttempts: PIN_MAX_FAILED_ATTEMPTS };

  const now = Date.now();
  if (rec.lockedUntil && now < rec.lockedUntil) {
    const retryAfterSec = Math.max(1, Math.ceil((rec.lockedUntil - now) / 1000));
    return {
      allowed: false,
      retryAfterSec,
      retryAfterMin: Math.ceil(retryAfterSec / 60)
    };
  }

  if (now - rec.firstFailedAt > PIN_LOCKOUT_WINDOW_MS) {
    _pinFailedAttempts.delete(key);
    return { allowed: true, remainingAttempts: PIN_MAX_FAILED_ATTEMPTS };
  }

  return {
    allowed: true,
    remainingAttempts: Math.max(0, PIN_MAX_FAILED_ATTEMPTS - rec.count)
  };
}

function recordFailedPinAttempt(ip) {
  const key = String(ip || "unknown");
  const now = Date.now();
  let rec = _pinFailedAttempts.get(key);
  if (!rec || now - rec.firstFailedAt > PIN_LOCKOUT_WINDOW_MS) {
    rec = { count: 1, firstFailedAt: now, lockedUntil: 0 };
  } else {
    rec.count += 1;
  }

  if (rec.count >= PIN_MAX_FAILED_ATTEMPTS) {
    rec.lockedUntil = now + PIN_LOCKOUT_WINDOW_MS;
  }
  _pinFailedAttempts.set(key, rec);

  return {
    count: rec.count,
    locked: rec.lockedUntil > now,
    remainingAttempts: Math.max(0, PIN_MAX_FAILED_ATTEMPTS - rec.count),
    retryAfterMin: rec.lockedUntil > now ? Math.ceil((rec.lockedUntil - now) / 60000) : 0
  };
}

function clearFailedPinAttempts(ip) {
  _pinFailedAttempts.delete(String(ip || "unknown"));
}

/**
 * Generic sliding-window rate limiter for public endpoints
 */
function checkRateLimit(bucket, ip, maxRequests = 30, windowMs = 60 * 1000) {
  const key = `${bucket}:${String(ip || "unknown")}`;
  const now = Date.now();
  let rec = _endpointRateBuckets.get(key);
  if (!rec || now > rec.resetAt) {
    if (_endpointRateBuckets.size > 10000) {
      const firstKey = _endpointRateBuckets.keys().next().value;
      if (firstKey !== undefined) _endpointRateBuckets.delete(firstKey);
    }
    rec = { count: 1, resetAt: now + windowMs };
    _endpointRateBuckets.set(key, rec);
    return { allowed: true, remaining: maxRequests - 1 };
  }
  rec.count += 1;
  if (rec.count > maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((rec.resetAt - now) / 1000))
    };
  }
  return { allowed: true, remaining: maxRequests - rec.count };
}

/**
 * Ensures a persistent 256-bit secret exists in db.config for signing customer invoice URLs
 */
function getInvoiceSigningSecret(db, saveDbFn) {
  if (process.env.INVOICE_SIGNING_SECRET) {
    return process.env.INVOICE_SIGNING_SECRET;
  }
  if (!db.config.invoiceSigningSecret) {
    db.config.invoiceSigningSecret = crypto.randomBytes(32).toString("hex");
    if (typeof saveDbFn === "function") {
      saveDbFn(db);
    }
  }
  return db.config.invoiceSigningSecret;
}

function computeInvoiceAccessKey(orderId, db, saveDbFn) {
  const secret = getInvoiceSigningSecret(db, saveDbFn);
  return crypto
    .createHmac("sha256", secret)
    .update(`INVOICE:${String(orderId || "")}`)
    .digest("hex")
    .slice(0, 12);
}

function verifyInvoiceAccessKey(orderId, providedKey, db, saveDbFn) {
  if (!orderId || !providedKey) return false;
  const expected = computeInvoiceAccessKey(orderId, db, saveDbFn);
  return timingSafeEqualStr(String(providedKey).trim(), expected);
}

/**
 * Computes & verifies an HMAC-SHA256 access key bound to a customer's phone number
 * so personalized menu/order-history links cannot be enumerated by changing ?phone=.
 */
function computeCustomerAccessKey(phone, db, saveDbFn) {
  const cleanDigits = String(phone || "").replace(/\D/g, "");
  const secret = getInvoiceSigningSecret(db, saveDbFn);
  return crypto
    .createHmac("sha256", secret)
    .update(`CUSTOMER:${cleanDigits}`)
    .digest("hex")
    .slice(0, 14);
}

function verifyCustomerAccessKey(phone, providedKey, db, saveDbFn) {
  const cleanDigits = String(phone || "").replace(/\D/g, "");
  if (!cleanDigits || !providedKey) return false;
  const expected = computeCustomerAccessKey(cleanDigits, db, saveDbFn);
  return timingSafeEqualStr(String(providedKey).trim(), expected);
}

/**
 * Verifies Meta WhatsApp Cloud API x-hub-signature-256 against WHATSAPP_APP_SECRET or META_APP_SECRET
 */
function verifyMetaWebhookSignature(rawBody, signatureHeader) {
  const secrets = [process.env.WHATSAPP_APP_SECRET, process.env.META_APP_SECRET]
    .map((s) => String(s || "").trim())
    .filter((s) => s && !s.includes("your_whatsapp_app_secret") && !s.includes("your_meta_app_secret"));

  if (secrets.length === 0) {
    return { verified: true, mode: "NO_APP_SECRET_CONFIGURED" };
  }
  if (!signatureHeader || !String(signatureHeader).startsWith("sha256=")) {
    return { verified: false, mode: "MISSING_HUB_SIGNATURE" };
  }
  const provided = String(signatureHeader).trim();
  for (const sec of secrets) {
    const expected =
      "sha256=" +
      crypto
        .createHmac("sha256", sec)
        .update(rawBody || "")
        .digest("hex");
    if (timingSafeEqualStr(expected, provided)) {
      return { verified: true, mode: "LIVE_META_HMAC_SHA256" };
    }
  }
  return {
    verified: false,
    mode: "INVALID_META_HMAC_SHA256"
  };
}

/**
 * Express middleware setting strict HTTP security headers & anti-clickjacking policies
 */
function securityHeadersMiddleware(req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(self)");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'self'; object-src 'none'; base-uri 'self'");

  if (req.path && req.path.startsWith("/api/")) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
  }
  next();
}

module.exports = {
  timingSafeEqualStr,
  checkPinBruteForce,
  recordFailedPinAttempt,
  clearFailedPinAttempts,
  checkRateLimit,
  computeInvoiceAccessKey,
  verifyInvoiceAccessKey,
  computeCustomerAccessKey,
  verifyCustomerAccessKey,
  verifyMetaWebhookSignature,
  securityHeadersMiddleware
};
