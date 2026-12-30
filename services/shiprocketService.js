/**
 * Shiprocket Quick (Hyperlocal Aggregator) Integration Module
 * Supports Borzo, Porter, Shadowfax & Ola comparison via single Shiprocket API account
 */

let cachedJwt = { token: "", expiresAt: 0, email: "" };

function fetchWithTimeout(url, opts = {}, ms = 10000) {
  return fetch(url, { ...opts, signal: opts.signal || AbortSignal.timeout(ms) });
}

async function fetchShiprocketAuthed(url, opts = {}) {
  let token = await getShiprocketToken();
  let resp = await fetchWithTimeout(url, {
    ...opts,
    headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` }
  });
  if (resp.status === 401) {
    token = await getShiprocketToken(true);
    resp = await fetchWithTimeout(url, {
      ...opts,
      headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` }
    });
  }
  return resp;
}

function formatIstOrderDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(date);
  const map = {};
  parts.forEach((p) => { map[p.type] = p.value; });
  const hh = map.hour === "24" ? "00" : map.hour;
  return `${map.year}-${map.month}-${map.day} ${hh}:${map.minute}`;
}

function getShiprocketCreds() {
  const email = String(process.env.SHIPROCKET_API_EMAIL || "").trim();
  const password = String(process.env.SHIPROCKET_API_PASSWORD || "").trim();
  return { email, password, configured: !!(email && password) };
}

async function getShiprocketToken(forceRefresh = false) {
  const { email, password, configured } = getShiprocketCreds();
  if (!configured) {
    throw new Error("Shiprocket API Email and Password are not configured.");
  }
  const now = Date.now();
  if (!forceRefresh && cachedJwt.token && cachedJwt.email === email && now < cachedJwt.expiresAt) {
    return cachedJwt.token;
  }

  const resp = await fetchWithTimeout("https://apiv2.shiprocket.in/v1/external/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password })
  });
  const { data } = await safeParseJson(resp);
  if (!resp.ok || !data?.token) {
    throw new Error(data?.message || data?.error || `Shiprocket authentication failed (HTTP ${resp.status})`);
  }

  // Shiprocket JWT is valid for 10 days; cache for 8 days
  cachedJwt = {
    token: data.token,
    email,
    expiresAt: now + 8 * 24 * 60 * 60 * 1000
  };
  return cachedJwt.token;
}

