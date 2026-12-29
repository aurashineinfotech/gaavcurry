/**
 * Borzo (formerly WeFast) Business API v1.8 Integration Module
 * Real hyper-local 2-wheeler food delivery automation for Gaav Curry Chandivali Kitchen
 * Official Documentation: https://borzodelivery.com/in/api
 */

try {
  process.loadEnvFile();
} catch (_) {}

const { db, addWebhookLog, addOwnerNotification } = require("../data/store");

function fetchWithTimeout(url, opts = {}, ms = 10000) {
  return fetch(url, { ...opts, signal: opts.signal || AbortSignal.timeout(ms) });
}
const {
  resolveMumbaiLocation,
  calculateDeliveryCharge,
  MAX_DELIVERY_RADIUS_KM
} = require("./mumbaiDeliveryService");

// Regional Endpoints for Borzo Business API
const BORZO_URLS = {
  test: "https://robotapitest-in.borzodelivery.com/api/business/1.8",
  live: "https://robot-in.borzodelivery.com/api/business/1.8"
};

/**
 * Normalizes phone number into Borzo's expected format (digits only, e.g. 919820112233)
 */
function normalizePhoneDigits(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "919820112233";
  if (digits.length === 10) return "91" + digits;
  return digits;
}

/**
 * Returns current active Borzo API Base URL based on BORZO_ENV or override
 */
function getBorzoApiBaseUrl() {
  if (process.env.BORZO_API_URL) {
    return process.env.BORZO_API_URL.replace(/\/+$/, "");
  }
  const env = (process.env.BORZO_ENV || "live").toLowerCase();
  return BORZO_URLS[env] || BORZO_URLS.live;
}

/**
 * Checks whether live or sandbox Borzo token is configured
 */
function isBorzoConfigured() {
  const token = process.env.BORZO_AUTH_TOKEN;
  return !!(token && !token.includes("your_borzo_auth_token") && token.trim().length > 10);
}

/**
 * Default kitchen pickup location (Gaav Curry Chandivali)
 */
function getPickupLocationConfig() {
  return {
    address: process.env.BORZO_PICKUP_ADDRESS || "Shop No 2, Chandivali Farm Rd, opp. Boomrang, Chandivali, Powai, Mumbai, Maharashtra 400072",
    contact_person: {
      name: process.env.BORZO_PICKUP_NAME || "Gaav Curry Kitchen Chandivali",
      phone: normalizePhoneDigits(process.env.BORZO_PICKUP_PHONE || db.config.ownerPhone || "919820112233")
    },
    latitude: Number(process.env.BORZO_PICKUP_LAT) || 19.1149,
    longitude: Number(process.env.BORZO_PICKUP_LNG) || 72.8935
  };
}

/**
 * 1. Test Borzo API Connection via GET /client
 * Verifies token validity, client name, and balance
 */
async function testBorzoConnection(customToken = null) {
  const token = customToken || process.env.BORZO_AUTH_TOKEN;
  const baseUrl = getBorzoApiBaseUrl();

  if (!token || token.includes("your_borzo_auth_token")) {
    return {
      ok: false,
      configured: false,
      message: "BORZO_AUTH_TOKEN is not configured in .env",
      baseUrl
    };
  }

  try {
    const resp = await fetchWithTimeout(`${baseUrl}/client`, {
      method: "GET",
      headers: {
        "X-DV-Auth-Token": token.trim(),
        "Content-Type": "application/json"
      }
    });

    const data = await resp.json();

    if (resp.ok && data.is_successful) {
      return {
        ok: true,
        configured: true,
        baseUrl,
        client: data.client || data,
        message: "Borzo API connected successfully!"
      };
    }

    return {
      ok: false,
      configured: true,
      statusCode: resp.status,
      baseUrl,
      error: data.parameter_errors || data.errors || data.message || "Failed to authenticate with Borzo API"
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      baseUrl,
      error: err.message
    };
  }
}

/**
 * 2. Calculate Order Delivery Cost via POST /calculate-order
 */
