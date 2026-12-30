try {
  process.loadEnvFile();
} catch (_) {}

const crypto = require("crypto");
const { db, addWebhookLog, addOwnerNotification, logChatMessage, formatWhatsAppPayloadForChat } = require("../data/store");
const borzoService = require("./borzoService");
const shiprocketService = require("./shiprocketService");

function fetchWithTimeout(url, opts = {}, ms = 10000) {
  return fetch(url, { ...opts, signal: opts.signal || AbortSignal.timeout(ms) });
}

function normalizePhone(phone) {
  let digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "919876543210";
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) return "91" + digits;
  return digits;
}

/**
 * Checks whether real API credentials are set in environment variables (.env)
 */
function getIntegrationReadiness() {
  const hasWhatsAppCloud = !!(
    process.env.WHATSAPP_ACCESS_TOKEN &&
    process.env.WHATSAPP_PHONE_NUMBER_ID &&
    !process.env.WHATSAPP_ACCESS_TOKEN.includes("your_meta_cloud_api")
  );
  const hasBspApi = !!(process.env.BSP_API_URL && process.env.BSP_API_KEY);
  const hasRazorpay = !!(
    process.env.RAZORPAY_KEY_ID &&
    process.env.RAZORPAY_KEY_SECRET &&
    !process.env.RAZORPAY_KEY_ID.includes("your_key_id")
  );
  const hasPorter = !!(
    process.env.PORTER_API_KEY &&
    !process.env.PORTER_API_KEY.includes("your_api_key")
  );
  const hasBorzo = borzoService.isBorzoConfigured();
  const hasShiprocket = shiprocketService.getShiprocketCreds().configured;
  const rawDeliveryProvider = String(db?.config?.deliveryApi?.provider || process.env.DELIVERY_PROVIDER || "SIMULATED").toUpperCase();
  const activeDeliveryProvider = rawDeliveryProvider === "BORZO" ? "SHIPROCKET_QUICK" : rawDeliveryProvider;
  const borzoEnv = (process.env.BORZO_ENV || "live").toLowerCase();
  const borzoUrl = borzoService.getBorzoApiBaseUrl();

  return {
    delivery: {
      activeProvider: activeDeliveryProvider,
      hasBorzo: false,
      hasPorter,
      hasShiprocket,
      isLiveConfigured:
        (activeDeliveryProvider === "SHIPROCKET_QUICK" && hasShiprocket) ||
        (activeDeliveryProvider === "PORTER" && hasPorter)
    },
    whatsapp: {
      codeWired: true,
      stateMachineSteps: 9,
      isConfigured: hasWhatsAppCloud || hasBspApi,
      statusLabel: hasWhatsAppCloud || hasBspApi ? "Connected" : "WhatsApp API is not set up",
      mode: hasWhatsAppCloud
        ? "LIVE_META_CLOUD_API"
        : hasBspApi
          ? "LIVE_BSP_API"
          : "NOT_CONFIGURED",
      isLiveKeysPresent: hasWhatsAppCloud || hasBspApi
    },
    razorpay: {
      codeWired: true,
      hmacVerificationWired: true,
      mode: hasRazorpay
        ? "LIVE_RAZORPAY_API"
        : "SIMULATION_READY (Add RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in .env)",
      isLiveKeysPresent: hasRazorpay
    },
    borzo: {
      codeWired: true,
      ownerFallbackAlertWired: true,
      mode: hasBorzo
        ? (borzoEnv === "test" ? `TEST_BORZO_API (${borzoUrl})` : `LIVE_BORZO_API (${borzoUrl})`)
        : "SIMULATION_READY (Add BORZO_AUTH_TOKEN in .env)",
      isLiveKeysPresent: hasBorzo,
      environment: borzoEnv,
      baseUrl: borzoUrl
    },
    porter: {
      codeWired: true,
      ownerFallbackAlertWired: true,
      mode: hasPorter
        ? "LIVE_PORTER_API"
        : "SIMULATION_READY (Add PORTER_API_KEY in .env)",
      isLiveKeysPresent: hasPorter
    },
    databaseAndDashboard: {
      codeWired: true,
      mode: "LIVE_SQLITE_WAL (Indexed Native C++ SQLite3 WAL + Auto-Migrated)"
    }
  };
}

