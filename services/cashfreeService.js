/**
 * Cashfree Payment Gateway (PG API v2023-08-01) Integration Service
 * Supports 0%-MDR UPI + Instant Auto-Verified Checkout alongside Direct UPI QR.
 */

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { db } = require("../data/store");

try {
  const envPath = path.join(__dirname, "..", ".env");
  if (fs.existsSync(envPath)) {
    const parsedEnv = {};
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const m = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (m) {
        let val = m[2].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        } else {
          val = val.replace(/\s+#.*$/, "").trim();
        }
        parsedEnv[m[1]] = val;
      }
    }
    for (const [k, v] of Object.entries(parsedEnv)) {
      if (v && (!process.env[k] || String(process.env[k]).includes("your_"))) {
        process.env[k] = v;
      }
    }
  }
} catch (_) {}

const CASHFREE_URLS = {
  sandbox: "https://sandbox.cashfree.com/pg",
  production: "https://api.cashfree.com/pg"
};

function getCashfreeCredentials() {
  const cfg = db.config || {};
  const appId = String(process.env.CASHFREE_APP_ID || cfg.cashfreeAppId || "").trim();
  const secretKey = String(process.env.CASHFREE_SECRET_KEY || cfg.cashfreeSecretKey || "").trim();
  const rawEnv = String(process.env.CASHFREE_ENV || cfg.cashfreeEnv || "production").toLowerCase().trim();
  const env = rawEnv === "sandbox" || rawEnv === "test" ? "sandbox" : "production";
  const enabled =
    cfg.cashfreeEnabled !== false &&
    Boolean(appId && secretKey && !appId.includes("your_") && !secretKey.includes("your_"));
  return {
    enabled,
    appId,
    secretKey,
    env,
    baseUrl: CASHFREE_URLS[env]
  };
}

function isCashfreeConfigured() {
  return getCashfreeCredentials().enabled;
}

/**
 * Creates or fetches a Cashfree Order & payment_session_id for JS v3 Checkout
 */
async function createCashfreeOrderSession({ orderId, amount, customerName, customerPhone, returnUrl, notifyUrl }) {
  const creds = getCashfreeCredentials();
  if (!creds.enabled) {
    return { ok: false, configured: false, error: "Cashfree credentials are not configured." };
  }

  const numAmount = Number(Number(amount || 0).toFixed(2));
  if (!Number.isFinite(numAmount) || numAmount <= 0) {
    return { ok: false, configured: true, error: "Invalid payment amount (must be > 0)." };
  }

  const cfOrderId = `${orderId}_${Date.now().toString(36)}`;
  const digits = String(customerPhone || "").replace(/\D/g, "");
  const clean10 = digits.length >= 10 ? digits.slice(-10) : "9876543210";

  const payload = {
    order_id: cfOrderId,
    order_amount: numAmount,
    order_currency: "INR",
    order_note: `Gaav Curry Order #${orderId}`,
    customer_details: {
      customer_id: `CUST_${clean10}`,
      customer_name: String(customerName || "Gaav Curry Customer").slice(0, 60),
      customer_phone: clean10
    },
    order_meta: {
      ...(returnUrl ? { return_url: returnUrl } : {}),
      ...(notifyUrl ? { notify_url: notifyUrl } : {}),
      payment_methods: "upi,cc,dc,nb"
    },
    order_tags: {
      gaavcurry_order_id: String(orderId)
    }
  };

  try {
    const resp = await fetch(`${creds.baseUrl}/orders`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-version": "2023-08-01",
        "x-client-id": creds.appId,
        "x-client-secret": creds.secretKey
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000)
    });
    const rawText = await resp.text();
    let data = {};
    try { data = rawText ? JSON.parse(rawText) : {}; } catch (_) {}
    if (resp.ok && data.payment_session_id) {
      return {
        ok: true,
        configured: true,
        env: creds.env,
        cfOrderId: data.order_id || cfOrderId,
        paymentSessionId: data.payment_session_id,
        raw: data
      };
    }
    return {
      ok: false,
      configured: true,
      error: data.message || "Cashfree rejected order session creation.",
      raw: data
    };
  } catch (err) {
    return { ok: false, configured: true, error: err.message };
  }
}

/**
 * Authoritatively checks with Cashfree REST API whether cfOrderId is PAID
 */
async function verifyCashfreeOrderPaid(cfOrderId) {
  const creds = getCashfreeCredentials();
  if (!creds.enabled || !cfOrderId) {
    return { ok: false, paid: false, error: "Cashfree not configured or missing cfOrderId." };
  }

  try {
    const resp = await fetch(`${creds.baseUrl}/orders/${encodeURIComponent(cfOrderId)}`, {
      method: "GET",
      headers: {
        "x-api-version": "2023-08-01",
        "x-client-id": creds.appId,
        "x-client-secret": creds.secretKey
      },
      signal: AbortSignal.timeout(10000)
    });
    const rawText = await resp.text();
    let data = {};
    try { data = rawText ? JSON.parse(rawText) : {}; } catch (_) {}
    if (!resp.ok) {
      return { ok: false, paid: false, error: data.message || `Cashfree lookup failed (HTTP ${resp.status})` };
    }
    const isPaid =
      String(data.order_status || "").toUpperCase() === "PAID" &&
      (!data.order_currency || String(data.order_currency).toUpperCase() === "INR");
    return {
      ok: true,
      paid: isPaid,
      orderStatus: data.order_status,
      cfOrderId: data.order_id,
      gaavCurryOrderId: data.order_tags?.gaavcurry_order_id || String(cfOrderId).split("_")[0],
      amount: data.order_amount,
      raw: data
    };
  } catch (err) {
    return { ok: false, paid: false, error: err.message };
  }
}

/**
 * Verifies Cashfree Webhook HMAC-SHA256 Signature (x-webhook-timestamp + rawBody)
 */
function verifyCashfreeWebhookSignature(rawBody, signatureHeader, timestampHeader) {
  const creds = getCashfreeCredentials();
  if (!creds.secretKey) {
    return { verified: false, mode: "NO_SECRET_CONFIGURED" };
  }
  if (!signatureHeader || !timestampHeader || rawBody === undefined || rawBody === null) {
    return { verified: false, mode: "MISSING_HEADERS" };
  }
  const tsNum = Number(timestampHeader);
  if (Number.isFinite(tsNum)) {
    const tsMs = tsNum > 1e12 ? tsNum : tsNum * 1000;
    if (Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
      return { verified: false, mode: "TIMESTAMP_EXPIRED" };
    }
  }
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody);
  const signedPayload = `${timestampHeader}${bodyStr}`;
  const expected = crypto.createHmac("sha256", creds.secretKey).update(signedPayload).digest("base64");
  const a = Buffer.from(String(signatureHeader));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { verified: false, mode: "SIGNATURE_MISMATCH" };
  }
  return { verified: true, mode: "HMAC_VERIFIED" };
}

module.exports = {
  getCashfreeCredentials,
  isCashfreeConfigured,
  createCashfreeOrderSession,
  verifyCashfreeOrderPaid,
  verifyCashfreeWebhookSignature
};