async function testShiprocketConnection() {
  const creds = getShiprocketCreds();
  if (!creds.configured) {
    return { ok: false, error: "Shiprocket API Email / Password not configured." };
  }
  try {
    const token = await getShiprocketToken(true);
    let balance = null;
    try {
      const wResp = await fetchWithTimeout("https://apiv2.shiprocket.in/v1/external/account/details/wallet-balance", {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (wResp.ok) {
        const wData = await wResp.json();
        balance = wData?.data?.balance_amount ?? wData?.balance_amount ?? null;
      }
    } catch (_) {}
    return {
      ok: true,
      provider: "SHIPROCKET_QUICK",
      email: creds.email,
      balance
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function ensureShiprocketPickupLocation(pickup = {}) {
  const token = await getShiprocketToken();
  const creds = getShiprocketCreds();
  const desiredNickname = String(pickup.nickname || "GaavCurryChandivali")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 32) || "GaavCurryKitchen";

  try {
    const listResp = await fetchShiprocketAuthed("https://apiv2.shiprocket.in/v1/external/settings/company/pickup");
    const { data: listData } = await safeParseJson(listResp);
    const existing = Array.isArray(listData?.data?.shipping_address) ? listData.data.shipping_address : [];
    if (existing.length > 0 && !pickup.forceNickname) {
      // ALWAYS prefer the PRIMARY pickup location (is_primary_location === 1)
      const primary = existing.find((p) => Number(p.is_primary_location) === 1);
      if (primary?.pickup_location) return primary.pickup_location;
    }
    const found = existing.find(
      (p) => String(p.pickup_location || "").toLowerCase() === desiredNickname.toLowerCase()
    );
    if (found) return found.pickup_location;
    if (existing.length > 0 && !pickup.forceNickname) {
      return existing[0].pickup_location;
    }
  } catch (_) {}

  const rawAddr = String(pickup.address || process.env.BORZO_PICKUP_ADDRESS || "Shop No 2, Chandivali Farm Rd, opp. Boomrang, Chandivali, Powai, Mumbai, Maharashtra 400072").trim();
  const pinMatch = rawAddr.match(/\b\d{6}\b/);
  const pinCode = pinMatch ? pinMatch[0] : "400072";
  const phone10 = String(pickup.phone || process.env.BORZO_PICKUP_PHONE || "7834001234").replace(/\D/g, "").slice(-10) || "7834001234";

  const addResp = await fetchShiprocketAuthed("https://apiv2.shiprocket.in/v1/external/settings/company/addpickup", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      pickup_location: desiredNickname,
      name: String(pickup.name || process.env.BORZO_PICKUP_NAME || "GaavCurry Kitchen Chandivali").slice(0, 60),
      email: creds.email || "gaavcurry2013@gmail.com",
      phone: phone10,
      address: rawAddr.slice(0, 180),
      address_2: "",
      city: "Mumbai",
      state: "Maharashtra",
      country: "India",
      pin_code: pinCode,
      lat: Number(pickup.lat || process.env.BORZO_PICKUP_LAT || 19.1149),
      long: Number(pickup.lng || process.env.BORZO_PICKUP_LNG || 72.8935)
    })
  });
  const { data: addData } = await safeParseJson(addResp);
  if (addResp.ok && (addData?.success || addData?.address?.pickup_code || addData?.pickup_id)) {
    return desiredNickname;
  }
  return desiredNickname;
}

function getCourierRate(c) {
  const raw = c?.rate ?? c?.rates ?? c?.freight_charge ?? c?.total_charge;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 999999;
}

function isInstantTwoWheelerCourier(c) {
  if (!c || typeof c !== "object") return false;
  const nm = String(c.courier_name || "").toLowerCase();
  const mode = String(c.mode_name || c.transport_mode || "").toLowerCase();

  // Strictly reject 3-wheelers, trucks, tempos, cargo, and standard multi-day couriers
  const blockedPattern = /3w|3-wheeler|3 wheeler|4w|4-wheeler|tata|ace|truck|tempo|mini\s*van|e-?rickshaw|cargo|surface|air|bluedart|delhivery|xpressbees|dtdc|ecom|ekart|gati|safexpress/i;
  if (blockedPattern.test(nm) || blockedPattern.test(mode)) {
    return false;
  }

  // Reject if ETD explicitly mentions days (e.g. "2 days", "3-4 days")
  const etdStr = String(c.etd || "").toLowerCase();
  if (/\b\d+\s*[-to]*\s*\d*\s*day/i.test(etdStr)) {
    return false;
  }

  // Reject if estimated_delivery_days is >= 1 day
  if (c.estimated_delivery_days !== undefined && c.estimated_delivery_days !== null && c.estimated_delivery_days !== "") {
    if (Number(c.estimated_delivery_days) > 0) return false;
  }

  // Reject if etd_hours > 4 hours (instant hyperlocal only)
  if (c.etd_hours !== undefined && c.etd_hours !== null && c.etd_hours !== "") {
    if (Number(c.etd_hours) > 4) return false;
  }

  const isHyper =
    c.is_hyperlocal === true ||
    Number(c.is_hyperlocal) === 1 ||
    /hyperlocal|quick|borzo|porter|shadowfax|ola|rapido|dunzo|2w|2-wheeler|bike/i.test(nm);

  return isHyper;
}

async function safeParseJson(resp) {
  const txt = await resp.text();
  try {
    return { data: JSON.parse(txt), rawText: txt };
  } catch (_) {
    return { data: null, rawText: txt };
  }
}

async function getInstantTwoWheelerQuotes({ pickup = {}, customer = {} } = {}) {
  const token = await getShiprocketToken();
  const rawPickupAddr = String(pickup?.address || process.env.BORZO_PICKUP_ADDRESS || "400072");
  const pickupPin = (rawPickupAddr.match(/\b\d{6}\b/) || ["400072"])[0];
  const dropPin = (String(customer?.address || "").match(/\b\d{6}\b/) || [pickupPin])[0];
  const latFrom = Number(pickup?.lat || process.env.BORZO_PICKUP_LAT || 19.1149);
  const lngFrom = Number(pickup?.lng || process.env.BORZO_PICKUP_LNG || 72.8935);
  const latTo = Number(customer?.latitude || customer?.lat || latFrom);
  const lngTo = Number(customer?.longitude || customer?.lng || lngFrom);

  const svcUrl = `https://apiv2.shiprocket.in/v1/external/courier/serviceability/?pickup_postcode=${pickupPin}&delivery_postcode=${dropPin}&weight=1.5&cod=0&is_new_hyperlocal=1&lat_from=${latFrom}&long_from=${lngFrom}&lat_to=${latTo}&long_to=${lngTo}`;
  let svcResp = await fetchShiprocketAuthed(svcUrl);
  if (svcResp.status === 502 || svcResp.status === 503) {
    await new Promise((r) => setTimeout(r, 800));
    svcResp = await fetchShiprocketAuthed(svcUrl);
  }
  const { data: svcData, rawText } = await safeParseJson(svcResp);
  if (!svcResp.ok || !svcData) {
    const errMsg = svcData?.message || rawText?.slice(0, 120) || `HTTP ${svcResp.status}`;
    throw new Error(`Shiprocket Hyperlocal serviceability error (HTTP ${svcResp.status}): ${errMsg}`);
  }
  const allCouriers = Array.isArray(svcData?.data)
    ? svcData.data
    : Array.isArray(svcData?.data?.available_courier_companies)
      ? svcData.data.available_courier_companies
      : [];

  const twoWheelers = allCouriers.filter(isInstantTwoWheelerCourier);
  // Sort strictly by CHEAPEST price first, then fastest ETD
  twoWheelers.sort((a, b) => {
    const rateDiff = getCourierRate(a) - getCourierRate(b);
    if (rateDiff !== 0) return rateDiff;
    return Number(a.etd_hours || 4) - Number(b.etd_hours || 4);
  });

  return {
    ok: twoWheelers.length > 0,
    totalReturnedByApi: allCouriers.length,
    eligibleInstantTwoWheelers: twoWheelers.map((c) => ({
      courier_company_id: c.courier_company_id,
      courier_name: c.courier_name,
      rate: getCourierRate(c),
      etd_hours: c.etd_hours ?? null,
      etd: c.etd ?? null,
      is_hyperlocal: c.is_hyperlocal
    })),
    cheapest: twoWheelers[0] || null
  };
}

async function bookShiprocketQuickOrder({ orderId, customer, items, total, pickup }) {
  const token = await getShiprocketToken();
  const cleanPhone = String(customer?.phone || "").replace(/\D/g, "").slice(-10) || "7834001234";
  const pickupPhone = String(pickup?.phone || process.env.BORZO_PICKUP_PHONE || "7834001234").replace(/\D/g, "").slice(-10);
  const pickupNickname = await ensureShiprocketPickupLocation(pickup);

  // Shiprocket Hyperlocal / Quick order creation payload
  const payload = {
    order_id: String(orderId),
    order_date: formatIstOrderDate(new Date()),
    pickup_location: pickupNickname,
    billing_customer_name: customer?.name || "Customer",
    billing_last_name: "",
    billing_address: customer?.address || "Mumbai",
    billing_city: "Mumbai",
    billing_pincode: (String(customer?.address || "").match(/\b\d{6}\b/) || ["400072"])[0],
    billing_state: "Maharashtra",
    billing_country: "India",
    billing_phone: cleanPhone,
    shipping_is_billing: true,
    order_items: (items || []).map((i, idx) => ({
      name: i.name || `Food Item ${idx + 1}`,
      sku: i.id || `FOOD-${idx + 1}`,
      units: Math.max(1, Number(i.qty) || 1),
      selling_price: Number(i.price) || 100,
      hsn: "210690"
    })),
    package_type: "Food",
    comment: "Hot Food Parcel",
    payment_method: "Prepaid",
    sub_total: Number(total) || 200,
    length: 20,
    breadth: 20,
    height: 15,
    weight: 1.5,
    pickup_phone: pickupPhone
  };

  const resp = await fetchShiprocketAuthed("https://apiv2.shiprocket.in/v1/external/orders/create/adhoc", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  const { data, rawText: createRaw } = await safeParseJson(resp);
  if (!resp.ok || !data?.order_id) {
    throw new Error(data?.message || (data?.errors ? JSON.stringify(data.errors) : createRaw?.slice(0, 120)) || `HTTP ${resp.status}`);
  }

  const shipmentId = data.shipment_id ? String(data.shipment_id) : "";
  let assignedCourierName = data.courier_name || "";
  let assignedAwb = data.awb_code || "";

  // Step 2: Check hyperlocal serviceability with exact lat/long and auto-assign CHEAPEST instant 2-Wheeler courier
  if (!shipmentId) {
    throw new Error("Shiprocket did not return a shipment_id for instant 2-wheeler booking.");
  }

  try {
    const quotes = await getInstantTwoWheelerQuotes({ pickup, customer });
    const best = quotes.cheapest;
    if (!best) {
      throw new Error("No instant 2-Wheeler hyperlocal courier available for this route (3-4 day standard couriers blocked).");
    }

    if (best?.courier_name) assignedCourierName = best.courier_name;

    const awbBody = {
      shipment_id: Number(shipmentId),
      ...(best.courier_company_id ? { courier_id: Number(best.courier_company_id) } : {})
    };
    const awbResp = await fetchShiprocketAuthed("https://apiv2.shiprocket.in/v1/external/courier/assign/awb", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(awbBody)
    });
    const { data: awbData } = await safeParseJson(awbResp);
    const awbInfo = awbData?.response?.data || awbData?.data || {};
    assignedAwb = awbInfo.awb_code || assignedAwb;
    assignedCourierName = awbInfo.courier_name || best.courier_name || assignedCourierName;

    if (!assignedAwb) {
      throw new Error(awbData?.message || "Failed to assign instant 2-wheeler AWB.");
    }

    // Trigger instant pickup generation
    await fetchShiprocketAuthed("https://apiv2.shiprocket.in/v1/external/courier/generate/pickup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shipment_id: [Number(shipmentId)] })
    }).catch(() => {});
  } catch (err) {
    // Cancel orphaned Shiprocket order so it never gets stuck as a non-instant shipment
    await fetchShiprocketAuthed("https://apiv2.shiprocket.in/v1/external/orders/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [Number(data.order_id)] })
    }).catch(() => {});
    throw err;
  }

  return {
    ok: true,
    simulated: false,
    provider: "Shiprocket Quick (2-Wheeler)",
    borzoOrderId: String(data.order_id),
    shipmentId,
    name: assignedCourierName ? `Shiprocket (${assignedCourierName})` : "Shiprocket Quick 2-Wheeler",
    phone: "",
    bike: "2-Wheeler Bike (Auto-Assigned)",
    rating: "4.9 ★",
    trackingUrl: assignedAwb ? `https://shiprocket.co/tracking/${assignedAwb}` : "",
    bookingStatus: assignedAwb ? "AUTO_ASSIGNED" : "PENDING"
  };
}