/**
 * 1. Outbound WhatsApp Sender (Meta Cloud API v20.0 + BSP WATI/AiSensy fallback)
 */
async function sendWhatsAppMessage(toPhone, messagePayload, options = {}) {
  const cleanPhone = normalizePhone(toPhone);
  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: cleanPhone,
    ...messagePayload
  };

  const formattedChatText = formatWhatsAppPayloadForChat(payload);
  const ownerPhoneClean = normalizePhone(db.config?.ownerPhone || process.env.OWNER_WHATSAPP_NUMBER || "");
  const isInternalOwnerAlert =
    cleanPhone === ownerPhoneClean &&
    /^(🛎️|⏳ \*AUTO RUSH GUARD|🐟 \*Good Morning!|📊 \*Gaav Curry Daily Closing Summary|✅ \*Payment Approved|🛵 \*Borzo Auto-Booked|🛵 \*Borzo Rider Tracking Alert|💬 \*Customer Enquiry|⚠️|🚨)/.test(formattedChatText);

  const recordOutgoingChat = (wamid = null) => {
    if (options.skipChatLog || isInternalOwnerAlert || !formattedChatText) return;
    logChatMessage({
      phone: cleanPhone,
      direction: "outgoing",
      sender: options.senderLabel || "🤖 Gaav Curry Bot",
      text: formattedChatText,
      wamid
    });
  };

  if (messagePayload?.type === "template" && db.config?.disableAllTemplates !== false) {
    console.log(`[WhatsApp] Template '${messagePayload?.template?.name || ""}' skipped (all templates paused).`);
    return { ok: false, paused: true, error: "All WhatsApp templates are currently paused." };
  }

  if (
    !options.forceSend &&
    (db.config?.whatsappBotEnabled === false || db.config?.automations?.whatsappBotEnabled === false)
  ) {
    addWebhookLog({
      source: "OUTBOUND_WHATSAPP_BLOCKED",
      phone: cleanPhone,
      reason: "WhatsApp Operations / Bot is turned OFF in Automations"
    });
    return { ok: false, blocked: true, reason: "WHATSAPP_DISABLED" };
  }

  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || "";
  const apiVersion = process.env.WHATSAPP_API_VERSION || "v21.0";
  const isLiveMeta = token && phoneNumberId && !token.includes("your_meta_cloud_api");

  if (isLiveMeta) {
    try {
      const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;
      const resp = await fetchWithTimeout(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });
      const rawTxt = await resp.text();
      let data = {};
      try { data = rawTxt ? JSON.parse(rawTxt) : {}; } catch (_) { data = { rawText: rawTxt.slice(0, 200) }; }
      addWebhookLog({
        source: "OUTBOUND_WHATSAPP_LIVE",
        event: `Sent to ${cleanPhone} (${payload.type})`,
        payload,
        response: data
      });
      if (resp.ok) {
        recordOutgoingChat(data?.messages?.[0]?.id || null);
      }
      return {
        ok: resp.ok,
        live: true,
        data,
        ...(resp.ok ? {} : { error: data?.error?.message || `HTTP ${resp.status}` }),
        payload
      };
    } catch (err) {
      addWebhookLog({
        source: "OUTBOUND_WHATSAPP_ERROR",
        event: `Failed sending to ${cleanPhone}`,
        payload,
        response: { error: err.message }
      });
      return { ok: false, live: true, error: err.message, payload };
    }
  }

  // If BSP_API_URL is configured (WATI / AiSensy / Interakt custom endpoint)
  if (process.env.BSP_API_URL && process.env.BSP_API_KEY) {
    try {
      const resp = await fetchWithTimeout(process.env.BSP_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.BSP_API_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });
      const data = await resp.json();
      if (resp.ok) recordOutgoingChat(data?.id || null);
      return { ok: resp.ok, live: true, bsp: true, data, payload };
    } catch (err) {
      return { ok: false, live: true, bsp: true, error: err.message, payload };
    }
  }

  // Simulation mode when keys are not yet inserted
  addWebhookLog({
    source: "OUTBOUND_WHATSAPP_READY",
    event: `Prepared for ${cleanPhone} (${payload.type}) [Waiting for .env keys]`,
    payload,
    response: { status: "QUEUED_IN_SIMULATOR", to: cleanPhone }
  });
  recordOutgoingChat(null);

  return { ok: true, live: false, simulated: true, payload };
}