async function calculateBorzoPrice({ dropoffAddress, dropoffPhone, dropoffName, dropoffLat, dropoffLng, matter, weightKg }) {
  const pickup = getPickupLocationConfig();
  const baseUrl = getBorzoApiBaseUrl();
  const token = process.env.BORZO_AUTH_TOKEN;

  const points = [
    {
      address: pickup.address,
      contact_person: pickup.contact_person,
      latitude: pickup.latitude,
      longitude: pickup.longitude
    },
    {
      address: dropoffAddress,
      contact_person: {
        name: dropoffName || "Customer",
        phone: normalizePhoneDigits(dropoffPhone)
      },
      ...(dropoffLat && dropoffLng ? { latitude: Number(dropoffLat), longitude: Number(dropoffLng) } : {})
    }
  ];

  const payload = {
    type: "standard",
    matter: matter || "Hot Food Parcel (Gaav Curry Chandivali)",
    vehicle_type_id: Number(process.env.BORZO_VEHICLE_TYPE_ID) || 8, // 8 = Motorbike in Borzo API
    total_weight_kg: Number(weightKg) || 2,
    points
  };

  if (!isBorzoConfigured()) {
    const loc = resolveMumbaiLocation(
      dropoffLat && dropoffLng ? { latitude: dropoffLat, longitude: dropoffLng } : dropoffAddress,
      0
    );
    return {
      ok: loc.eligible,
      simulated: true,
      eligible: loc.eligible,
      currency: "INR",
      deliveryFee: loc.deliveryCharge,
      deliveryTimeMinutes: Math.round(30 + loc.distanceKm * 2),
      distanceKm: loc.distanceKm,
      locality: loc.locality,
      message: loc.eligible
        ? `Borzo Express Mumbai Delivery (${loc.distanceKm} km • ${loc.locality})`
        : `Location exceeds ${MAX_DELIVERY_RADIUS_KM} km delivery radius (${loc.distanceKm} km)`
    };
  }

  try {
    const resp = await fetchWithTimeout(`${baseUrl}/calculate-order`, {
      method: "POST",
      headers: {
        "X-DV-Auth-Token": token.trim(),
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    const data = await resp.json();

    if (resp.ok && data.is_successful && data.order) {
      return {
        ok: true,
        simulated: false,
        eligible: true,
        deliveryFee: Number(data.order.payment_amount || data.order.delivery_fee_amount || 0),
        currency: "INR",
        raw: data.order
      };
    }

    throw new Error(JSON.stringify(data.parameter_errors || data.errors || data));
  } catch (err) {
    const loc = resolveMumbaiLocation(
      dropoffLat && dropoffLng ? { latitude: dropoffLat, longitude: dropoffLng } : dropoffAddress,
      0
    );
    return {
      ok: loc.eligible,
      simulated: true,
      eligible: loc.eligible,
      currency: "INR",
      deliveryFee: loc.deliveryCharge,
      deliveryTimeMinutes: Math.round(30 + loc.distanceKm * 2),
      distanceKm: loc.distanceKm,
      locality: loc.locality,
      message: loc.eligible
        ? `Borzo Express Mumbai Delivery (${loc.distanceKm} km • ${loc.locality})`
        : `Location exceeds ${MAX_DELIVERY_RADIUS_KM} km delivery radius (${loc.distanceKm} km)`
    };
  }
}

/**
 * 3. Book Real Borzo Delivery via POST /create-order
 */
async function bookBorzoDelivery({ orderId, customer, items = [], otp, totalAmount }) {
  const pickup = getPickupLocationConfig();
  const baseUrl = getBorzoApiBaseUrl();
  const token = process.env.BORZO_AUTH_TOKEN;
  const isLive = isBorzoConfigured();

  // Simulated fallback riders pool if token is not yet configured or simulator mode is on
  const simulatedRiders = [
    { name: "Rohit Shinde", phone: "+91 98214 55102", bike: "MH-02-FK-4819 (Borzo Bike)", rating: "4.9 ★" },
    { name: "Santosh Sawant", phone: "+91 98672 33419", bike: "MH-03-CP-9104 (Borzo Bike)", rating: "4.8 ★" },
    { name: "Mangesh Kadam", phone: "+91 97691 88210", bike: "MH-02-DZ-2271 (Borzo Bike)", rating: "4.9 ★" }
  ];

  if (!db.config.autoAssignPorter && db.config.autoAssignDelivery === false) {
    return {
      provider: "Borzo (Manual Mode)",
      name: "Owner will dispatch Borzo rider manually",
      phone: "",
      bike: "Pending manual assignment",
      rating: "—",
      trackingUrl: "",
      bookingStatus: "MANUAL_MODE"
    };
  }

  if (db.config.simulatePorterFailure || db.config.simulateDeliveryFailure) {
    return {
      ok: false,
      provider: "Borzo Delivery API",
      name: "⚠️ Auto-Book Failed — Pending Manual Borzo Booking",
      phone: "",
      bike: "Manual Dispatch Required",
      rating: "—",
      trackingUrl: "",
      bookingStatus: "FAILED_MANUAL_NEEDED"
    };
  }

  if (isLive) {
    try {
      const dropoffCleanPhone = normalizePhoneDigits(customer.phone);
      const foodItemNames = items.map((i) => `${i.name} x${i.qty}`).join(", ");
      const matter = `Gaav Curry Hot Food Order #${orderId}${foodItemNames ? `: ${foodItemNames}` : ""}`.slice(0, 450);

      const hasDropoffCoords =
        customer.latitude !== undefined &&
        customer.longitude !== undefined &&
        customer.latitude !== null &&
        customer.longitude !== null &&
        !isNaN(Number(customer.latitude)) &&
        !isNaN(Number(customer.longitude)) &&
        Number(customer.latitude) !== 0 &&
        Number(customer.longitude) !== 0;

      const borzoPayload = {
        type: "standard",
        matter,
        vehicle_type_id: Number(process.env.BORZO_VEHICLE_TYPE_ID) || 8, // 8 = Motorbike
        total_weight_kg: 2,
        payment_method: process.env.BORZO_PAYMENT_METHOD || "balance",
        points: [
          {
            address: pickup.address,
            latitude: pickup.latitude,
            longitude: pickup.longitude,
            contact_person: {
              name: pickup.contact_person.name,
              phone: pickup.contact_person.phone
            },
            note: `Gaav Curry Chandivali Kitchen. Hand over Hot Parcel for Order #${orderId}.`
          },
          {
            address: `${customer.address}, ${customer.areaName || ""}, Mumbai`,
            ...(hasDropoffCoords
              ? {
                  latitude: Number(customer.latitude),
                  longitude: Number(customer.longitude)
                }
              : {}),
            contact_person: {
              name: customer.name || "Customer",
              phone: dropoffCleanPhone
            },
            note: `Landmark: ${customer.landmark || "Chandivali / Powai"}. Call upon arrival.`
          }
        ]
      };

      const resp = await fetchWithTimeout(`${baseUrl}/create-order`, {
        method: "POST",
        headers: {
          "X-DV-Auth-Token": token.trim(),
          "Content-Type": "application/json"
        },
        body: JSON.stringify(borzoPayload)
      });

      const data = await resp.json();

      if (resp.ok && data.is_successful && data.order) {
        const orderData = data.order;
        const courier = orderData.courier || {};
        const courierAssigned = !!courier.name;
        const dropoffPoint = orderData.points?.[1] || {};
        const liveTrackingUrl =
          dropoffPoint.tracking_url ||
          orderData.tracking_url ||
          `https://apitest.borzodelivery.com/in/tracking/${orderData.order_id}`;
        const officialBorzoOtp = String(
          dropoffPoint.taking_order_verification_code ||
            dropoffPoint.verification_code ||
            dropoffPoint.otp ||
            orderData.verification_code ||
            ""
        ).trim();

        const parsedBorzoFee = Number(orderData.payment_amount || orderData.delivery_fee_amount || 0);
        const result = {
          ok: true,
          provider: "Borzo Delivery API (Live)",
          borzoOrderId: orderData.order_id,
          name: courier.name || "Borzo Booking Confirmed (Finding Rider)",
          phone: courier.phone || "",
          bike: courier.vehicle_type || "Borzo 2-Wheeler (Motorbike)",
          rating: courier.rating ? `${courier.rating} ★` : "4.9 ★",
          trackingUrl: liveTrackingUrl,
          borzoOtp: officialBorzoOtp,
          bookingStatus: courierAssigned ? "AUTO_ASSIGNED" : "ORDER_CREATED_PENDING_RIDER",
          riderAssignedNotified: courierAssigned,
          deliveryFee: parsedBorzoFee > 0 ? parsedBorzoFee : null,
          borzoActualFee: parsedBorzoFee > 0 ? parsedBorzoFee : null,
          raw: orderData
        };

        addWebhookLog({
          source: "BORZO_API_LIVE_CREATE_ORDER",
          event: `Order ${orderId} placed with Borzo (Borzo ID: ${orderData.order_id})`,
          payload: borzoPayload,
          response: data
        });

        return result;
      }

      throw new Error(
        JSON.stringify(data.parameter_errors || data.errors || data.message || data)
      );
    } catch (err) {
      console.error("🚨 Borzo API live booking failed:", err.message);
      const isBalanceError = err.message.includes("insufficient_balance");

      addOwnerNotification({
        type: "BORZO_API_FAILED",
        orderId,
        title: isBalanceError
          ? `🚨 BORZO WALLET LOW — Auto-Dispatch Blocked for #${orderId}!`
          : `🚨 LIVE BORZO API ERROR for #${orderId} — Retry Required!`,
        message: isBalanceError
          ? `Borzo returned insufficient_balance for Order #${orderId}. Recharge Borzo Business wallet and click '🚀 Retry Borzo' in Live Orders.`
          : `Borzo API Error: ${err.message}. Check address or click '🚀 Retry Borzo' in Live Orders.`
      });

      return {
        ok: false,
        provider: "Borzo Delivery API",
        borzoOrderId: null,
        name: isBalanceError
          ? "⚠️ Borzo Wallet Low — Recharge & Retry"
          : "⚠️ Borzo Dispatch Failed — Retry Needed",
        phone: "",
        bike: isBalanceError ? "Recharge Borzo Wallet" : "Manual / Retry Required",
        rating: "—",
        trackingUrl: "",
        bookingStatus: isBalanceError ? "PENDING_WALLET_TOPUP" : "FAILED_MANUAL_NEEDED",
        needsWalletTopup: isBalanceError,
        error: err.message
      };
    }
  }

  // Simulation Mode (When keys are not yet provided)
  const picked = simulatedRiders[db.orders.length % simulatedRiders.length];
  return {
    provider: "Borzo Delivery API (Simulation)",
    borzoOrderId: `BORZO_SIM_${orderId}`,
    name: picked.name,
    phone: picked.phone,
    bike: picked.bike,
    rating: picked.rating,
    trackingUrl: `https://borzodelivery.com/in/tracking/sim-${orderId}`,
    bookingStatus: "AUTO_ASSIGNED"
  };
}

/**
 * 4. Get Order Status from Borzo via GET /orders?order_id=...
 */
async function getBorzoOrderInfo(borzoOrderId) {
  if (!isBorzoConfigured() || !borzoOrderId || String(borzoOrderId).startsWith("BORZO_SIM_")) {
    return { ok: true, simulated: true, status: "active" };
  }

  const baseUrl = getBorzoApiBaseUrl();
  const token = process.env.BORZO_AUTH_TOKEN;

  try {
    const resp = await fetchWithTimeout(`${baseUrl}/orders?order_id=${borzoOrderId}`, {
      method: "GET",
      headers: {
        "X-DV-Auth-Token": token.trim(),
        "Content-Type": "application/json"
      }
    });

    const data = await resp.json();
    return { ok: resp.ok, data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * 5. Cancel Borzo Delivery via POST /cancel-order
 */
async function cancelBorzoOrder(borzoOrderId) {
  if (!isBorzoConfigured() || !borzoOrderId || String(borzoOrderId).startsWith("BORZO_SIM_")) {
    return { ok: true, simulated: true, message: "Simulated order canceled" };
  }

  const baseUrl = getBorzoApiBaseUrl();
  const token = process.env.BORZO_AUTH_TOKEN;

  try {
    const resp = await fetchWithTimeout(`${baseUrl}/cancel-order`, {
      method: "POST",
      headers: {
        "X-DV-Auth-Token": token.trim(),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ order_id: Number(borzoOrderId) })
    });

    const data = await resp.json();
    return { ok: resp.ok, data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = {
  isBorzoConfigured,
  getBorzoApiBaseUrl,
  testBorzoConnection,
  calculateBorzoPrice,
  bookBorzoDelivery,
  getBorzoOrderInfo,
  cancelBorzoOrder,
  getPickupLocationConfig
};