async function cancelShiprocketOrder(shiprocketOrderId) {
  if (!shiprocketOrderId) return { ok: false, error: "Missing Shiprocket order ID" };
  try {
    const resp = await fetchShiprocketAuthed("https://apiv2.shiprocket.in/v1/external/orders/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [Number(shiprocketOrderId)] })
    });
    const { data } = await safeParseJson(resp);
    return { ok: resp.ok, data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function trackShiprocketShipment(awbOrShipmentId, isShipmentId = false) {
  if (!awbOrShipmentId) return { ok: false, error: "Missing AWB or Shipment ID" };
  try {
    const url = isShipmentId
      ? `https://apiv2.shiprocket.in/v1/external/courier/track/shipment/${encodeURIComponent(awbOrShipmentId)}`
      : `https://apiv2.shiprocket.in/v1/external/courier/track/awb/${encodeURIComponent(awbOrShipmentId)}`;
    const resp = await fetchShiprocketAuthed(url);
    const { data } = await safeParseJson(resp);
    return { ok: resp.ok, tracking: data?.tracking_data || data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

let cachedWallet = { at: 0, snapshot: null };
const liveQuoteCache = new Map();

async function getLiveShiprocketDeliveryQuote({ pickup = {}, customer = {} } = {}) {
  const creds = getShiprocketCreds();
  if (!creds.configured) {
    return { ok: false, live: false, error: "Shiprocket not configured" };
  }
  const latFrom = Number(pickup?.lat || process.env.BORZO_PICKUP_LAT || 19.1149);
  const lngFrom = Number(pickup?.lng || process.env.BORZO_PICKUP_LNG || 72.8935);
  const lat = Number(customer?.latitude || customer?.lat || 0);
  const lng = Number(customer?.longitude || customer?.lng || 0);
  const pin = (String(customer?.address || "").match(/\b\d{6}\b/) || ["400072"])[0];
  const cacheKey = `${latFrom.toFixed(3)}:${lngFrom.toFixed(3)}->${lat.toFixed(3)}:${lng.toFixed(3)}:${pin}`;
  const cached = liveQuoteCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 2 * 60 * 1000) {
    return cached.value;
  }
  if (liveQuoteCache.size > 200) {
    const cutoff = Date.now() - 2 * 60 * 1000;
    for (const [k, v] of liveQuoteCache.entries()) {
      if (v.at < cutoff) liveQuoteCache.delete(k);
    }
  }

  try {
    const q = await getInstantTwoWheelerQuotes({ pickup, customer });
    if (!q.ok || !q.cheapest) {
      return { ok: false, live: false, error: "No instant 2-wheeler courier available" };
    }
    const rate = Math.ceil(getCourierRate(q.cheapest));
    const val = {
      ok: true,
      live: true,
      deliveryCharge: rate,
      courierName: q.cheapest.courier_name || "Shiprocket Quick",
      etdHours: q.cheapest.etd_hours ?? 1,
      distanceKm: q.cheapest.distance ?? null
    };
    liveQuoteCache.set(cacheKey, { at: Date.now(), value: val });
    return val;
  } catch (err) {
    return { ok: false, live: false, error: err.message };
  }
}

async function getShiprocketWalletStatus(force = false) {
  const creds = getShiprocketCreds();
  if (!creds.configured) {
    return { ok: false, configured: false, provider: "SHIPROCKET_QUICK", balance: null, lowBalance: false, error: "Shiprocket credentials not configured." };
  }
  const now = Date.now();
  if (!force && cachedWallet.snapshot && now - cachedWallet.at < 60 * 1000) {
    return cachedWallet.snapshot;
  }
  const res = await testShiprocketConnection();
  const bal = res.ok && res.balance !== null && res.balance !== undefined ? Number(res.balance) : null;
  const snap = {
    ok: !!res.ok,
    configured: true,
    provider: "SHIPROCKET_QUICK",
    balance: Number.isFinite(bal) ? bal : null,
    lowBalance: Number.isFinite(bal) ? bal <= 100 : false,
    error: res.ok ? null : (res.error || "Unable to fetch Shiprocket wallet")
  };
  cachedWallet = { at: now, snapshot: snap };
  return snap;
}

module.exports = {
  getShiprocketCreds,
  getShiprocketToken,
  ensureShiprocketPickupLocation,
  testShiprocketConnection,
  getShiprocketWalletStatus,
  getLiveShiprocketDeliveryQuote,
  getInstantTwoWheelerQuotes,
  isInstantTwoWheelerCourier,
  getCourierRate,
  bookShiprocketQuickOrder,
  cancelShiprocketOrder,
  trackShiprocketShipment
};