/**
 * 2. Real Razorpay Payment Link Generator (POST https://api.razorpay.com/v1/payment_links)
 */
async function createRazorpayPaymentLink({ orderId, amountRupees, customerName, customerPhone, description }) {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const isLiveRazorpay = keyId && keySecret && !keyId.includes("your_key_id");

  const rzpPayload = {
    upi_link: false,
    amount: Math.round(Number(amountRupees) * 100), // in paise
    currency: "INR",
    accept_partial: false,
    reference_id: orderId,
    description: description || `Gaav Curry Chandivali Order ${orderId}`,
    customer: {
      name: customerName || "Gaav Curry Customer",
      contact: "+" + normalizePhone(customerPhone)
    },
    notify: {
      sms: true,
      whatsapp: true
    },
    reminder_enable: true,
    notes: {
      restaurant: "Gaav Curry - Chav Maharashtrachi (Chandivali)",
      orderId
    }
  };

  if (isLiveRazorpay) {
    try {
      const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
      const resp = await fetchWithTimeout("https://api.razorpay.com/v1/payment_links", {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(rzpPayload)
      });
      const rawTxt = await resp.text();
      let data = {};
      try { data = rawTxt ? JSON.parse(rawTxt) : {}; } catch (_) {}
      if (resp.ok && data.short_url) {
        return {
          ok: true,
          live: true,
          linkId: data.id,
          shortUrl: data.short_url,
          raw: data
        };
      }
      throw new Error(data?.error?.description || `Razorpay link creation failed (HTTP ${resp.status})`);
    } catch (err) {
      return {
        ok: false,
        live: true,
        error: err.message,
        linkId: null,
        shortUrl: null
      };
    }
  }

  return {
    ok: true,
    live: false,
    linkId: `plink_GaaV_${orderId}`,
    shortUrl: `https://rzp.io/i/gaavcurry-${orderId.toLowerCase()}`
  };
}

/**
 * 3. Razorpay Webhook HMAC-SHA256 Signature Verification
 */
function verifyRazorpaySignature(rawBodyString, signatureHeader) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || secret.includes("your_razorpay_webhook_secret")) {
    return { verified: true, mode: "SIMULATION_NO_SECRET_SET" };
  }
  if (!signatureHeader) {
    return { verified: false, mode: "MISSING_SIGNATURE_HEADER" };
  }
  const expected = crypto.createHmac("sha256", secret).update(rawBodyString).digest("hex");
  return {
    verified: expected === signatureHeader,
    mode: "LIVE_HMAC_SHA256"
  };
}

/**
 * 4. Real Porter / Borzo Business API Delivery Booking + Automatic Owner Fallback Alert
 */
async function bookPorterDelivery({ orderId, customer, otp }) {
  const ridersPool = [
    { name: "Ramesh Kadam", phone: "+91 98214 55102", bike: "MH-02-FK-4819", rating: "4.8 ★" },
    { name: "Santosh Sawant", phone: "+91 98672 33419", bike: "MH-03-CP-9104", rating: "4.9 ★" },
    { name: "Mangesh Shinde", phone: "+91 97691 88210", bike: "MH-02-DZ-2271", rating: "4.7 ★" },
    { name: "Pravin Jadhav", phone: "+91 98190 77412", bike: "MH-03-EL-6315", rating: "4.8 ★" }
  ];

  if (!db.config.autoAssignPorter) {
    return {
      provider: "Manual Owner Dispatch",
      name: "Owner will book Porter manually",
      phone: "",
      bike: "Pending manual assignment",
      rating: "—",
      trackingUrl: "",
      bookingStatus: "MANUAL_MODE"
    };
  }

  if (db.config.simulatePorterFailure) {
    return {
      ok: false,
      provider: "Porter Business API",
      name: "⚠️ Auto-Book Failed — Pending Manual Porter Booking",
      phone: "",
      bike: "Manual Dispatch Required",
      rating: "—",
      trackingUrl: "",
      bookingStatus: "FAILED_MANUAL_NEEDED"
    };
  }

  const porterKey = process.env.PORTER_API_KEY;
  const isLivePorter = porterKey && !porterKey.includes("your_api_key");

  if (isLivePorter) {
    try {
      const porterBase = process.env.PORTER_API_BASE_URL || "https://pfe-apigw.porter.in";
      const porterPayload = {
        request_id: `GAAVCURRY_${orderId}_${Date.now()}`,
        delivery_instructions: {
          instructions_list: [
            { type: "text", description: `Gaav Curry Food Order ${orderId}. Delivery OTP: ${otp}` }
          ]
        },
        pickup_details: {
          address: {
            apartment_address: "Shop No 2, Gaav Curry Kitchen",
            street_address1: process.env.PORTER_PICKUP_ADDRESS || "Nahar Amrit Shakti Road, Chandivali, Powai",
            city: "Mumbai",
            state: "Maharashtra",
            pincode: "400072",
            country: "India",
            lat: Number(process.env.PORTER_PICKUP_LAT) || 19.1149,
            lng: Number(process.env.PORTER_PICKUP_LNG) || 72.8935,
            contact_details: {
              name: "Gaav Curry Chandivali Kitchen",
              phone_number: "+" + normalizePhone(db.config.ownerPhone)
            }
          }
        },
        drop_details: {
          address: {
            apartment_address: customer.address,
            street_address1: customer.landmark || customer.areaName,
            city: "Mumbai",
            state: "Maharashtra",
            pincode: "400072",
            country: "India",
            contact_details: {
              name: customer.name,
              phone_number: "+" + normalizePhone(customer.phone)
            }
          }
        }
      };

      const resp = await fetchWithTimeout(`${porterBase}/v1/orders/create`, {
        method: "POST",
        headers: {
          "x-api-key": porterKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(porterPayload)
      });
      const data = await resp.json();

      if (resp.ok && data.order_id) {
        return {
          provider: "Porter Business API (Live)",
          porterOrderId: data.order_id,
          name: data.partner_info?.name || "Porter Partner Assigned",
          phone: data.partner_info?.mobile || "+91 98214 55102",
          bike: data.partner_info?.vehicle_number || "2-Wheeler Assigned",
          rating: "4.8 ★",
          trackingUrl: data.tracking_url || `https://porter.in/track/${data.order_id}`,
          bookingStatus: "AUTO_ASSIGNED"
        };
      }
      throw new Error(data?.message || "Porter API rejected booking");
    } catch (err) {
      addOwnerNotification({
        type: "PORTER_API_FAILED",
        orderId,
        title: `🚨 LIVE PORTER API ERROR for ${orderId} — Manual Booking Required!`,
        message: `Porter API Error: ${err.message}. Please book Porter manually from Owner Dashboard.`
      });
      return {
        ok: false,
        provider: "Porter Business API",
        name: "⚠️ Auto-Book Failed — Pending Manual Porter Booking",
        phone: "",
        bike: "Manual Dispatch Required",
        rating: "—",
        trackingUrl: "",
        bookingStatus: "FAILED_MANUAL_NEEDED",
        error: err.message
      };
    }
  }

  // Default Simulation Rider Assignment
  const picked = ridersPool[db.orders.length % ridersPool.length];
  return {
    ok: true,
    provider: "Porter Business API",
    name: picked.name,
    phone: picked.phone,
    bike: picked.bike,
    rating: picked.rating,
    trackingUrl: `https://porter.in/track/${orderId}`,
    bookingStatus: "AUTO_ASSIGNED"
  };
}

/**
 * 5. Unified Delivery Dispatcher (Hybrid Own Rider + Shiprocket Quick / Borzo / Porter / Simulated)
 */
async function bookDelivery({ orderId, customer, items = [], otp, totalAmount }) {
  const dCfg = db?.config?.deliveryApi || {};
  const distKm = Number(customer?.distanceKm || 0);
  const ownMax = Number(dCfg.ownRiderMaxKm || 0);
  if (dCfg.ownRiderEnabled && ownMax > 0 && distKm > 0 && distKm <= ownMax) {
    return {
      ok: true,
      simulated: false,
      provider: "Own Kitchen Rider",
      name: dCfg.ownRiderName || "🏠 Own Kitchen Rider",
      phone: dCfg.ownRiderPhone || process.env.BORZO_PICKUP_PHONE || "",
      bike: `In-House Rider (<= ${ownMax} km)`,
      rating: "5.0 ★",
      trackingUrl: "",
      bookingStatus: "AUTO_ASSIGNED"
    };
  }

  const rawProv = String(dCfg.provider || process.env.DELIVERY_PROVIDER || "SIMULATED").toUpperCase();
  const provider = rawProv === "BORZO" ? "SHIPROCKET_QUICK" : rawProv;

  if (provider === "SHIPROCKET_QUICK" && shiprocketService.getShiprocketCreds().configured) {
    try {
      return await shiprocketService.bookShiprocketQuickOrder({
        orderId,
        customer,
        items,
        total: totalAmount,
        pickup: {
          name: dCfg.pickupName || process.env.BORZO_PICKUP_NAME,
          phone: dCfg.pickupPhone || process.env.BORZO_PICKUP_PHONE,
          address: dCfg.pickupAddress || process.env.BORZO_PICKUP_ADDRESS,
          lat: dCfg.pickupLat || process.env.BORZO_PICKUP_LAT,
          lng: dCfg.pickupLng || process.env.BORZO_PICKUP_LNG
        }
      });
    } catch (err) {
      addOwnerNotification({
        type: "SHIPROCKET_API_FAILED",
        orderId,
        title: `🚨 Shiprocket Quick Error for ${orderId} — Manual Booking Required`,
        message: `Shiprocket Error: ${err.message}`
      });
      return {
        ok: false,
        provider: "Shiprocket Quick",
        name: "⚠️ Shiprocket Failed — Pending Manual Dispatch",
        phone: "",
        bike: "Manual Dispatch Required",
        rating: "—",
        trackingUrl: "",
        bookingStatus: "FAILED_MANUAL_NEEDED",
        error: err.message
      };
    }
  }

  if (provider === "PORTER" && process.env.PORTER_API_KEY && !process.env.PORTER_API_KEY.includes("your_api_key")) {
    return bookPorterDelivery({ orderId, customer, otp });
  }

  return {
    ok: false,
    provider: "Shiprocket Quick",
    name: "⚠️ Shiprocket Quick Not Configured",
    phone: "",
    bike: "Manual Dispatch Required",
    rating: "—",
    trackingUrl: "",
    bookingStatus: "FAILED_MANUAL_NEEDED",
    error: "Shiprocket Quick credentials not configured (Borzo removed)."
  };
}

async function uploadWhatsAppMedia(buffer, filename, mimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || "";
  const apiVersion = process.env.WHATSAPP_API_VERSION || "v21.0";
  const isLiveMeta = token && phoneNumberId && !token.includes("your_meta_cloud_api");
  if (!isLiveMeta || !buffer) return null;
  try {
    const fd = new FormData();
    fd.append("messaging_product", "whatsapp");
    fd.append("type", mimeType);
    fd.append("file", new Blob([buffer], { type: mimeType }), filename);
    const resp = await fetchWithTimeout(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: fd
    });
    const data = await resp.json();
    return resp.ok && data?.id ? data.id : null;
  } catch (_) {
    return null;
  }
}

module.exports = {
  normalizePhone,
  getIntegrationReadiness,
  sendWhatsAppMessage,
  uploadWhatsAppMedia,
  createRazorpayPaymentLink,
  verifyRazorpaySignature,
  bookDelivery,
  bookPorterDelivery,
  borzoService,
  shiprocketService,
  bookBorzoDelivery: borzoService.bookBorzoDelivery,
  calculateBorzoPrice: borzoService.calculateBorzoPrice,
  testBorzoConnection: borzoService.testBorzoConnection,
  cancelBorzoOrder: borzoService.cancelBorzoOrder,
  getBorzoOrderInfo: borzoService.getBorzoOrderInfo,
  isBorzoConfigured: borzoService.isBorzoConfigured
};
