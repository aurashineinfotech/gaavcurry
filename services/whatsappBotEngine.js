/**
 * Gaav Curry • Chav Maharashtrachi (Chandivali Kitchen, Powai, Mumbai)
 * Advanced WhatsApp Conversational Ordering Engine (40 km Mumbai-Wide Borzo Delivery)
 * Direct, Fast, Intuitive, No-Friction WhatsApp Flow
 */

const {
  db,
  saveDb,
  upsertSingleOrder,
  getOperatingStatus,
  calculateCartPricing,
  addOwnerNotification,
  loadAllWhatsAppSessions,
  saveWhatsAppSession,
  getNextOrderId
} = require("../data/store");

const {
  normalizePhone,
  sendWhatsAppMessage,
  createRazorpayPaymentLink,
  bookDelivery
} = require("./integrations");

const { deductInventoryForOrder, restoreInventoryForOrder } = require("./inventoryService");
const { isCashfreeConfigured } = require("./cashfreeService");
const { getLiveShiprocketDeliveryQuote } = require("./shiprocketService");

async function applyBotLiveDeliveryQuote(loc, address, subtotal = 0) {
  if (!loc || !loc.eligible || !loc.latitude || !loc.longitude) return loc;
  try {
    const dCfg = db?.config?.deliveryApi || {};
    const q = await getLiveShiprocketDeliveryQuote({
      pickup: {
        address: dCfg.pickupAddress || process.env.BORZO_PICKUP_ADDRESS,
        lat: dCfg.pickupLat || process.env.BORZO_PICKUP_LAT,
        lng: dCfg.pickupLng || process.env.BORZO_PICKUP_LNG
      },
      customer: {
        address: address || loc.locality || "",
        latitude: loc.latitude,
        longitude: loc.longitude
      }
    });
    if (q.ok && Number.isFinite(q.deliveryCharge) && q.deliveryCharge > 0) {
      const freeEnabled = db.config?.freeDeliveryEnabled !== false;
      const freeThresh = Number(db.config?.freeDeliveryThreshold ?? 499);
      const freeMaxKm = Number(db.config?.freeDeliveryMaxKm ?? 6);
      const qualifiesFree = freeEnabled && Number(subtotal) >= freeThresh && Number(loc.distanceKm || 0) <= freeMaxKm;
      return {
        ...loc,
        standardCharge: q.deliveryCharge,
        deliveryCharge: qualifiesFree ? 0 : q.deliveryCharge,
        isFreeDelivery: qualifiesFree,
        isLiveQuote: true,
        liveCourierName: q.courierName
      };
    }
  } catch (_) {}
  return loc;
}

const {
  resolveMumbaiLocation,
  resolveMumbaiLocationAsync,
  calculateDeliveryCharge,
  MAX_DELIVERY_RADIUS_KM
} = require("./mumbaiDeliveryService");

const {
  getAvailableTimeSlots,
  scheduleOrderAfterPayment,
  formatTimeIST,
  isLiveSlotLabel
} = require("./dispatchScheduler");

const { computeInvoiceAccessKey, computeCustomerAccessKey } = require("./securityGuard");

function getPublicBaseUrl() {
  const raw = process.env.PUBLIC_INVOICE_BASE_URL || global.LIVE_PUBLIC_BASE_URL || "https://gaavcurry.aurafam.in";
  return String(raw).trim().replace(/^http:\/\/(?=.*aurafam\.in)/i, "https://").replace(/\/$/, "");
}

function getInvoiceUrl(orderId) {
  const key = computeInvoiceAccessKey(orderId, db, saveDb);
  return `${getPublicBaseUrl()}/invoice/${encodeURIComponent(orderId)}?k=${key}`;
}

function getDirectUpiPayUrl(orderId) {
  const key = computeInvoiceAccessKey(orderId, db, saveDb);
  return `${getPublicBaseUrl()}/pay/${encodeURIComponent(orderId)}?k=${key}`;
}

function getOrderTrackUrl(orderId) {
  const key = computeInvoiceAccessKey(orderId, db, saveDb);
  return `${getPublicBaseUrl()}/track/${encodeURIComponent(orderId)}?k=${key}`;
}

function getCustomerMapUrl(phone) {
  const clean = normalizePhone(phone);
  const k = computeCustomerAccessKey(clean, db, saveDb);
  return `${getPublicBaseUrl()}/locate?phone=${encodeURIComponent(clean)}&k=${encodeURIComponent(k)}`;
}

function getQuickWebMenuUrl(phone) {
  const clean = normalizePhone(phone);
  const k = computeCustomerAccessKey(clean, db, saveDb);
  return `${getPublicBaseUrl()}/order?phone=${encodeURIComponent(clean)}&k=${encodeURIComponent(k)}`;
}

function buildViewMenuReply(session) {
  const webOrderUrl = getQuickWebMenuUrl(session.phone);
  const firstName =
    session.customerName && session.customerName !== "WhatsApp Customer"
      ? ` ${String(session.customerName).split(" ")[0]}`
      : "";
  return {
    type: "interactive",
    interactive: {
      type: "cta_url",
      body: {
        text:
          `Namaskar${firstName}! 🙏 Welcome to *Gaav Curry*\n` +
          `_Gavran chav, ghar sarkha!_\n\n` +
          `🛍️ *Takeaway • Self-Pickup*\n` +
          `🛵 *Delivery up to 10 km • Schedule Order*\n\n` +
          `Tap *View Menu* below to order & view your previous & upcoming orders:\n👉 ${webOrderUrl}`
      },
      action: {
        name: "cta_url",
        parameters: {
          display_text: "🍽️ View Menu",
          url: webOrderUrl
        }
      }
    }
  };
}

function getLastRepeatOrder(phone) {
  const clean = normalizePhone(phone);
  if (!clean) return null;
  for (const ord of db.orders || []) {
    if (!ord || ["Cancelled", "Rejected"].includes(ord.status)) continue;
    if (normalizePhone(ord.customer?.phone) !== clean) continue;
    const validItems = (ord.items || []).filter(
      (it) => it && it.id && !it.isAddon && !it.isFreeAddon && db.menu.some((m) => m.id === it.id && m.inStock)
    );
    if (validItems.length > 0) {
      return { order: ord, validItems };
    }
  }
  return null;
}

function findSoldOutMenuItemFromText(rawText) {
  const text = String(rawText || "").toLowerCase().trim();
  if (!text || text.length < 3) return null;
  const clean = text.replace(/^\d+\s+/, "").trim();
  const tokens = clean.split(/\s+/).filter((w) => w.length >= 3);
  return (
    (db.menu || []).find((m) => {
      if (m.inStock) return false;
      const nm = m.name.toLowerCase();
      if (nm.includes(clean)) return true;
      if (m.marathi && m.marathi.includes(clean)) return true;
      if (tokens.length > 0 && tokens.every((tok) => nm.includes(tok))) return true;
      return false;
    }) || null
  );
}

// Persistent SQLite-backed per-customer conversational session store
const sessions = loadAllWhatsAppSessions() || {};

function getSession(phone) {
  const clean = normalizePhone(phone);
  if (!sessions[clean]) {
    sessions[clean] = {
      phone: clean,
      step: "IDLE", // IDLE | BROWSING_MENU | CART | AWAITING_ADDRESS | AWAITING_PAYMENT | AWAITING_FEEDBACK | AWAITING_OWNER_MSG
      cart: [], // [{ id, qty }]
      thaliSharing: null,
      couponCode: null,
      selectedFreeDish: null,
      address: "",
      locationInfo: null,
      customerName: "WhatsApp Customer",
      deliverySlot: "Deliver Now",
      kitchenNotes: "",
      pendingSavedAddress: null,
      pendingVerifiedLoc: null,
      cartUpdatedAt: null,
      orderMode: null,
      lastInboundAt: null,
      abandonedReminderSent: false,
      lastAddedItemId: null,
      lastOrderId: null
    };
  }
  return sessions[clean];
}

/**
 * Looks up a returning customer's saved delivery address from SQLite (db.customers or past db.orders)
 */
function getSavedCustomerAddress(phone, cartSubtotal = 0) {
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone) return null;

  let rawAddress = "";
  let rawLandmark = "";
  let savedLat = null;
  let savedLng = null;
  let savedName = null;

  // 1. Check explicit saved profile in db.customers (primary source)
  const custProfile = (db.customers || []).find(
    (c) => normalizePhone(c.phone) === cleanPhone && c.address && String(c.address).trim().length > 2
  );
  if (custProfile) {
    rawAddress = String(custProfile.address).trim();
    rawLandmark = String(custProfile.landmark || "").trim();
    savedLat = custProfile.latitude ? Number(custProfile.latitude) : null;
    savedLng = custProfile.longitude ? Number(custProfile.longitude) : null;
    savedName = custProfile.name || null;
  }

  // 2. Fallback to customer's most recent completed/placed order in db.orders
  if (!rawAddress) {
    const pastOrder = (db.orders || []).find(
      (o) =>
        normalizePhone(o.customer?.phone) === cleanPhone &&
        o.customer?.address &&
        String(o.customer.address).trim().length > 2
    );
    if (pastOrder) {
      rawAddress = String(pastOrder.customer.address).trim();
      rawLandmark = String(pastOrder.customer.landmark || "").trim();
      savedLat = pastOrder.customer.latitude ? Number(pastOrder.customer.latitude) : null;
      savedLng = pastOrder.customer.longitude ? Number(pastOrder.customer.longitude) : null;
      savedName = pastOrder.customer.name || null;
    }
  }

  if (!rawAddress) return null;

  const locInput =
    savedLat && savedLng
      ? { latitude: savedLat, longitude: savedLng, address: rawAddress }
      : rawAddress;

  const loc = resolveMumbaiLocation(locInput, cartSubtotal, {
    maxDeliveryRadiusKm: Number(db.config?.deliveryRadiusKm) || MAX_DELIVERY_RADIUS_KM,
    freeDeliveryEnabled: db.config?.freeDeliveryEnabled !== false,
    freeDeliveryThreshold: db.config?.freeDeliveryThreshold ?? 499,
    freeDeliveryMaxKm: db.config?.freeDeliveryMaxKm ?? 6
  });

  if (!loc || !loc.eligible) return null;

  return {
    address: rawAddress,
    landmark: rawLandmark || loc.locality || "",
    loc,
    customerName: savedName
  };
}

/**
 * Permanently saves or updates a customer's verified <=40km delivery address in SQLite (db.customers)
 */
function saveCustomerVerifiedAddress({ phone, name = "", address = "", landmark = "", loc = null }) {
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone || !address || !loc || !loc.eligible) return;

  if (!Array.isArray(db.customers)) db.customers = [];
  const existingIdx = db.customers.findIndex((c) => normalizePhone(c.phone) === cleanPhone);
  const existing = existingIdx >= 0 ? db.customers[existingIdx] : null;

  const cleanName =
    name && name !== "WhatsApp Customer" && name !== "Customer"
      ? String(name).trim()
      : existing?.name || "WhatsApp Customer";

  const updatedProfile = {
    ...(existing || {}),
    phone: cleanPhone,
    name: cleanName,
    address: String(address).trim(),
    landmark: String(landmark || existing?.landmark || loc.locality || "").trim(),
    areaName: `${loc.locality || "Mumbai"} (${loc.distanceKm} km)`,
    locality: loc.locality || "Mumbai",
    distanceKm: Number(loc.distanceKm) || 0,
    latitude: loc.latitude || existing?.latitude || null,
    longitude: loc.longitude || existing?.longitude || null,
    tag: existing?.tag || "Regular",
    notes: existing?.notes || "",
    updatedAt: new Date().toISOString()
  };

  if (existingIdx >= 0) {
    db.customers[existingIdx] = updatedProfile;
  } else {
    db.customers.push(updatedProfile);
  }
  saveDb(db);
}

function buildSavedAddressConfirmMessage(session, saved) {
  return {
    type: "interactive",
    interactive: {
      type: "button",
      header: { type: "text", text: "📍 Confirm Delivery Address" },
      body: {
        text:
          `🏠 *Saved Delivery Address Found!*\n` +
          `────────────────────────\n` +
          `📍 *Address:* ${saved.address}\n` +
          `🗺️ *Area:* ${saved.loc.locality} (${saved.loc.distanceKm} km from Chandivali Kitchen)\n` +
          `────────────────────────\n` +
          `Kya isi saved address par deliver karna hai?\n\n` +
          `• Tap *✅ Yes, Deliver Here* (or reply *Yes*)\n` +
          `• Tap *🔄 Change Address* for a new location:`
      },
      action: {
        buttons: [
          { type: "reply", reply: { id: "BTN_CONFIRM_SAVED_ADDR", title: "✅ Yes, Deliver Here" } },
          { type: "reply", reply: { id: "BTN_CHANGE_ADDR", title: "🔄 Change Address" } },
          { type: "reply", reply: { id: "BTN_SELECT_SLOT", title: "🕒 Time Slot" } }
        ]
      }
    }
  };
}

function buildNewAddressRequestMessage(session, isChange = false) {
  const mapUrl = getCustomerMapUrl(session.phone);
  return {
    type: "interactive",
    interactive: {
      type: "location_request_message",
      body: {
        text:
          `📍 *${isChange ? "Update Your Delivery Address" : "Share Your Delivery Location (One-Time Setup)"}*\n\n` +
          `🛵 Delivery is available within *10 km* of our Chandivali, Powai kitchen.\n` +
          `💾 _Once shared, we save your address so you won't have to enter it again!_\n\n` +
          `*Choose any 1 option below:*\n` +
          `1️⃣ *Tap "Send Location" below* to drop your WhatsApp Map Pin\n` +
          `2️⃣ *Or pick on our 10 km Map (with Flat/Bldg No.):*\n👉 ${mapUrl}\n` +
          `3️⃣ *Or type your full Flat/Building Address with Area & Pincode*`
      },
      action: {
        name: "send_location"
      }
    }
  };
}

function ensureValidDeliverySlot(session) {
  const op = getOperatingStatus(db.config);
  if (!op.isOpenForLive && isLiveSlotLabel(session.deliverySlot)) {
    const slots = getAvailableTimeSlots();
    if (slots.length > 0) {
      session.deliverySlot = slots[0].label;
    }
  }
  return session.deliverySlot || "Deliver Now";
}

/**
 * Natural language fuzzy food item match
 * Matches customer input like "1 chicken thali", "surmai fry", "2 bhakari", "solkadhi"
 */
function findMenuItemFromText(rawText) {
  const text = (rawText || "").toLowerCase().trim();
  if (!text || text.length < 2) return null;

  // Extract optional leading quantity (e.g. "2 chicken thali", "3 bhakari")
  let qty = 1;
  const qtyMatch = text.match(/^(\d+)\s+(.+)$/);
  let cleanDishName = text;
  if (qtyMatch) {
    qty = Math.min(10, Math.max(1, parseInt(qtyMatch[1], 10)));
    cleanDishName = qtyMatch[2].trim();
  }

  // Quick lookup dictionary for popular Gaav Curry dishes
  const DICT = [
    { patterns: ["special chicken thali", "spl chicken thali"], id: "TH-07" },
    { patterns: ["chicken thali", "kombdi thali", "murgh thali"], id: "TH-05" },
    { patterns: ["special mutton thali", "spl mutton thali"], id: "TH-09" },
    { patterns: ["mutton thali", "goat thali"], id: "TH-08" },
    { patterns: ["bangda thali", "bangda fish thali", "mackerel thali"], id: "TH-10" },
    { patterns: ["surmai thali", "surmai fish thali", "kingfish thali"], id: "TH-11" },
    { patterns: ["pomfret thali", "paplet thali", "pomfret fish thali"], id: "TH-12" },
    { patterns: ["pithla bhakari", "pithle bhakari", "pithla", "pithle"], id: "TH-02" },
    { patterns: ["veg thali", "shakahari thali"], id: "TH-01" },
    { patterns: ["kombdi vade", "chicken vade", "vade thali"], id: "TH-06" },
    { patterns: ["egg thali", "anda thali"], id: "TH-04" },
    { patterns: ["puri bhaji", "poori bhaji"], id: "TH-03" },

    // Breads & Bhakari
    { patterns: ["jowar bhakari", "jawar bhakari", "jowar", "bhakari"], id: "BD-01" },
    { patterns: ["rice bhakari", "tandul bhakari", "tandul"], id: "BD-02" },
    { patterns: ["chapati", "roti", "phulka"], id: "BD-03" },
    { patterns: ["bajra bhakari", "bajri bhakari", "bajra"], id: "BD-04" },
    { patterns: ["vade", "malvani vade"], id: "BD-05" },

    // Seafood Fry
    { patterns: ["surmai fry", "surmai tawa fry", "surmai"], id: "NV-07" },
    { patterns: ["pomfret fry", "pomfret rawa fry", "pomfret tawa", "pomfret"], id: "NV-08" },
    { patterns: ["bombil fry", "bombil rawa fry", "bombil"], id: "NV-10" },
    { patterns: ["kolambi fry", "kolambi masala", "prawns fry", "prawns masala"], id: "NV-09" },

    // Non-Veg Mains
    { patterns: ["chicken sukka", "chicken sukha", "sukka chicken"], id: "NV-01" },
    { patterns: ["chicken rassa", "tambda rassa chicken"], id: "NV-02" },
    { patterns: ["mutton sukka", "mutton sukha"], id: "NV-03" },
    { patterns: ["mutton rassa", "tambda rassa mutton", "tambda rassa"], id: "NV-04" },

    // Starters & Drinks
    { patterns: ["kothimbir vadi", "kothimbir"], id: "SN-01" },
    { patterns: ["aluwadi", "alu vadi", "alu wadi"], id: "SN-02" },
    { patterns: ["solkadhi", "sol kadhi", "solkadi"], id: "DR-01" },
    { patterns: ["taak", "chaas", "mattha", "buttermilk"], id: "DR-02" }
  ];

  for (const entry of DICT) {
    for (const pat of entry.patterns) {
      if (cleanDishName === pat || cleanDishName.includes(pat)) {
        const item = db.menu.find((m) => m.id === entry.id && m.inStock);
        if (item) return { item, qty };
      }
    }
  }

  // Fallback to fuzzy substring in menu
  const directMatch = db.menu.find(
    (m) =>
      m.inStock &&
      (m.name.toLowerCase().includes(cleanDishName) ||
        (m.marathi && m.marathi.includes(cleanDishName)))
  );

  return directMatch ? { item: directMatch, qty } : null;
}

/**
 * Creates and finalizes an order from a WhatsApp session
 */
async function createOrderFromWhatsAppSession(session, paymentMethod = "UPI") {
  const op = getOperatingStatus(db.config);
  const pricing = calculateCartPricing({
    items: session.cart,
    location: session.locationInfo || session.address,
    address: session.address,
    thaliSharing: session.thaliSharing,
    couponCode: session.couponCode,
    selectedFreeDish: session.selectedFreeDish,
    customerPhone: session.phone
  });

  const orderId = getNextOrderId();
  const otp = "";
  const chosenSlot = ensureValidDeliverySlot(session);
  const isPreOrder = !op.isOpenForLive || !isLiveSlotLabel(chosenSlot);

  const finalItems = [...pricing.items];
  if (pricing.sharingExtra > 0 && pricing.sharingLabel) {
    finalItems.push({
      id: "ADDON-SHARING",
      name: pricing.sharingLabel,
      marathi: "थाळी शेअरिंग",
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

  const loc = pricing.resolvedLoc || resolveMumbaiLocation(session.address, pricing.subtotal);
  const customerObj = {
    name: session.customerName || "WhatsApp Customer",
    phone: session.phone,
    areaId: loc.locality ? loc.locality.toLowerCase().replace(/[^a-z0-9]/g, "") : "mumbai",
    areaName: `${loc.locality || "Mumbai"} (${loc.distanceKm} km from Chandivali)`,
    distanceKm: loc.distanceKm,
    deliveryFee: pricing.deliveryCharge,
    address: session.address || `${loc.locality || "Mumbai"}`,
    landmark: session.locationInfo?.landmark || loc.locality || "Mumbai",
    latitude: loc.latitude,
    longitude: loc.longitude
  };

  let paymentObj = null;
  let partnerObj = null;
  let initialStatus = "Order Received";

  if (paymentMethod === "COD") {
    paymentObj = {
      method: "COD",
      provider: "Cash on Delivery",
      status: "COD_COLLECT_ON_DELIVERY",
      razorpayPaymentId: null,
      razorpayLinkId: null
    };
    partnerObj = await bookDelivery({
      orderId,
      customer: customerObj,
      items: finalItems,
      otp,
      totalAmount: pricing.total
    });
  } else {
    // Online UPI Payment: Bypass legacy Razorpay when Cashfree or Direct 0%-Fee UPI QR is active
    const itemDesc = finalItems.map((i) => `${i.name} x${i.qty}`).join(", ");
    const preferDirectQr = db.config?.paymentMode === "DIRECT_UPI_QR" || isCashfreeConfigured();
    const rzpLink = preferDirectQr
      ? { ok: true, live: false, linkId: null, shortUrl: null }
      : await createRazorpayPaymentLink({
          orderId,
          amountRupees: pricing.total,
          customerName: customerObj.name,
          customerPhone: customerObj.phone,
          description: `Gaav Curry Order ${orderId}: ${itemDesc}`
        });

    const allowSimAutoPaid = process.env.ALLOW_SIMULATED_AUTO_PAID === "1";

    if (rzpLink.live) {
      initialStatus = "Payment Pending";
      paymentObj = {
        method: "UPI",
        provider: "Razorpay (UPI / GPay / Cards)",
        status: "PENDING_PAYMENT_LINK",
        razorpayPaymentId: null,
        razorpayLinkId: rzpLink.linkId,
        shortUrl: rzpLink.shortUrl
      };
    } else if (!allowSimAutoPaid) {
      // Safe Zero-Fee Direct UPI QR Mode (Never marks real customer orders PAID without payment!)
      initialStatus = "Payment Pending";
      paymentObj = {
        method: "UPI",
        provider: "Direct UPI QR (0% Fee)",
        status: "PENDING_UPI_QR",
        razorpayPaymentId: null,
        razorpayLinkId: null,
        shortUrl: getDirectUpiPayUrl(orderId),
        upiId: db.config?.merchantUpiId || process.env.MERCHANT_UPI_ID || "paytmqr6vnxny@ptys"
      };
    } else {
      initialStatus = "Order Received";
      paymentObj = {
        method: "UPI",
        provider: "Simulated UPI",
        status: "PAID",
        razorpayPaymentId: "pay_Sim_" + Date.now(),
        razorpayLinkId: rzpLink.linkId,
        shortUrl: rzpLink.shortUrl
      };
    }

    partnerObj = {
      provider: "BORZO",
      bookingStatus: "PENDING",
      name: paymentObj.status === "PAID" ? "Auto-scheduling Borzo..." : "Scheduled after UPI payment",
      bike: "2-Wheeler (Borzo Express)",
      phone: "",
      trackingUrl: ""
    };
  }

  const order = {
    orderId,
    otp,
    createdAt: new Date().toISOString(),
    orderType: isPreOrder ? "PRE_ORDER" : "LIVE",
    deliverySlot: chosenSlot,
    status: initialStatus,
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
    payment: paymentObj,
    partner: partnerObj,
    kitchenNotes: session.kitchenNotes ? String(session.kitchenNotes).trim() : "",
    kotPrinted: false,
    feedback: null
  };

  // If already PAID (e.g. simulated mode), compute 15m / 1hr-prior Borzo schedule immediately
  if (order.payment.status === "PAID") {
    scheduleOrderAfterPayment(order);
  }

  // Ensure verified customer address is saved permanently in SQLite db.customers
  saveCustomerVerifiedAddress({
    phone: session.phone,
    name: customerObj.name,
    address: customerObj.address,
    landmark: customerObj.landmark,
    loc
  });

  db.orders.unshift(order);
  try {
    deductInventoryForOrder(order);
  } catch (invErr) {
    console.error("Inventory deduction error (WhatsApp):", invErr.message);
  }
  session.lastOrderId = order.orderId;
  session.cart = [];
  session.cartUpdatedAt = null;
  session.abandonedReminderSent = false;
  session.thaliSharing = null;
  session.couponCode = null;
  session.selectedFreeDish = null;
  session.kitchenNotes = "";
  session.deliverySlot = "Deliver Now";
  session.step = "IDLE";
  saveWhatsAppSession(session);

  const itemSummary = finalItems.map((i) => `${i.name} x${i.qty}`).join(", ");
  addOwnerNotification({
    type: "NEW_ORDER",
    orderId: order.orderId,
    title: `🔔 New ${order.orderType === "PRE_ORDER" ? `Slot Order (${order.deliverySlot})` : "Order"} ${order.orderId} • ₹${order.total}`,
    message: `${order.customer.name} (+${order.customer.phone}) • ${customerObj.areaName} • Status: ${order.status} • Items: ${itemSummary}`
  });

  upsertSingleOrder(order, { syncConfig: true });
  return order;
}

/**
 * Triggered when Customer clicks "I Have Paid" on /pay/:orderId or WhatsApp button
 */
async function notifyCustomerMarkedUpiPaid(order, utr = "", proofUrl = "") {
  if (!order) return { ok: false, error: "Order not found." };
  if (order.payment?.status === "PAID") {
    return { ok: true, alreadyPaid: true, paymentStatus: "PAID", order };
  }

  order.status = "Payment Verification Pending";
  if (!order.payment) order.payment = { method: "UPI" };
  order.payment.status = "AWAITING_OWNER_VERIFY";
  if (utr) order.payment.utr = String(utr).trim().slice(0, 32);
  if (proofUrl) order.payment.proofUrl = String(proofUrl).trim();
  order.payment.customerClaimedPaidAt = new Date().toISOString();
  upsertSingleOrder(order);

  const itemSummary = (order.items || []).map((i) => `${i.name} x${i.qty}`).join(", ");
  const utrNote = order.payment.utr ? ` (Ref/UTR: ${order.payment.utr})` : "";
  const proofNote = order.payment.proofUrl ? " • 📷 Screenshot Attached" : "";

  addOwnerNotification({
    type: "VERIFY_UPI_PAYMENT",
    orderId: order.orderId,
    title: `💳 Verify ₹${order.total} UPI Paid • #${order.orderId}${utrNote}${proofNote}`,
    message: `${order.customer.name} (+${order.customer.phone}) submitted payment confirmation${order.payment.proofUrl ? " with screenshot" : ""} for ${itemSummary}. Verify in bank/UPI & click '✅ Verify ₹${order.total} Paid' in Live Orders!`
  });

  return { ok: true, paymentStatus: "AWAITING_OWNER_VERIFY", order };
}

/**
 * Triggered when Owner/Staff approves UPI payment from Dashboard
 */
async function approveOrderUpiPayment(orderId, approvedBy = "Owner") {
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return { ok: false, error: "Order not found." };
  if (["Cancelled", "Rejected"].includes(order.status) || order.payment?.status === "EXPIRED") {
    return { ok: false, error: "Cannot approve payment for a cancelled or expired order." };
  }
  if (order.payment?.status === "PAID" && order.pendingAddon && order.pendingAddon.status !== "PAID") {
    const addon = order.pendingAddon;
    for (const ni of (addon.items || [])) {
      const niId = ni.id || ni.dishId;
      const existing = (order.items || []).find((x) => (x.id || x.dishId) === niId && x.name === ni.name);
      if (existing) {
        existing.qty += ni.qty;
        existing.lineTotal = (existing.lineTotal || 0) + ni.lineTotal;
      } else {
        order.items.push(ni);
      }
    }
    order.subtotal = (order.subtotal || 0) + (addon.subtotal || 0);
    order.gstAmount = (order.gstAmount || 0) + (addon.gstAmount || 0);
    order.total = Math.round(((order.total || 0) + (addon.total || 0)) * 100) / 100;
    try { deductInventoryForOrder({ ...order, items: addon.items }, { allowAdditional: true }); } catch (_) {}
    delete order.pendingAddon;
    upsertSingleOrder(order);
    addOwnerNotification({
      type: "PAYMENT_CONFIRMED",
      orderId: order.orderId,
      title: `✅ Add-On +₹${addon.total} Verified (${approvedBy}) • #${order.orderId}`,
      message: `Extra items added to #${order.orderId}: ${(addon.items || []).map((i) => `${i.qty}× ${i.name}`).join(", ")}`
    });
    if (order.customer?.phone) {
      const addonLine = (addon.items || []).map((i) => `${i.qty}× ${i.name}`).join(", ");
      await sendWhatsAppMessage(order.customer.phone, {
        type: "text",
        text: {
          body:
            `✅ *Add-On Payment Confirmed! (#${order.orderId})*\n` +
            `• Added Items: ${addonLine}\n` +
            `• Add-On Paid: *₹${addon.total}*\n` +
            `• Updated Total: *₹${order.total}*\n` +
            `• Invoice: ${getInvoiceUrl(order.orderId)}`
        }
      }).catch(() => {});
    }
    return { ok: true, order };
  }
  if (order.payment?.status === "PAID") {
    return { ok: true, alreadyPaid: true, order };
  }

  if (!order.payment) order.payment = { method: "UPI" };
  order.payment.status = "PAID";
  order.payment.approvedBy = approvedBy;
  order.payment.paidAt = new Date().toISOString();
  if (!order.payment.razorpayPaymentId) {
    order.payment.razorpayPaymentId = order.payment.utr ? `UPI_${order.payment.utr}` : `UPI_VERIFIED_${Date.now()}`;
  }

  try {
    deductInventoryForOrder(order);
  } catch (invErr) {
    console.error("Inventory deduction error (Paid):", invErr.message);
  }

  scheduleOrderAfterPayment(order);
  upsertSingleOrder(order);

  const invoiceUrl = getInvoiceUrl(order.orderId);
  const trackUrl = getOrderTrackUrl(order.orderId);
  const prepDelayMins = Number(db.config?.borzoPrepDelayMins ?? 15);
  const borzoTimeStr = order.borzoScheduledAt ? formatTimeIST(order.borzoScheduledAt) : `in ${prepDelayMins} mins`;
  const isDineInOrder = order.orderType === "DINE_IN";
  const isTakeawayOrder = order.orderType === "TAKEAWAY";

  addOwnerNotification({
    type: "PAYMENT_CONFIRMED",
    orderId: order.orderId,
    title: `✅ ₹${order.total} Verified (${approvedBy}) • #${order.orderId}`,
    message: isDineInOrder
      ? `🍽️ Dine-In (${order.tableNo || "Table 1"}) — Paid! Kitchen cooking started.`
      : isTakeawayOrder
        ? "🛍️ Takeaway — Paid! Kitchen cooking started."
        : order.orderType === "PRE_ORDER" && order.status === "Scheduled"
          ? `Scheduled for ${order.deliverySlot}! Kitchen wakeup at ${formatTimeIST(order.prepStartAt)} • Dispatch at ${borzoTimeStr}`
          : order.orderType === "PRE_ORDER"
            ? `Slot Order (${order.deliverySlot}) cooking now! Dispatch at ${borzoTimeStr}`
            : `Cooking started! Rider auto-books at ${borzoTimeStr}`
  });

  const confirmLine = isDineInOrder
    ? `• 🍽️ Dine-In (${order.tableNo || "Table 1"})`
    : isTakeawayOrder
      ? "• 🛍️ Takeaway"
      : `• 🛵 Delivery: ${order.customer.address}`;

  const trackLine = !isDineInOrder && !isTakeawayOrder && trackUrl ? `\n• Live Track: ${trackUrl}` : "";
  const itemsLine = (order.items || []).map((i) => `${i.qty}× ${i.name}`).join(", ");
  if (order.customer?.phone) {
    await sendWhatsAppMessage(order.customer.phone, {
      type: "text",
      text: {
        body:
          `✅ *Your order is confirmed! (#${order.orderId})*\n` +
          `${confirmLine}\n` +
          `• Items: ${itemsLine}\n` +
          `• Amount Paid: *₹${order.total}*\n` +
          `• Invoice: ${invoiceUrl}${trackLine}`
      }
    });
  }

  return { ok: true, order, borzoTimeStr };
}

async function rejectOrderUpiPayment(orderId) {
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) return { ok: false, error: "Order not found." };
  if (["Cancelled", "Rejected"].includes(order.status) || order.payment?.status === "EXPIRED") {
    return { ok: false, error: "Cannot reject payment on a cancelled or expired order." };
  }

  if (order.payment?.status === "PAID" && order.pendingAddon) {
    order.pendingAddon.status = "PENDING_UPI_QR";
    order.pendingAddon.rejectedAt = new Date().toISOString();
    upsertSingleOrder(order);
    if (order.customer?.phone) {
      const payUrl = order.payment?.shortUrl || getDirectUpiPayUrl(order.orderId);
      await sendWhatsAppMessage(order.customer.phone, {
        type: "text",
        text: {
          body:
            `❌ *Add-On Payment Not Received (#${order.orderId})*\n` +
            `Namaskar ${order.customer.name}, we have not received your add-on payment of *₹${order.pendingAddon.total}* yet.\n` +
            `👉 Pay here: ${payUrl}`
        }
      }).catch(() => {});
    }
    return { ok: true, order };
  }

  const wasPaid = order.payment?.status === "PAID";
  if (String(order.orderType || "").toUpperCase() !== "DINE_IN") {
    order.status = "Payment Pending";
  }
  if (!order.payment) order.payment = {};
  order.payment.status = "PENDING_UPI_QR";
  order.payment.rejectedAt = new Date().toISOString();
  delete order.payment.paidAt;
  order.borzoScheduledAt = null;
  order.prepStartAt = null;
  order.prepAlertSent = false;
  if (order.partner && order.partner.bookingStatus === "SCHEDULED") {
    order.partner = {
      provider: "Pending UPI",
      bookingStatus: "PENDING_PAYMENT",
      scheduledAt: null,
      name: "Awaiting Payment",
      trackingUrl: ""
    };
  }
  if (wasPaid) {
    try { restoreInventoryForOrder(order, "Payment Reverted to Unpaid"); } catch (_) {}
  }
  upsertSingleOrder(order);

  const payUrl = order.payment?.shortUrl || getDirectUpiPayUrl(order.orderId);
  if (order.customer?.phone) {
    await sendWhatsAppMessage(order.customer.phone, {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: `❌ Payment Failed (#${order.orderId})` },
        body: {
          text:
            `Namaskar ${order.customer.name}, we have *not received* your *₹${order.total}* payment yet for Order *#${order.orderId}*.\n\n` +
            `👉 *Pay ₹${order.total} via UPI QR:* ${payUrl}\n\n` +
            `⚠️ *Please only send "✅ I Have Paid" when you have actually paid.*`
        },
        action: {
          buttons: [
            { type: "reply", reply: { id: `CUST_PAID_${order.orderId}`, title: "✅ I Have Paid" } },
            { type: "reply", reply: { id: "BTN_TALK_OWNER", title: "💬 Talk to Owner" } }
          ]
        }
      }
    });
  }

  return { ok: true, order };
}

/**
 * Main Direct & Advance WhatsApp Message Handler (Auto-persists session to SQLite)
 */
async function handleIncomingWhatsAppMessage(args) {
  const result = await _handleIncomingWhatsAppMessageCore(args);
  if (result && result.session) {
    saveWhatsAppSession(result.session);
  }
  return result;
}

async function _handleIncomingWhatsAppMessageCore({
  fromPhone,
  text = "",
  buttonId = "",
  customerProfileName = "",
  location = null
}) {
  const rawPhoneDigits = String(fromPhone || "").replace(/\D/g, "");
  if (!rawPhoneDigits) {
    return { session: null, reply: null };
  }
  const session = getSession(fromPhone);
  session.lastInboundAt = new Date().toISOString();
  if (customerProfileName && session.customerName === "WhatsApp Customer") {
    session.customerName = customerProfileName;
  }

  const op = getOperatingStatus(db.config);
  const rawInput = (buttonId || text || "").trim();
  const lower = rawInput.toLowerCase();
  const ownerPhoneClean = normalizePhone(db.config?.ownerPhone || process.env.OWNER_WHATSAPP_NUMBER || "");
  const isOwnerSender = Boolean(ownerPhoneClean && session.phone === ownerPhoneClean);

  // ================= 0. OWNER WHATSAPP QUICK COMMANDS (STOCK / FISH RATE / 1-TAP PAYMENT APPROVE) =================
  if (isOwnerSender) {
    if (rawInput.startsWith("OWNER_APPROVE_PAY_") || /^approve\s+gc-\d+/i.test(rawInput)) {
      const ordId = rawInput.startsWith("OWNER_APPROVE_PAY_")
        ? rawInput.replace("OWNER_APPROVE_PAY_", "").trim()
        : rawInput.split(/\s+/)[1].toUpperCase().trim();
      const out = await approveOrderUpiPayment(ordId, "Owner WhatsApp 1-Tap");
      const reply = {
        type: "text",
        text: {
          body: out.ok
            ? `✅ *Payment Approved for #${ordId}!*\nOrder is now *${out.order.status}* & Borzo auto-books at *${out.borzoTimeStr || "scheduled time"}*. Customer receipt sent! 🙏`
            : `⚠️ ${out.error}`
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    if (rawInput.startsWith("OWNER_REJECT_PAY_")) {
      const ordId = rawInput.replace("OWNER_REJECT_PAY_", "").trim();
      const out = await rejectOrderUpiPayment(ordId);
      const reply = {
        type: "text",
        text: {
          body: out.ok
            ? `⚠️ Marked #${ordId} back to *Payment Pending* and sent a polite retry link to customer.`
            : `⚠️ ${out.error}`
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    // "stock out pomfret" / "stock in pomfret" (require explicit "stock " prefix so customer address text like "in borivali" never collides)
    const stockMatch = rawInput.match(/^stock\s+(out|in)\s+(.+)$/i);
    if (stockMatch) {
      const makeInStock = stockMatch[1].toLowerCase() === "in";
      const query = stockMatch[2].trim().toLowerCase();
      const matchedItems = db.menu.filter(
        (m) => m.name.toLowerCase().includes(query) || m.id.toLowerCase() === query
      );
      if (matchedItems.length === 0) {
        const reply = { type: "text", text: { body: `⚠️ No menu dish matched _"${stockMatch[2]}"_.` } };
        await sendWhatsAppMessage(session.phone, reply);
        return { session, reply };
      }
      matchedItems.forEach((m) => {
        m.inStock = makeInStock;
      });
      saveDb(db);
      const names = matchedItems.map((m) => `• *${m.name}* (₹${m.price}) → ${makeInStock ? "🟢 IN STOCK" : "🔴 OUT OF STOCK"}`).join("\n");
      const reply = {
        type: "text",
        text: { body: `✅ *Menu Stock Updated Instantly:*\n${names}` }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    // "rate surmai 450" / "price pomfret thali 0"
    const rateMatch = rawInput.match(/^(?:rate|price)\s+(.+?)\s+(\d{1,4})$/i);
    if (rateMatch) {
      const query = rateMatch[1].trim().toLowerCase();
      const newPrice = Number(rateMatch[2]);
      const item = db.menu.find(
        (m) => m.name.toLowerCase() === query || m.name.toLowerCase().includes(query) || m.id.toLowerCase() === query
      );
      if (!item) {
        const reply = { type: "text", text: { body: `⚠️ Dish _"${rateMatch[1]}"_ not found in menu.` } };
        await sendWhatsAppMessage(session.phone, reply);
        return { session, reply };
      }
      const oldPrice = item.price;
      item.price = newPrice;
      item.inStock = newPrice > 0;
      saveDb(db);
      const reply = {
        type: "text",
        text: {
          body: `💰 *Daily Rate Updated!* ✅\n• Dish: *${item.name}*\n• Old Price: ₹${oldPrice} → *New Price: ₹${newPrice}*\n• Status: ${item.inStock ? "🟢 Enabled" : "🔴 Disabled (₹0)"}`
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    if (lower === "fish" || lower === "aps" || lower === "fish rates") {
      const apsList = db.menu
        .filter((m) => m.isAPS || /surmai|pomfret|bangda|kolambi|bombil/i.test(m.name))
        .map((m) => `• ${m.inStock ? "🟢" : "🔴"} *${m.name}*: ₹${m.price}`)
        .join("\n");
      const reply = {
        type: "text",
        text: {
          body:
            `🐟 *Today's Coastal Fish & APS Menu Rates:*\n${apsList}\n\n` +
            `*Quick Owner Commands:*\n` +
            `• _rate surmai thali 450_\n` +
            `• _stock out pomfret_\n` +
            `• _stock in pomfret_`
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }
  }

  // Customer taps "✅ I Have Paid" (initial or retry after Owner marked "Not Paid")
  if (rawInput.startsWith("CUST_PAID_")) {
    const ordId = rawInput.replace("CUST_PAID_", "").trim();
    const ord = (db.orders || []).find((o) => o.orderId === ordId);
    if (!ord) {
      const reply = { type: "text", text: { body: `⚠️ Order #${ordId} not found.` } };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }
    if (ord.status === "Cancelled" || ord.status === "Rejected" || ord.payment?.status === "EXPIRED") {
      const reply = {
        type: "text",
        text: { body: `❌ Order *#${ordId}* was cancelled (or payment window expired). Please place a fresh order!` }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }
    if (ord.payment?.status === "PAID") {
      const reply = {
        type: "text",
        text: { body: `✅ Order *#${ordId}* is already *PAID & Confirmed*!\n🧾 Invoice: ${getInvoiceUrl(ord.orderId)}` }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }
    ord.status = "Payment Verification Pending";
    ord.payment = { ...(ord.payment || {}), method: ord.payment?.method || "MANUAL_UPI", status: "AWAITING_OWNER_VERIFY", submittedAt: new Date().toISOString() };
    upsertSingleOrder(ord);

    addOwnerNotification({
      type: "PAYMENT_VERIFY_REQUEST",
      orderId: ord.orderId,
      title: `🔔 Verify Payment ₹${ord.total} • #${ord.orderId}`,
      message: `${ord.customer?.name || "Customer"} tapped "I Have Paid". Open Live Orders and click ✅ Verify Paid or ❌ Not Paid.`
    });

    if (ownerPhoneClean) {
      await sendWhatsAppMessage(ownerPhoneClean, {
        type: "interactive",
        interactive: {
          type: "button",
          header: { type: "text", text: `🔔 Verify Payment #${ord.orderId}` },
          body: {
            text: `Customer *${ord.customer?.name || "Guest"}* (${ord.customer?.phone || ""}) clicked *I Have Paid* for *₹${ord.total}*.\nCheck your bank/UPI app & tap below:`
          },
          action: {
            buttons: [
              { type: "reply", reply: { id: `OWNER_APPROVE_PAY_${ord.orderId}`, title: "✅ Verify Paid" } },
              { type: "reply", reply: { id: `OWNER_REJECT_PAY_${ord.orderId}`, title: "❌ Not Paid" } }
            ]
          }
        }
      });
    }

    const reply = {
      type: "text",
      text: {
        body: `⏳ *Payment Verification Sent (#${ord.orderId})*\nWe've notified the kitchen owner to verify *₹${ord.total}*.\nOnce verified, you'll receive your confirmed order & invoice right here! 🙏`
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // WhatsApp Bot Automation Disabled Toggle (for now)
  if (db.config?.whatsappBotEnabled === false || db.config?.automations?.whatsappBotEnabled === false) {
    return { session, reply: null, botDisabled: true };
  }

  // Kitchen Closed Toggle
  if (!db.config.shopOpen) {
    const reply = {
      type: "text",
      text: {
        body: "Namaskar! 🙏 Kitchen is currently closed right now. We look forward to serving you soon!"
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // Smart anti-spam cooldown: avoid repeating View Menu on rapid follow-ups or CRM chat replies
  session.step = "IDLE";
  const nowMs = Date.now();
  const lastMenuMs = Number(session.lastViewMenuSentAt || 0);
  const elapsedMs = nowMs - lastMenuMs;
  const isExplicitMenuAsk = buttonId === "BTN_VIEW_MENU" || /^(hi|hii+|hello|hey|menu|order|start|namaste|namaskar)$/i.test(String(text || "").trim());
  const minCooldownMs = isExplicitMenuAsk ? 2 * 60 * 1000 : 15 * 60 * 1000;
  if (lastMenuMs && elapsedMs < minCooldownMs) {
    return { session, reply: null, throttled: true };
  }
  session.lastViewMenuSentAt = nowMs;
  const viewMenuOnlyReply = buildViewMenuReply(session);
  await sendWhatsAppMessage(session.phone, viewMenuOnlyReply);
  return { session, reply: viewMenuOnlyReply };

  // ================= LEGACY FLOWS DISABLED BELOW =================
  if (false && (rawInput.startsWith("RATE_") || session.step === "AWAITING_FEEDBACK")) {
    const ratingNum = rawInput.startsWith("RATE_") ? Number(rawInput.replace("RATE_", "")) : 5;
    const targetOrder =
      db.orders.find((o) => o.orderId === session.lastOrderId) ||
      db.orders.find((o) => normalizePhone(o.customer.phone) === session.phone) ||
      db.orders[0];

    if (targetOrder) {
      targetOrder.feedback = {
        rating: ratingNum || 5,
        comment: text || `Rated ${ratingNum}/5 on WhatsApp`,
        submittedAt: new Date().toISOString()
      };
      saveDb(db);
    }
    session.step = "IDLE";
    const reply = {
      type: "text",
      text: {
        body: `🙏 *Khup Dhanyavad!* Thank you for your ${ratingNum || 5}★ review on Gaav Curry. Looking forward to serving your next Gavran feast!`
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 2. TALK TO KITCHEN / SUPPORT (ROUTED TO DASHBOARD NOTIFICATIONS & CRM INBOX) =================
  if (rawInput === "BTN_TALK_OWNER" || rawInput === "BTN_OWNER" || lower === "owner" || lower === "talk to owner") {
    session.step = "AWAITING_OWNER_MSG";
    const reply = {
      type: "text",
      text: {
        body: `💬 *Direct Support — Gaav Curry Kitchen*\nPlease type your query below (e.g. today's fresh APS Surmai/Pomfret catch, bulk catering, custom spice level). Our kitchen team will see it immediately on the live console and reply here:`
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  if (session.step === "AWAITING_OWNER_MSG" && !["hi", "menu", "cart", "track"].includes(lower)) {
    session.step = "IDLE";
    addOwnerNotification({
      type: "TALK_TO_OWNER",
      phone: session.phone,
      title: `💬 Customer Support Message (+${session.phone})`,
      message: `${session.customerName}: "${text}" — Open WhatsApp CRM tab to reply!`
    });
    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        body: {
          text: `✅ Your message has been received by our Gaav Curry team! We will reply here shortly.\n\nWould you like to browse today's menu in the meantime?`
        },
        action: {
          buttons: [
            { type: "reply", reply: { id: "BTN_VIEW_MENU", title: "View Menu 🍽️" } },
            { type: "reply", reply: { id: "BTN_TRACK_ORDER", title: "Track Order 🛵" } }
          ]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 3. TRACK ORDER (STRICTLY CUSTOMER'S OWN ORDER ONLY) =================
  if (rawInput === "BTN_TRACK_ORDER" || lower === "track" || lower === "track order") {
    const order =
      db.orders.find((o) => o.orderId === session.lastOrderId && normalizePhone(o.customer?.phone) === session.phone) ||
      db.orders.find((o) => normalizePhone(o.customer?.phone) === session.phone);

    let bodyText = "You don't have an active order right now. Tap *View Menu* or send *Menu* to order hot Gavran food! 🍛";
    if (order) {
      const hasLivePartner =
        order.partner &&
        order.partner.ok !== false &&
        !["PENDING_PAYMENT", "PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED", "SCHEDULED"].includes(order.partner.bookingStatus);
      const partnerDesc = hasLivePartner
        ? `${order.partner.name || "Borzo Express Rider"}${order.partner.phone ? ` (${order.partner.phone})` : ""}`
        : order.status === "Delivered"
        ? "Completed ✅"
        : "Being assigned once food is packed 🛵";
      const trackLine =
        hasLivePartner && order.partner.trackingUrl && order.status !== "Delivered"
          ? `\n• Borzo Rider Map: ${order.partner.trackingUrl}`
          : "";
      const statusPageLine = `\n• Live Order Page: ${getOrderTrackUrl(order.orderId)}`;

      bodyText =
        `🛵 *Live Order Status (#${order.orderId})*\n` +
        `• Status: *${order.status}*\n` +
        (order.deliverySlot ? `• Slot: ${order.deliverySlot}\n` : "") +
        `• Area: ${order.customer.areaName || "Mumbai"}\n` +
        `• Total: ₹${order.total} (${order.payment?.method || "UPI"})\n` +
        `• Delivery Partner: ${partnerDesc}` +
        (order.otp ? `\n• Borzo OTP: *${order.otp}*` : "") +
        statusPageLine +
        trackLine;
    }

    const reply = {
      type: "text",
      text: { body: bodyText }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 4. CLEAR CART =================
  if (rawInput === "BTN_CLEAR_CART" || lower === "clear" || lower === "clear cart") {
    session.cart = [];
    session.thaliSharing = null;
    session.couponCode = null;
    session.selectedFreeDish = null;
    session.step = "IDLE";
    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: "🗑️ Your cart has been cleared. Tap below to start fresh:" },
        action: {
          buttons: [{ type: "reply", reply: { id: "BTN_VIEW_MENU", title: "View Menu 🍽️" } }]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 5. GREETING / VIEW MENU ONLY (DIRECT PERSONALIZED LINK) =================
  if (
    rawInput === "BTN_VIEW_MENU" ||
    lower === "hi" ||
    lower === "hii" ||
    lower === "hey" ||
    lower === "hello" ||
    lower === "namaskar" ||
    lower === "start" ||
    lower === "menu" ||
    lower === "view menu" ||
    lower === "order"
  ) {
    session.step = "IDLE";
    const reply = buildViewMenuReply(session, op);
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  if (rawInput === "BTN_REPEAT_LAST_ORDER" || lower === "repeat" || lower === "reorder" || lower === "repeat order") {
    const repeatCandidate = getLastRepeatOrder(session.phone);
    if (!repeatCandidate) {
      const reply = {
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: "ℹ️ No previous order found for your number yet! Tap *View Menu* below to place your first Gavran order:" },
          action: {
            buttons: [
              { type: "reply", reply: { id: "BTN_VIEW_MENU", title: "🍽️ View Menu" } },
              { type: "reply", reply: { id: "BTN_QUICK_THALIS", title: "🍱 Popular Thalis" } }
            ]
          }
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    session.cart = repeatCandidate.validItems.map((it) => ({
      id: it.id,
      qty: Math.max(1, Number(it.qty) || 1)
    }));
    session.cartUpdatedAt = new Date().toISOString();
    session.abandonedReminderSent = false;

    const cartSubtotal = session.cart.reduce((s, c) => {
      const m = db.menu.find((item) => item.id === c.id);
      return s + (Number(m?.price) || 0) * (Number(c.qty) || 1);
    }, 0);

    const saved = getSavedCustomerAddress(session.phone, cartSubtotal);
    if (saved) {
      session.address = saved.address;
      session.locationInfo = saved.loc;
      if (saved.customerName && session.customerName === "WhatsApp Customer") {
        session.customerName = saved.customerName;
      }
      session.step = "AWAITING_PAYMENT";
      const pricing = calculateCartPricing({
        items: session.cart,
        location: saved.loc,
        address: session.address,
        thaliSharing: session.thaliSharing,
        couponCode: session.couponCode,
        selectedFreeDish: session.selectedFreeDish
      });
      const reply = buildOrderSummaryInteractiveMessage(session, pricing);
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    session.step = "CART";
    const pricing = calculateCartPricing({ items: session.cart });
    const cartSummary = pricing.items.map((i) => `• ${i.name} ×${i.qty} = ₹${i.lineTotal}`).join("\n");
    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: "🔁 Last Order Loaded to Cart!" },
        body: {
          text: `*Items Added:*\n${cartSummary}\n\n*Subtotal: ₹${pricing.itemsSubtotal}*\nTap *✅ Checkout & Pay* below to confirm your delivery address:`
        },
        action: {
          buttons: [
            { type: "reply", reply: { id: "BTN_CHECKOUT", title: "✅ Checkout & Pay" } },
            { type: "reply", reply: { id: "BTN_EDIT_CART", title: "✏️ Edit Cart / Qty" } },
            { type: "reply", reply: { id: "BTN_VIEW_MENU", title: "➕ Add More" } }
          ]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 5B. CUSTOMER COOKING / SPICE INSTRUCTIONS (PRINTED ON KOT) =================
  const directNoteMatch = rawInput.match(/^(?:note|cooking note|instructions?|spice)\s*[:\-]\s*(.+)$/i);
  if (
    rawInput === "BTN_COOKING_NOTE" ||
    lower === "cooking note" ||
    lower === "add note" ||
    lower === "instructions"
  ) {
    session.step = "AWAITING_COOKING_NOTE";
    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: "🌶️ Kitchen & Spice Instructions" },
        body: {
          text:
            `Tap a quick instruction below for our chefs, OR *type any custom cooking note* (e.g. _"Jowar bhakari kadak, less oil, extra rassa"_):`
        },
        action: {
          buttons: [
            { type: "reply", reply: { id: "NOTE_LESS_SPICY", title: "🌶️ Less Spicy" } },
            { type: "reply", reply: { id: "NOTE_EXTRA_SPICY", title: "🔥 Gavran Spicy" } },
            { type: "reply", reply: { id: "NOTE_KADAK_BHAKARI", title: "🫓 Kadak Bhakari" } }
          ]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  const presetNotes = {
    NOTE_LESS_SPICY: "Less Spicy (Mild Masala)",
    NOTE_EXTRA_SPICY: "Extra Gavran Spicy (Zanzanit)",
    NOTE_KADAK_BHAKARI: "Roast Bhakari Crispy / Kadak"
  };

  if (
    presetNotes[rawInput] ||
    directNoteMatch ||
    (session.step === "AWAITING_COOKING_NOTE" &&
      rawInput &&
      !rawInput.startsWith("BTN_") &&
      !rawInput.startsWith("PAY_") &&
      !["menu", "cart", "clear", "hi", "hello"].includes(lower))
  ) {
    const noteText = presetNotes[rawInput] || (directNoteMatch ? directNoteMatch[1].trim() : rawInput.trim());
    session.kitchenNotes = noteText.slice(0, 140);

    if (session.cart.length > 0 && session.locationInfo && session.locationInfo.eligible) {
      session.step = "AWAITING_PAYMENT";
      const updatedPricing = calculateCartPricing({
        items: session.cart,
        location: session.locationInfo,
        address: session.address,
        thaliSharing: session.thaliSharing,
        couponCode: session.couponCode,
        selectedFreeDish: session.selectedFreeDish
      });
      const reply = buildOrderSummaryInteractiveMessage(session, updatedPricing);
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    session.step = session.cart.length > 0 ? "CART" : "IDLE";
    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: "📝 Cooking Note Saved!" },
        body: {
          text: `✅ Chef instruction saved: *"${session.kitchenNotes}"*\n_(This will be printed directly on your Kitchen KOT!)_`
        },
        action: {
          buttons:
            session.cart.length > 0
              ? [
                  { type: "reply", reply: { id: "BTN_CHECKOUT", title: "✅ Checkout & Pay" } },
                  { type: "reply", reply: { id: "BTN_VIEW_MENU", title: "➕ Add More Items" } }
                ]
              : [{ type: "reply", reply: { id: "BTN_VIEW_MENU", title: "🍽️ View Menu" } }]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 6. ALL 8 MENU CATEGORIES + PAGINATED 50-DISH LISTS (ZERO PRICE TRUNCATION) =================
  const CATEGORY_ICONS = {
    "Thalis": "🍱",
    "Non-Veg Main": "🍗",
    "Veg Main": "🥘",
    "Biryani & Rice": "🍚",
    "Breads": "🫓",
    "Snacks & Fasting": "🥗",
    "Starters": "🔥",
    "Tandoori & Starters": "🔥",
    "Beverages & Seasonal": "🥤"
  };

  // Preserves 100% of the exact ₹Price at the end of 24-char WhatsApp row titles (never chops ₹300 -> ₹30!)
  function formatWhatsAppDishTitle(m) {
    const prefix = `${m.isVeg ? "🟢" : "🔴"} `; // 3 UTF-16 code units
    const priceSuffix = ` ₹${m.price}`; // e.g. " ₹300" (5 chars)
    const maxNameLen = Math.max(5, 24 - prefix.length - priceSuffix.length);
    let cleanName = String(m.name || "")
      .replace(/\s*\(APS\)/gi, "")
      .replace(/\s*\(Regular\)/gi, " Reg")
      .replace(/\s*\(Full[^)]*\)/gi, " Full")
      .replace(/\s*\(Tandul\)/gi, "")
      .replace(/\s*\(Plate\s*-\s*\d+\s*pcs\)/gi, "")
      .replace(/\s*\(\d+\s*pcs\)/gi, "")
      .replace(/\s*\(Vati\)/gi, "")
      .trim();
    if (cleanName.length > maxNameLen) {
      cleanName = cleanName.slice(0, maxNameLen - 1).trimEnd() + "…";
    }
    return `${prefix}${cleanName}${priceSuffix}`;
  }

  // Preserves 100% of the (count) suffix on 24-char WhatsApp category row titles
  function formatWhatsAppCategoryTitle(icon, catName, count) {
    const prefix = `${icon} `; // 3 UTF-16 code units
    const suffix = ` (${count})`; // 4 or 5 chars
    const maxCatLen = Math.max(6, 24 - prefix.length - suffix.length);
    let shortCat = String(catName || "")
      .replace("Tandoori & Starters", "Starters")
      .replace("Beverages & Seasonal", "Drinks & Seasonal")
      .replace("Snacks & Fasting", "Snacks & Upvas")
      .trim();
    if (shortCat.length > maxCatLen) {
      shortCat = shortCat.slice(0, maxCatLen - 1).trimEnd() + "…";
    }
    return `${prefix}${shortCat}${suffix}`;
  }

  function getDistinctMenuCategories() {
    const fromCfg = (db.categories || []).filter((c) => c && c !== "All");
    const extras = [];
    for (const m of db.menu || []) {
      if (m.category && !fromCfg.includes(m.category) && !extras.includes(m.category)) {
        extras.push(m.category);
      }
    }
    return [...fromCfg, ...extras].filter((cat) => db.menu.some((m) => m.category === cat && m.inStock)).slice(0, 10);
  }

  function buildPaginatedCategoryReply(catIdx, page = 0) {
    const activeCats = getDistinctMenuCategories();
    const catName = activeCats[catIdx] || activeCats[0] || "Thalis";
    const icon = CATEGORY_ICONS[catName] || "🍽️";
    const allInStock = db.menu.filter((m) => m.inStock && m.category === catName);

    let sliceItems = [];
    let navRows = [];

    if (allInStock.length <= 10 && page === 0) {
      sliceItems = allInStock;
    } else {
      const pageSize = page === 0 ? 9 : 8;
      const start = page === 0 ? 0 : 9 + (page - 1) * 8;
      sliceItems = allInStock.slice(start, start + pageSize);
      const remaining = allInStock.length - (start + sliceItems.length);

      if (remaining > 0) {
        const previewNames = allInStock
          .slice(start + sliceItems.length, start + sliceItems.length + 3)
          .map((d) => d.name.split(" ")[0])
          .join(", ");
        navRows.push({
          id: `CAT_IDX_${catIdx}_P_${page + 1}`,
          title: `➡️ More (${remaining} Dishes)`.slice(0, 24),
          description: `View ${previewNames}... (Page ${page + 2})`.slice(0, 72)
        });
      }
      if (page > 0) {
        navRows.push({
          id: `CAT_IDX_${catIdx}_P_${page - 1}`,
          title: `⬅️ Previous Page`,
          description: `Back to Page ${page} of ${catName}`
        });
      }
    }

    const dishRows = sliceItems.map((m) => ({
      id: `ADD_${m.id}`,
      title: formatWhatsAppDishTitle(m),
      description: `${m.name} (₹${m.price})${m.quantity ? ` • ${m.quantity}` : ""} — ${m.description || m.marathi || ""}`.slice(0, 72)
    }));

    return {
      type: "interactive",
      interactive: {
        type: "list",
        header: { type: "text", text: `${icon} ${catName}${page > 0 ? ` (Page ${page + 1})` : ""}`.slice(0, 60) },
        body: {
          text:
            catName === "Thalis"
              ? `All Thalis include fresh Jowar/Bajra Bhakari or Chapati, Gavran Rassa & Indrayani Rice.\n🎁 *FREE Konkani Solkadhi* with every Thali!\n\nTap below to pick from all ${allInStock.length} Thalis:`
              : `Showing *${catName}* (${allInStock.length} fresh dishes available).\nTap below to add a dish to your cart:`
        },
        footer: { text: "Gaav Curry Chandivali • 100% Fresh" },
        action: {
          button: `Select Dish ${icon}`.slice(0, 20),
          sections: [{ title: `${catName}`.slice(0, 24), rows: [...dishRows, ...navRows] }]
        }
      }
    };
  }

  if (rawInput === "BTN_VIEW_MENU" || lower === "menu" || lower === "view menu") {
    session.step = "BROWSING_MENU";
    const activeCats = getDistinctMenuCategories();
    const categoryRows = activeCats.map((catName, idx) => {
      const itemsInCat = db.menu.filter((m) => m.inStock && m.category === catName);
      const icon = CATEGORY_ICONS[catName] || "🍽️";
      const sampleNames = itemsInCat.slice(0, 4).map((m) => m.name.replace(/\s*\(APS\)/i, "")).join(", ");
      return {
        id: `CAT_IDX_${idx}_P_0`,
        title: formatWhatsAppCategoryTitle(icon, catName, itemsInCat.length),
        description: sampleNames.slice(0, 72)
      };
    });

    const reply = {
      type: "interactive",
      interactive: {
        type: "list",
        header: { type: "text", text: "Gaav Curry • Full Menu (50+ Dishes)" },
        body: {
          text: `🍽️ *Gaav Curry Kitchen (Chandivali)*\nDelivering across Mumbai up to 40 km via Borzo.\n\nChoose any of our *${activeCats.length} food categories* below, or type any dish name (e.g. _"2 Surmai Thali"_, _"Biryani"_, _"Bhakari"_):`
        },
        footer: { text: "Free delivery within 6 km on orders >₹499" },
        action: {
          button: "Choose Category 📂",
          sections: [{ title: "All Menu Categories", rows: categoryRows }]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 7. POPULAR THALIS & PAGINATED CATEGORY HANDLERS =================
  if (rawInput === "BTN_QUICK_THALIS" || rawInput === "CAT_THALIS" || lower === "thali" || lower === "thalis") {
    const activeCats = getDistinctMenuCategories();
    const thaliIdx = Math.max(0, activeCats.findIndex((c) => c === "Thalis"));
    const reply = buildPaginatedCategoryReply(thaliIdx, 0);
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  const catPageMatch = rawInput.match(/^CAT_IDX_(\d+)_P_(\d+)$/);
  if (catPageMatch) {
    const catIdx = parseInt(catPageMatch[1], 10);
    const pageNum = parseInt(catPageMatch[2], 10);
    const reply = buildPaginatedCategoryReply(catIdx, pageNum);
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // Legacy CAT_* button support (for older chat bubbles)
  if (rawInput.startsWith("CAT_")) {
    const activeCats = getDistinctMenuCategories();
    let idx = 0;
    if (rawInput === "CAT_CHICKEN_MUTTON" || rawInput === "CAT_SEAFOOD") idx = Math.max(0, activeCats.indexOf("Non-Veg Main"));
    else if (rawInput === "CAT_BHAKARI") idx = Math.max(0, activeCats.indexOf("Breads"));
    else if (rawInput === "CAT_STARTERS_DRINKS") idx = Math.max(0, activeCats.indexOf("Snacks & Fasting"));
    const reply = buildPaginatedCategoryReply(idx, 0);
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 8B. INTERACTIVE CART EDITOR (+1 QTY / -1 REMOVE / CLEAR) =================
  if (rawInput === "BTN_EDIT_CART" || lower === "edit cart") {
    if (session.cart.length === 0) {
      const reply = {
        type: "text",
        text: { body: "🛒 Your cart is currently empty. Send *Menu* to add dishes!" }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    const editRows = [];
    for (const c of session.cart.slice(0, 4)) {
      const m = db.menu.find((item) => item.id === c.id);
      if (!m) continue;
      editRows.push({
        id: `CART_INC_${c.id}`,
        title: `➕ +1 ${m.name}`.slice(0, 24),
        description: `Increase qty: ${c.qty} → ${c.qty + 1} (₹${m.price} each)`.slice(0, 72)
      });
      editRows.push({
        id: `CART_DEC_${c.id}`,
        title: `${c.qty > 1 ? "➖ -1" : "❌ Remove"} ${m.name}`.slice(0, 24),
        description: c.qty > 1 ? `Reduce qty: ${c.qty} → ${c.qty - 1}` : `Remove ${m.name} from cart`
      });
    }
    editRows.push({
      id: "BTN_APPLY_COUPON",
      title: "🏷️ Apply Promo Coupon",
      description: "Apply a discount or free dish voucher"
    });
    editRows.push({
      id: "BTN_CLEAR_CART",
      title: "🗑️ Clear Entire Cart",
      description: "Remove all items and start fresh"
    });

    const reply = {
      type: "interactive",
      interactive: {
        type: "list",
        header: { type: "text", text: "✏️ Edit Your Cart & Quantities" },
        body: { text: "Select an action below to increase quantity (`+1`), reduce/remove an item (`-1`), or apply a coupon:" },
        footer: { text: "Gaav Curry Cart Manager" },
        action: {
          button: "Modify Cart ✏️",
          sections: [{ title: "Cart Actions", rows: editRows.slice(0, 10) }]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  if (rawInput.startsWith("CART_INC_") || rawInput.startsWith("CART_DEC_")) {
    const isInc = rawInput.startsWith("CART_INC_");
    const targetId = rawInput.replace(isInc ? "CART_INC_" : "CART_DEC_", "").trim();
    const idx = session.cart.findIndex((c) => c.id === targetId);

    if (idx >= 0) {
      if (isInc) {
        session.cart[idx].qty = Math.min(20, (Number(session.cart[idx].qty) || 1) + 1);
      } else {
        session.cart[idx].qty = (Number(session.cart[idx].qty) || 1) - 1;
        if (session.cart[idx].qty <= 0) {
          session.cart.splice(idx, 1);
        }
      }
      session.cartUpdatedAt = session.cart.length > 0 ? new Date().toISOString() : null;
    }

    if (session.cart.length === 0) {
      session.step = "IDLE";
      const reply = {
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: "🗑️ All items removed — your cart is now empty." },
          action: {
            buttons: [{ type: "reply", reply: { id: "BTN_VIEW_MENU", title: "🍽️ View Menu" } }]
          }
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    const pricing = calculateCartPricing({
      items: session.cart,
      location: session.locationInfo || session.address,
      address: session.address,
      thaliSharing: session.thaliSharing,
      couponCode: session.couponCode,
      selectedFreeDish: session.selectedFreeDish
    });
    const cartSummary = pricing.items.map((i) => `• ${i.name} ×${i.qty} = ₹${i.lineTotal}`).join("\n");
    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: "🛒 Cart Updated ✅" },
        body: {
          text: `*Updated Cart:*\n${cartSummary}\n\n*Items Subtotal: ₹${pricing.itemsSubtotal}*\nWhat would you like to do next?`
        },
        action: {
          buttons: [
            { type: "reply", reply: { id: "BTN_CHECKOUT", title: "✅ Checkout & Pay" } },
            { type: "reply", reply: { id: "BTN_EDIT_CART", title: "✏️ Edit Cart / Qty" } },
            { type: "reply", reply: { id: "BTN_VIEW_MENU", title: "➕ Add More Items" } }
          ]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 9. ADD ITEM VIA BUTTON (ADD_<id>) OR NATURAL TEXT (+ SOLD-OUT ALTERNATIVES) =================
  let itemToAdd = null;
  let soldOutRequested = null;
  let addQty = 1;

  if (rawInput.startsWith("ADD_")) {
    const itemId = rawInput.replace("ADD_", "");
    const anyItem = db.menu.find((m) => m.id === itemId);
    if (anyItem && anyItem.inStock) {
      itemToAdd = anyItem;
      addQty = 1;
    } else if (anyItem && !anyItem.inStock) {
      soldOutRequested = anyItem;
    }
  } else if (rawInput === "BTN_ADD_ONE_MORE" && session.lastAddedItemId) {
    const found = db.menu.find((m) => m.id === session.lastAddedItemId && m.inStock);
    if (found) {
      itemToAdd = found;
      addQty = 1;
    }
  } else if (session.step !== "AWAITING_ADDRESS" && session.step !== "AWAITING_PAYMENT") {
    // Check if natural text matches any menu dish (e.g. "2 chicken thali", "surmai")
    const match = findMenuItemFromText(rawInput);
    if (match) {
      itemToAdd = match.item;
      addQty = match.qty;
    } else {
      soldOutRequested = findSoldOutMenuItemFromText(rawInput);
    }
  }

  if (soldOutRequested) {
    const sameCatAlts = db.menu
      .filter((m) => m.inStock && m.category === soldOutRequested.category && m.isVeg === soldOutRequested.isVeg)
      .slice(0, 2);
    const fallbackAlts =
      sameCatAlts.length > 0
        ? sameCatAlts
        : db.menu.filter((m) => m.inStock && m.category === soldOutRequested.category).slice(0, 2);
    const finalAlts =
      fallbackAlts.length > 0 ? fallbackAlts : db.menu.filter((m) => m.inStock && m.isThali).slice(0, 2);

    const altLines = finalAlts.map((a) => `• *${a.name}* — ₹${a.price}`).join("\n");
    const altButtons = finalAlts.map((a) => ({
      type: "reply",
      reply: { id: `ADD_${a.id}`, title: `➕ ${a.name}`.slice(0, 20) }
    }));
    altButtons.push({ type: "reply", reply: { id: "BTN_VIEW_MENU", title: "🍽️ Full Menu" } });

    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: `😔 ${soldOutRequested.name} Sold Out`.slice(0, 60) },
        body: {
          text:
            `Sorry! *${soldOutRequested.name}* is freshly *Sold Out* right now.\n\n` +
            `🔥 *Fresh Alternatives Ready in Kitchen:*\n${altLines}\n\n` +
            `Tap below to add in 1 click:`
        },
        action: { buttons: altButtons.slice(0, 3) }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  if (itemToAdd) {
    const existing = session.cart.find((c) => c.id === itemToAdd.id);
    if (existing) {
      existing.qty += addQty;
    } else {
      session.cart.push({ id: itemToAdd.id, qty: addQty });
    }
    session.lastAddedItemId = itemToAdd.id;
    session.cartUpdatedAt = new Date().toISOString();
    session.abandonedReminderSent = false;
    session.step = "CART";

    const pricing = calculateCartPricing({
      items: session.cart,
      location: session.locationInfo || session.address,
      address: session.address,
      thaliSharing: session.thaliSharing,
      couponCode: session.couponCode,
      selectedFreeDish: session.selectedFreeDish
    });

    const cartSummary = pricing.items.map((i) => `• ${i.name} ×${i.qty} = ₹${i.lineTotal}`).join("\n");
    const solkadhiOffer = pricing.freeSolkadhiEligible ? "🎁 *FREE Konkani Solkadhi included with Thali!*\n" : "";
    const couponLine = pricing.couponApplied
      ? (pricing.couponFreeItem
          ? `🏷️ *Coupon (${pricing.couponApplied}):* 🎁 FREE ${pricing.couponFreeItem}\n`
          : `🏷️ *Coupon (${pricing.couponApplied}):* -₹${pricing.couponDiscount} OFF\n`)
      : "";

    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: `Added ${itemToAdd.name} ✅` },
        body: {
          text: `*🛒 Your Cart:*\n${cartSummary}\n\n${solkadhiOffer}${couponLine}*Items Subtotal: ₹${pricing.itemsSubtotal}*\n🚚 *Delivery:* Eligible within 40 km of Chandivali Kitchen\n\nWhat would you like to do next?`
        },
        action: {
          buttons: [
            { type: "reply", reply: { id: "BTN_CHECKOUT", title: "✅ Checkout & Pay" } },
            { type: "reply", reply: { id: "BTN_EDIT_CART", title: "✏️ Edit Cart / Qty" } },
            { type: "reply", reply: { id: "BTN_VIEW_MENU", title: "➕ Add More Items" } }
          ]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 9B. COUPONS & COMPLIMENTARY FREE DISH SELECTION ON WHATSAPP =================
  const activeCoupons = (db.config.coupons || []).filter((c) => c.active !== false);
  const directTypedCoupon = activeCoupons.find((c) => c.code.toUpperCase() === rawInput.toUpperCase());

  if (rawInput === "BTN_APPLY_COUPON" || lower === "coupon" || lower === "coupons" || lower === "offers") {
    if (activeCoupons.length === 0) {
      const reply = {
        type: "text",
        text: { body: "ℹ️ No promotional coupons are active right now. Tap *📍 Pin Map & Pay* to continue with your order." }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    const couponRows = activeCoupons.slice(0, 10).map((c) => {
      const isFreeDish = c.discountType === "FREE_ITEM" || !c.discountValue || Number(c.discountValue) <= 0;
      const benefitText = isFreeDish
        ? `🎁 FREE ${c.freeItem || "Complimentary Dish"}`
        : (c.discountType === "PERCENT" ? `${c.discountValue}% OFF` : `Flat ₹${c.discountValue} OFF`);
      return {
        id: `APPLY_COUPON_${c.code}`,
        title: `🏷️ ${c.code} (${benefitText})`.slice(0, 24),
        description: `Min Order ₹${c.minOrder || 0} • ${c.description || benefitText}`.slice(0, 72)
      };
    });

    const reply = {
      type: "interactive",
      interactive: {
        type: "list",
        header: { type: "text", text: "🏷️ Available Coupons & Free Dish Offers" },
        body: {
          text: "Select a promo coupon below to apply a discount or claim a *FREE Complimentary Dish from our Menu*:"
        },
        footer: { text: "Gaav Curry Instant Voucher Validation" },
        action: {
          button: "Select Coupon 🏷️",
          sections: [{ title: "Active Vouchers", rows: couponRows }]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  if (rawInput.startsWith("APPLY_COUPON_") || directTypedCoupon) {
    const codeToApply = directTypedCoupon ? directTypedCoupon.code : rawInput.replace("APPLY_COUPON_", "").trim().toUpperCase();
    const couponObj = activeCoupons.find((c) => c.code.toUpperCase() === codeToApply);

    if (!couponObj) {
      const reply = {
        type: "text",
        text: { body: `⚠️ Coupon *${codeToApply}* is invalid or expired.` }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    const tempPricing = calculateCartPricing({
      items: session.cart,
      location: session.locationInfo || session.address,
      address: session.address,
      thaliSharing: session.thaliSharing,
      couponCode: couponObj.code,
      customerPhone: session.phone
    });

    if (tempPricing.couponError) {
      const needMore = Math.max(0, (Number(couponObj.minOrder) || 0) - tempPricing.subtotal);
      const reply = {
        type: "interactive",
        interactive: {
          type: "button",
          body: {
            text:
              `⚠️ ${tempPricing.couponError}` +
              (needMore > 0 ? `\n\nAdd *₹${needMore}* more to unlock this offer!` : "")
          },
          action: {
            buttons: [
              { type: "reply", reply: { id: "BTN_VIEW_MENU", title: "➕ Add More Dishes" } },
              { type: "reply", reply: { id: "BTN_CHECKOUT", title: "✅ Checkout & Pay" } }
            ]
          }
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    session.couponCode = couponObj.code;
    const isFreeDishType = couponObj.discountType === "FREE_ITEM" || !couponObj.discountValue || Number(couponObj.discountValue) <= 0;
    const needsCustomerDishChoice =
      isFreeDishType &&
      (["ANY_1_DISH", "ANY_1_STARTER", "ANY_1_BEVERAGE", "ANY_1_THALI"].includes(couponObj.freeDishId) ||
        /any\s*1/i.test(String(couponObj.freeItem || "")));

    if (needsCustomerDishChoice) {
      // Offer complimentary dishes from live menu for the customer to pick!
      let eligibleMenuDishes = db.menu.filter((m) => m.inStock);
      if (couponObj.freeDishId === "ANY_1_STARTER") {
        eligibleMenuDishes = eligibleMenuDishes.filter((m) => m.category.includes("Snack") || m.category.includes("Starter"));
      } else if (couponObj.freeDishId === "ANY_1_BEVERAGE") {
        eligibleMenuDishes = eligibleMenuDishes.filter((m) => m.category.includes("Beverage") || m.name.toLowerCase().includes("solkadhi"));
      } else if (couponObj.freeDishId === "ANY_1_THALI") {
        eligibleMenuDishes = eligibleMenuDishes.filter((m) => m.isThali);
      }

      if (eligibleMenuDishes.length === 0) eligibleMenuDishes = db.menu.filter((m) => m.inStock);

      const freeRows = eligibleMenuDishes.slice(0, 10).map((d) => ({
        id: `SELECT_FREE_DISH_${d.id}`,
        title: `🎁 ${d.name} (FREE)`.slice(0, 24),
        description: `Complimentary Menu Item (Worth ₹${d.price}) • ${d.category}`.slice(0, 72)
      }));

      const reply = {
        type: "interactive",
        interactive: {
          type: "list",
          header: { type: "text", text: `🎁 Coupon ${couponObj.code} Applied!` },
          body: {
            text: `🎉 *${couponObj.code}* gives you *1 Complimentary Free Dish from our Menu*!\n\nTap below to choose which dish you want for *FREE (₹0)* with your order:`
          },
          footer: { text: "Complimentary Dish Selection" },
          action: {
            button: "Choose Free Dish 🎁",
            sections: [{ title: "Complimentary Menu", rows: freeRows }]
          }
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    session.selectedFreeDish = couponObj.freeItem || null;

    // If address was already verified within 40 km, show updated payment summary
    if (session.locationInfo && session.locationInfo.eligible) {
      const updatedPricing = calculateCartPricing({
        items: session.cart,
        location: session.locationInfo,
        address: session.address,
        thaliSharing: session.thaliSharing,
        couponCode: session.couponCode,
        selectedFreeDish: session.selectedFreeDish,
        customerPhone: session.phone
      });
      const reply = buildOrderSummaryInteractiveMessage(session, updatedPricing);
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    const benefitMsg = isFreeDishType
      ? `🎁 *FREE Complimentary Dish:* ${couponObj.freeItem || "Any 1 Dish Free"}`
      : (couponObj.discountType === "PERCENT" ? `*${couponObj.discountValue}% Discount*` : `*Flat ₹${couponObj.discountValue} Discount*`);

    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: `✅ Coupon ${couponObj.code} Applied!` },
        body: {
          text: `🎉 Coupon *${couponObj.code}* applied to your cart!\nBenefit: ${benefitMsg}\n\nNow tap *📍 Pin Map & Pay* below to verify your delivery location (within 40 km):`
        },
        action: {
          buttons: [
            { type: "reply", reply: { id: "BTN_CHECKOUT", title: "✅ Checkout & Pay" } },
            { type: "reply", reply: { id: "BTN_VIEW_MENU", title: "➕ Add More Items" } }
          ]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  if (rawInput.startsWith("SELECT_FREE_DISH_")) {
    const dishId = rawInput.replace("SELECT_FREE_DISH_", "").trim();
    const dish = db.menu.find((m) => m.id === dishId) || db.menu[0];
    session.selectedFreeDish = dish ? dish.name : "Complimentary Dish";

    if (session.locationInfo && session.locationInfo.eligible) {
      const updatedPricing = calculateCartPricing({
        items: session.cart,
        location: session.locationInfo,
        address: session.address,
        thaliSharing: session.thaliSharing,
        couponCode: session.couponCode,
        selectedFreeDish: session.selectedFreeDish,
        customerPhone: session.phone
      });
      const reply = buildOrderSummaryInteractiveMessage(session, updatedPricing);
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: `🎁 Free Dish Selected!` },
        body: {
          text: `✅ *${session.selectedFreeDish}* has been added as your *FREE Complimentary Dish (₹0)* under coupon *${session.couponCode}*!\n\nTap *📍 Pin Map & Pay* below to set your map location (eligible within 40 km):`
        },
        action: {
          buttons: [
            { type: "reply", reply: { id: "BTN_CHECKOUT", title: "✅ Checkout & Pay" } },
            { type: "reply", reply: { id: "BTN_VIEW_CART", title: "🛒 View Cart" } }
          ]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 10. VIEW CART =================
  if (rawInput === "BTN_VIEW_CART" || lower === "cart" || lower === "view cart") {
    if (session.cart.length === 0) {
      const reply = {
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: "🛒 Your cart is empty right now. Tap below to browse delicious Gavran food:" },
          action: {
            buttons: [{ type: "reply", reply: { id: "BTN_VIEW_MENU", title: "View Menu 🍽️" } }]
          }
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    const pricing = calculateCartPricing({
      items: session.cart,
      location: session.locationInfo || session.address,
      address: session.address,
      thaliSharing: session.thaliSharing,
      couponCode: session.couponCode,
      selectedFreeDish: session.selectedFreeDish
    });

    const cartSummary = pricing.items.map((i) => `• ${i.name} ×${i.qty} = ₹${i.lineTotal}`).join("\n");
    const solkadhiLine = pricing.freeSolkadhiEligible ? "• 🎁 Konkani Solkadhi ×1 = FREE\n" : "";
    const couponFreeLine = pricing.couponFreeItem ? `• 🎁 ${pricing.couponFreeItem} (Coupon ${pricing.couponApplied}) = FREE (₹0)\n` : "";
    const couponDiscLine = pricing.couponDiscount > 0 ? `\n*Coupon (${pricing.couponApplied}):* -₹${pricing.couponDiscount}` : "";
    const locText = session.address ? `\n📍 *Address:* ${session.address} (${pricing.area.name})` : "";
    const packingLine = pricing.packingCharge > 0 ? `\n*Packing:* ₹${pricing.packingCharge}` : "";
    const gstLine = (pricing.gstEnabled && pricing.gstAmount > 0)
      ? `\n*GST (${pricing.gstRate}% ${pricing.gstType === "INCLUSIVE" ? "incl." : ""}):* ₹${pricing.gstAmount}`
      : "";

    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: "🛒 Gaav Curry Cart" },
        body: {
          text: `*Items in Cart:*\n${cartSummary}\n${solkadhiLine}${couponFreeLine}\n*Subtotal:* ₹${pricing.subtotal}${couponDiscLine}${packingLine}${gstLine}${locText}\n\nReady to place your order? Tap *✅ Checkout & Pay* below:`
        },
        action: {
          buttons: [
            { type: "reply", reply: { id: "BTN_CHECKOUT", title: "✅ Checkout & Pay" } },
            { type: "reply", reply: { id: "BTN_EDIT_CART", title: "✏️ Edit Cart / Qty" } },
            { type: "reply", reply: { id: "BTN_APPLY_COUPON", title: "🏷️ Apply Coupon" } }
          ]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 11. STEP: CHECK SAVED CUSTOMER ADDRESS OR REQUEST NEW LOCATION =================
  if (rawInput === "BTN_CHECKOUT" || rawInput === "BTN_PROCEED_CHECKOUT" || lower === "checkout" || lower === "order") {
    if (session.cart.length === 0) {
      const reply = {
        type: "text",
        text: { body: "🛒 Your cart is empty. Please send *Menu* first to pick your favorite dishes!" }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    const cartSubtotal = session.cart.reduce((s, c) => {
      const m = db.menu.find((item) => item.id === c.id);
      return s + (Number(m?.price) || 0) * (Number(c.qty) || 1);
    }, 0);

    // Check if returning customer already has a saved verified <=40km address!
    const saved = getSavedCustomerAddress(session.phone, cartSubtotal);
    if (saved) {
      session.pendingSavedAddress = saved;
      if (saved.customerName && session.customerName === "WhatsApp Customer") {
        session.customerName = saved.customerName;
      }
      session.step = "AWAITING_ADDRESS_CONFIRM";
      const reply = buildSavedAddressConfirmMessage(session, saved);
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    // First-time customer -> ask for delivery address / map pin once
    session.step = "AWAITING_ADDRESS";
    const reply = buildNewAddressRequestMessage(session, false);
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 11B. SAVED ADDRESS CONFIRMATION ("YES" vs "CHANGE ADDRESS") =================
  const yesWords = ["yes", "y", "haan", "ha", "han", "ok", "okay", "same", "yehi", "isi pe", "confirm"];
  const changeAddrWords = ["no", "n", "nahi", "na", "change", "change address", "new address", "update address", "badlo", "dusra"];

  if (
    rawInput === "BTN_CONFIRM_SAVED_ADDR" ||
    (session.step === "AWAITING_ADDRESS_CONFIRM" && yesWords.includes(lower) && !location)
  ) {
    const cartSubtotal = session.cart.reduce((s, c) => {
      const m = db.menu.find((item) => item.id === c.id);
      return s + (Number(m?.price) || 0) * (Number(c.qty) || 1);
    }, 0);
    const saved = session.pendingSavedAddress || getSavedCustomerAddress(session.phone, cartSubtotal);

    if (!saved) {
      session.step = "AWAITING_ADDRESS";
      const reply = buildNewAddressRequestMessage(session, false);
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    session.address = saved.address;
    session.locationInfo = saved.loc;
    session.pendingSavedAddress = null;
    session.step = "AWAITING_PAYMENT";

    const pricing = calculateCartPricing({
      items: session.cart,
      location: saved.loc,
      address: session.address,
      thaliSharing: session.thaliSharing,
      couponCode: session.couponCode,
      selectedFreeDish: session.selectedFreeDish
    });
    const reply = buildOrderSummaryInteractiveMessage(session, pricing);
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  if (
    rawInput === "BTN_CHANGE_ADDR" ||
    lower === "change address" ||
    lower === "new address" ||
    lower === "update address" ||
    (session.step === "AWAITING_ADDRESS_CONFIRM" && changeAddrWords.includes(lower) && !location)
  ) {
    session.pendingSavedAddress = null;
    session.pendingVerifiedLoc = null;
    session.locationInfo = null;
    session.address = "";
    session.step = "AWAITING_ADDRESS";
    const reply = buildNewAddressRequestMessage(session, true);
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 11C. CAPTURE FLAT / BUILDING DETAILS AFTER BARE GPS MAP PIN =================
  if (
    session.step === "AWAITING_FLAT_DETAILS" &&
    session.pendingVerifiedLoc &&
    !location &&
    rawInput &&
    !rawInput.startsWith("BTN_") &&
    !rawInput.startsWith("SLOT_") &&
    !["menu", "cart", "clear", "hi", "hello"].includes(lower)
  ) {
    const loc = session.pendingVerifiedLoc;
    const cleanFlatText = rawInput.trim();
    const fullAddress = `${cleanFlatText} (${loc.locality} • ${loc.distanceKm} km)`;

    session.address = fullAddress;
    session.locationInfo = loc;
    session.pendingVerifiedLoc = null;

    saveCustomerVerifiedAddress({
      phone: session.phone,
      name: session.customerName,
      address: fullAddress,
      landmark: cleanFlatText,
      loc
    });

    if (session.cart.length > 0) {
      session.step = "AWAITING_PAYMENT";
      const pricing = calculateCartPricing({
        items: session.cart,
        location: loc,
        address: session.address,
        thaliSharing: session.thaliSharing,
        couponCode: session.couponCode,
        selectedFreeDish: session.selectedFreeDish
      });
      const reply = buildOrderSummaryInteractiveMessage(session, pricing);
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }
  }

  // ================= 9C. INTERACTIVE DELIVERY TIME-SLOT PICKER (LIVE vs SCHEDULED SLOTS) =================
  if (rawInput === "BTN_SELECT_SLOT" || lower === "slot" || lower === "slots" || lower === "time slot" || lower === "schedule") {
    const slotOptions = getAvailableTimeSlots();
    const rows = slotOptions.map((s) => ({
      id: s.id,
      title: s.shortTitle,
      description: s.description.slice(0, 72)
    }));

    const reply = {
      type: "interactive",
      interactive: {
        type: "list",
        header: { type: "text", text: "🕒 Choose Delivery Time Slot" },
        body: {
          text:
            `When would you like your fresh Gavran meal delivered?\n\n` +
            `• Choose *⚡ Deliver Now* for immediate cooking\n` +
            `• Or schedule a *30-minute Lunch / Dinner slot* (our kitchen starts fresh cooking 1 hour before your slot!):`
        },
        footer: { text: "Gaav Curry On-Time Dispatch" },
        action: {
          button: "Select Time Slot 🕒",
          sections: [{ title: "Available Delivery Slots", rows }]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  if (rawInput.startsWith("SLOT_")) {
    const slotOptions = getAvailableTimeSlots();
    const matched = slotOptions.find((s) => s.id === rawInput);
    session.deliverySlot = matched ? matched.label : "Deliver Now";

    if (session.cart.length > 0 && session.locationInfo && session.locationInfo.eligible) {
      session.step = "AWAITING_PAYMENT";
      const updatedPricing = calculateCartPricing({
        items: session.cart,
        location: session.locationInfo,
        address: session.address,
        thaliSharing: session.thaliSharing,
        couponCode: session.couponCode,
        selectedFreeDish: session.selectedFreeDish
      });
      const reply = buildOrderSummaryInteractiveMessage(session, updatedPricing);
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: "🕒 Delivery Slot Updated!" },
        body: {
          text:
            `✅ Your delivery time slot is set to:\n*${session.deliverySlot}*\n\n` +
            (session.cart.length > 0
              ? `Tap *✅ Checkout & Pay* below to confirm your delivery location:`
              : `Tap *🍽️ View Menu* below to add dishes for this slot:`)
        },
        action: {
          buttons:
            session.cart.length > 0
              ? [
                  { type: "reply", reply: { id: "BTN_CHECKOUT", title: "✅ Checkout & Pay" } },
                  { type: "reply", reply: { id: "BTN_VIEW_MENU", title: "➕ Add More Items" } }
                ]
              : [
                  { type: "reply", reply: { id: "BTN_VIEW_MENU", title: "🍽️ View Menu" } },
                  { type: "reply", reply: { id: "BTN_QUICK_THALIS", title: "🍱 Popular Thalis" } }
                ]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 12. ADDRESS / MAP LOCATION RECEIVED (STRICT 40 KM GEOFENCING) =================
  const isAddressUpdate =
    session.step === "AWAITING_ADDRESS" ||
    location ||
    ((session.step === "AWAITING_PAYMENT" || session.step === "AWAITING_ADDRESS_CONFIRM") &&
      ![
        "pay_upi",
        "btn_pay_online",
        "pay_cod",
        "cod",
        "cash",
        "cash on delivery",
        "btn_view_menu",
        "btn_clear_cart",
        "btn_apply_coupon",
        "btn_cooking_note",
        "btn_select_slot",
        "btn_confirm_saved_addr",
        "btn_change_addr",
        "cooking note",
        "add note",
        "instructions",
        "slot",
        "slots",
        "time slot",
        "schedule"
      ].includes(lower) &&
      !rawInput.startsWith("SLOT_") &&
      !findMenuItemFromText(rawInput));

  if (isAddressUpdate) {
    const locationInput = location || rawInput;
    const baseSubtotal = session.cart.reduce((s, c) => {
      const m = db.menu.find((item) => item.id === c.id);
      return s + (Number(m?.price) || 0) * (Number(c.qty) || 1);
    }, 0);

    let loc = await resolveMumbaiLocationAsync(locationInput, baseSubtotal, {
      requireVerifiedLocation: true,
      maxDeliveryRadiusKm: Number(db.config?.deliveryRadiusKm) || MAX_DELIVERY_RADIUS_KM,
      freeDeliveryEnabled: db.config?.freeDeliveryEnabled !== false,
      freeDeliveryThreshold: db.config?.freeDeliveryThreshold ?? 499,
      freeDeliveryMaxKm: db.config?.freeDeliveryMaxKm ?? 6
    });
    loc = await applyBotLiveDeliveryQuote(loc, typeof locationInput === "string" ? locationInput : locationInput.address, baseSubtotal);

    const mapUrl = getCustomerMapUrl(session.phone);

    // Case A: Text could not be verified to any map location -> Ask customer to drop pin on Map
    if (loc.requiresMapPin) {
      session.step = "AWAITING_ADDRESS";
      const reply = {
        type: "interactive",
        interactive: {
          type: "location_request_message",
          body: {
            text:
              `📍 *Map Location Pin Required (10 km Eligibility Check)*\n\n` +
              `We couldn't verify the exact distance for _"${rawInput}"_.\n` +
              `Orders are eligible *only if your map location is within 10 km* of our Chandivali Kitchen.\n\n` +
              `• *Tap "Send Location" below* to drop your pin on WhatsApp Map\n` +
              `• *Or pick your location on our 10 km Map:*\n👉 ${mapUrl}`
          },
          action: {
            name: "send_location"
          }
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    // Case B: Location exceeds 40 km radius -> NOT ELIGIBLE (Strictly block!)
    if (!loc.eligible) {
      session.step = "AWAITING_ADDRESS";
      const exceededBy = Math.max(0.1, Math.round((loc.distanceKm - (loc.maxRadiusKm || 40)) * 10) / 10);
      const reply = {
        type: "interactive",
        interactive: {
          type: "location_request_message",
          body: {
            text:
              `❌ *Not Eligible — Location Outside 40 km Delivery Radius*\n\n` +
              `📍 *Detected Map Location:* ${loc.locality}\n` +
              `📏 *Distance:* *${loc.distanceKm} km* from our Chandivali, Powai kitchen (Exceeds our 40 km limit by *${exceededBy} km*).\n\n` +
              `🚫 Delivery is only eligible within *40 km*.\n\n` +
              `If you are ordering for an address within 40 km, please drop your pin below or use our 40 km Map:\n👉 ${mapUrl}`
          },
          action: {
            name: "send_location"
          }
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    // Case C: Location is verified WITHIN 40 km! (<= 40 km -> Eligible!)
    // If customer shared a bare GPS pin without building/flat details, ask once for Flat/Bldg so we can save complete address!
    const hasStreetDetails =
      typeof locationInput === "string"
        ? locationInput.trim().length > 4 && !/^https?:\/\//i.test(locationInput.trim())
        : Boolean(String(locationInput.address || locationInput.name || "").trim());

    if (!hasStreetDetails) {
      session.pendingVerifiedLoc = loc;
      session.step = "AWAITING_FLAT_DETAILS";
      const reply = {
        type: "text",
        text: {
          body:
            `📍 *Map Location Verified!* (${loc.locality} • *${loc.distanceKm} km* from Kitchen) ✅\n\n` +
            `Please reply with your *Flat / House No., Building Name & Landmark*:\n` +
            `_(e.g. "Flat 402, Sai Krupa Bldg, near Metro")_\n\n` +
            `💾 We will save this address permanently so you never have to type it again!`
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    session.address = typeof locationInput === "string"
      ? `${locationInput} (${loc.locality} • ${loc.distanceKm} km)`
      : `${loc.address || locationInput.address || locationInput.name || loc.locality} (Map Pin • ${loc.distanceKm} km)`;
    session.locationInfo = loc;
    session.step = "AWAITING_PAYMENT";

    // Permanently save verified address in SQLite db.customers!
    saveCustomerVerifiedAddress({
      phone: session.phone,
      name: session.customerName,
      address: session.address,
      landmark: loc.locality,
      loc
    });

    const pricing = calculateCartPricing({
      items: session.cart,
      location: loc,
      address: session.address,
      thaliSharing: session.thaliSharing,
      couponCode: session.couponCode,
      selectedFreeDish: session.selectedFreeDish
    });

    const reply = buildOrderSummaryInteractiveMessage(session, pricing);
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  // ================= 13. PAYMENT SELECTION (100% PREPAID ONLINE UPI — NO COD) =================
  if (rawInput === "PAY_COD" || lower === "cod" || lower === "cash on delivery" || lower === "cash") {
    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: "💳 Online UPI Payment Only" },
        body: {
          text: "ℹ️ Sorry, *Cash on Delivery (COD)* is not available at Gaav Curry.\n\nAll orders are *100% Prepaid via Online UPI* (GPay / PhonePe / Paytm) for fast & guaranteed fresh kitchen dispatch.\n\nTap below to pay securely via UPI:"
        },
        action: {
          buttons: [
            { type: "reply", reply: { id: "PAY_UPI", title: "💳 Pay Online UPI" } },
            { type: "reply", reply: { id: "BTN_APPLY_COUPON", title: "🏷️ Apply Coupon" } }
          ]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, reply };
  }

  if (rawInput === "PAY_UPI" || rawInput === "BTN_PAY_ONLINE") {
    if (session.cart.length === 0) {
      const reply = {
        type: "text",
        text: { body: "Your cart is empty. Send *Menu* to place an order!" }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    // Ensure customer has a verified <= 40 km location before allowing order creation
    if (!session.locationInfo || !session.locationInfo.eligible) {
      session.step = "AWAITING_ADDRESS";
      const mapUrl = getCustomerMapUrl(session.phone);
      const reply = {
        type: "interactive",
        interactive: {
          type: "location_request_message",
          body: {
            text: `📍 Please verify your map delivery location (within 40 km) before payment.\nTap *Send Location* below or pick on our 40 km Map:\n👉 ${mapUrl}`
          },
          action: { name: "send_location" }
        }
      };
      await sendWhatsAppMessage(session.phone, reply);
      return { session, reply };
    }

    const method = "UPI";
    const order = await createOrderFromWhatsAppSession(session, method);

    let replyBody = "";
    const invoiceUrl = getInvoiceUrl(order.orderId);
    const prepDelayMins = Number(db.config?.borzoPrepDelayMins ?? 15);
    if (method === "UPI" && order.payment.status === "PENDING_UPI_QR") {
      const dispatchNote =
        order.orderType === "PRE_ORDER"
          ? `⏰ *Scheduled Slot:* ${order.deliverySlot} (Kitchen starts 1 hr prior)`
          : `🛵 *Fresh Dispatch:* Cooking starts on payment & Borzo auto-books in ${prepDelayMins} mins!`;

      const qrReply = {
        type: "interactive",
        interactive: {
          type: "button",
          header: { type: "text", text: `💳 Pay ₹${order.total} via UPI (#${order.orderId})` },
          body: {
            text:
              `Complete your *₹${order.total}* payment via GPay / PhonePe / Paytm (0% Extra Fee):\n\n` +
              `👉 *Open UPI App / Scan QR:*\n${order.payment.shortUrl}\n\n` +
              `🏦 *UPI ID:* ${order.payment.upiId || "paytmqr6vnxny@ptys"}\n` +
              `📍 *Deliver To:* ${order.customer.address}\n` +
              `${dispatchNote}\n` +
              `🧾 *Invoice:* ${invoiceUrl}\n\n` +
              `After paying, tap *✅ I Have Paid* below:`
          },
          action: {
            buttons: [
              { type: "reply", reply: { id: `CUST_PAID_${order.orderId}`, title: "✅ I Have Paid" } },
              { type: "reply", reply: { id: "BTN_TALK_OWNER", title: "💬 Need Help" } }
            ]
          }
        }
      };
      await sendWhatsAppMessage(session.phone, qrReply);
      return { session, order, reply: qrReply };
    }

    if (method === "UPI" && order.payment.status === "PENDING_PAYMENT_LINK") {
      const dispatchNote =
        order.orderType === "PRE_ORDER"
          ? `⏰ *Scheduled Slot:* ${order.deliverySlot}\n👨‍🍳 Kitchen will start fresh cooking 1 hour before your slot & share live Borzo tracking!`
          : `🛵 *Fresh Dispatch:* Kitchen starts cooking immediately on payment & auto-books Borzo 2-Wheeler in ${prepDelayMins} mins!`;

      replyBody =
        `💳 *Complete Your Payment for Order ${order.orderId}*\n` +
        `Total Amount: *₹${order.total}*\n\n` +
        `Pay securely via GPay / PhonePe / Paytm / UPI:\n` +
        `👉 ${order.payment.shortUrl}\n\n` +
        `📍 *Delivery Address:* ${order.customer.address} (${order.customer.areaName})\n` +
        `${dispatchNote}\n` +
        `🧾 *Order Bill & Invoice:* ${invoiceUrl}`;
    } else {
      const borzoTimeStr = order.borzoScheduledAt ? formatTimeIST(order.borzoScheduledAt) : "in 15 mins";
      const prepLine =
        order.orderType === "PRE_ORDER" && order.status === "Scheduled"
          ? `• Kitchen Prep Starts: *${formatTimeIST(order.prepStartAt)}* (1 hr before slot)\n• Borzo Rider Auto-Books: *${borzoTimeStr}*\n`
          : `• Kitchen Status: *Cooking Fresh Now 👨‍🍳*\n• Borzo Rider Auto-Books: *${borzoTimeStr}* (${prepDelayMins}m prep)\n`;

      replyBody =
        `✅ *${order.orderType === "PRE_ORDER" ? "Scheduled Pre-Order" : "Order"} Confirmed! (#${order.orderId})*\n` +
        `────────────────────────\n` +
        `• Total Paid: *₹${order.total}* (${order.payment.provider})\n` +
        `• Delivery Slot: *${order.deliverySlot}*\n` +
        `• Delivery To: *${order.customer.address}*\n` +
        `${prepLine}` +
        (order.otp ? `• Borzo OTP: *${order.otp}*\n` : "") +
        `────────────────────────\n` +
        `🧾 *Tax Invoice & Live Bill:* ${invoiceUrl}\n\n` +
        `📲 Live Borzo GPS rider tracking link will be sent automatically on WhatsApp once dispatched! 🙏`;
    }

    const reply = {
      type: "text",
      text: { body: replyBody }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return { session, order, reply };
  }

  // ================= 14. DEFAULT FALLBACK -> VIEW MENU ONLY =================
  const reply = buildViewMenuReply(session, op);
  await sendWhatsAppMessage(session.phone, reply);
  return { session, reply };
}

function buildOrderSummaryInteractiveMessage(session, pricing) {
  const loc = pricing.resolvedLoc || session.locationInfo || { locality: "Mumbai", distanceKm: 2.5 };
  const activeSlot = ensureValidDeliverySlot(session);
  const isScheduledSlot = !isLiveSlotLabel(activeSlot);
  const cartSummary = pricing.items.map((i) => `• ${i.name} ×${i.qty} = ₹${i.lineTotal}`).join("\n");
  const solkadhiLine = pricing.freeSolkadhiEligible ? "• 🎁 Konkani Solkadhi ×1 = FREE\n" : "";
  const couponFreeLine = pricing.couponFreeItem
    ? `• 🎁 *${pricing.couponFreeItem}* (Coupon ${pricing.couponApplied}) = *FREE (₹0)*\n`
    : "";
  const couponDiscountLine = pricing.couponDiscount > 0
    ? `Coupon (${pricing.couponApplied}): -₹${pricing.couponDiscount}\n`
    : "";
  const deliveryNote = pricing.isFreeDelivery
    ? `• Borzo Delivery (${loc.distanceKm} km): *FREE (Offer)*`
    : `• Borzo Delivery (${loc.distanceKm} km • ${loc.locality}): *₹${pricing.deliveryCharge}*`;
  const packingLine = pricing.packingCharge > 0 ? `Packing: ₹${pricing.packingCharge}\n` : "";
  const gstLine = (pricing.gstEnabled && pricing.gstAmount > 0)
    ? `GST (${pricing.gstRate}% ${pricing.gstType === "INCLUSIVE" ? "incl." : ""}): ₹${pricing.gstAmount}\n`
    : "";
  const slotDetailLine = isScheduledSlot
    ? `🕒 *Scheduled Slot:* ${activeSlot}\n⏰ _Kitchen starts fresh cooking 1 hr before slot!_`
    : `⚡ *Delivery Time:* ${activeSlot} (via Borzo Express)`;
  const noteLine = session.kitchenNotes
    ? `🌶️ *Chef Note:* ${session.kitchenNotes}\n`
    : `_(Tip: Tap *🌶️ Spice/Note* or reply *Note: Less Spicy* for chef instructions)_\n`;

  const thirdBtn = session.couponCode
    ? { type: "reply", reply: { id: "BTN_COOKING_NOTE", title: "🌶️ Spice / Note" } }
    : { type: "reply", reply: { id: "BTN_APPLY_COUPON", title: "🏷️ Apply Coupon" } };

  const summaryText =
    `🧾 *Gaav Curry • Order Summary*\n` +
    `✅ *Map Location Eligible:* ${loc.distanceKm} km / 40 km (${loc.locality})\n` +
    `────────────────────────\n` +
    `${cartSummary}\n` +
    `${solkadhiLine}` +
    `${couponFreeLine}` +
    `────────────────────────\n` +
    `Subtotal: ₹${pricing.subtotal}\n` +
    `${couponDiscountLine}` +
    `${packingLine}` +
    `${gstLine}` +
    `${deliveryNote}\n` +
    `*Grand Total: ₹${pricing.total}*\n\n` +
    `📍 *Deliver to:* ${session.address}\n` +
    `_(Reply *Change Address* anytime to deliver elsewhere)_\n` +
    `${noteLine}` +
    `${slotDetailLine}\n\n` +
    `Tap *💳 Pay Online UPI* to confirm, or *🕒 Time Slot* to schedule ahead:`;

  return {
    type: "interactive",
    interactive: {
      type: "button",
      header: { type: "text", text: `Total: ₹${pricing.total} • Verified <=40km ✅` },
      body: { text: summaryText },
      action: {
        buttons: [
          { type: "reply", reply: { id: "PAY_UPI", title: "💳 Pay Online UPI" } },
          { type: "reply", reply: { id: "BTN_SELECT_SLOT", title: "🕒 Time Slot" } },
          thirdBtn
        ]
      }
    }
  };
}

/**
 * Called when the customer confirms their pin on the interactive /locate 40km Map Web Page
 */
async function confirmWhatsAppCustomerMapLocation({
  phone,
  lat,
  lng,
  flatAddress = "",
  couponCode = ""
}) {
  const session = getSession(phone);
  if (couponCode) {
    session.couponCode = String(couponCode).toUpperCase().trim();
  }

  const baseSubtotal = session.cart.reduce((s, c) => {
    const m = db.menu.find((item) => item.id === c.id);
    return s + (Number(m?.price) || 0) * (Number(c.qty) || 1);
  }, 0);

  let loc = resolveMumbaiLocation(
    { latitude: Number(lat), longitude: Number(lng), address: flatAddress },
    baseSubtotal,
    {
      maxDeliveryRadiusKm: Number(db.config?.deliveryRadiusKm) || MAX_DELIVERY_RADIUS_KM,
      freeDeliveryEnabled: db.config?.freeDeliveryEnabled !== false,
      freeDeliveryThreshold: db.config?.freeDeliveryThreshold ?? 499,
      freeDeliveryMaxKm: db.config?.freeDeliveryMaxKm ?? 6
    }
  );
  loc = await applyBotLiveDeliveryQuote(loc, flatAddress, baseSubtotal);

  if (!loc.eligible) {
    return {
      ok: false,
      eligible: false,
      distanceKm: loc.distanceKm,
      locality: loc.locality,
      error: `❌ Location (${loc.locality} • ${loc.distanceKm} km) is outside our 40 km delivery radius.`
    };
  }

  const fullAddress = flatAddress
    ? `${flatAddress} (${loc.locality} • Map Pin ${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)})`
    : `${loc.locality} (Map Pin ${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)})`;

  session.locationInfo = loc;
  session.address = fullAddress;

  // Save verified map + flat address permanently in SQLite db.customers!
  saveCustomerVerifiedAddress({
    phone: session.phone,
    name: session.customerName,
    address: fullAddress,
    landmark: flatAddress || loc.locality,
    loc
  });

  saveWhatsAppSession(session);

  // If the customer already has items in their WhatsApp cart, send the Order Summary & Payment message to WhatsApp
  if (session.cart.length > 0) {
    session.step = "AWAITING_PAYMENT";
    const pricing = calculateCartPricing({
      items: session.cart,
      location: loc,
      address: session.address,
      thaliSharing: session.thaliSharing,
      couponCode: session.couponCode,
      selectedFreeDish: session.selectedFreeDish
    });
    const reply = buildOrderSummaryInteractiveMessage(session, pricing);
    await sendWhatsAppMessage(session.phone, reply);
    return {
      ok: true,
      eligible: true,
      phone: session.phone,
      locality: loc.locality,
      distanceKm: loc.distanceKm,
      deliveryCharge: pricing.deliveryCharge,
      total: pricing.total,
      sentOrderSummary: true
    };
  } else {
    // Customer verified their map location first before adding dishes
    const reply = {
      type: "interactive",
      interactive: {
        type: "button",
        header: { type: "text", text: `📍 Location Verified (${loc.distanceKm} km) ✅` },
        body: {
          text:
            `✅ *Your Delivery Map Location is Eligible! (Within 40 km)*\n\n` +
            `📍 *Area:* ${loc.locality} (*${loc.distanceKm} km* from Chandivali Kitchen)\n` +
            `🏠 *Address:* ${fullAddress}\n` +
            `🛵 *Borzo Delivery Slab:* ₹${loc.deliveryCharge} (Free on orders ≥ ₹499 within 6 km)\n\n` +
            `Tap *View Menu* below to add your favorite Gavran dishes:`
        },
        action: {
          buttons: [
            { type: "reply", reply: { id: "BTN_VIEW_MENU", title: "🍽️ View Menu" } },
            { type: "reply", reply: { id: "BTN_QUICK_THALIS", title: "🍱 Popular Thalis" } }
          ]
        }
      }
    };
    await sendWhatsAppMessage(session.phone, reply);
    return {
      ok: true,
      eligible: true,
      phone: session.phone,
      locality: loc.locality,
      distanceKm: loc.distanceKm,
      deliveryCharge: loc.deliveryCharge,
      sentOrderSummary: false
    };
  }
}

module.exports = {
  sessions,
  getSession,
  getCustomerMapUrl,
  getQuickWebMenuUrl,
  getDirectUpiPayUrl,
  getOrderTrackUrl,
  notifyCustomerMarkedUpiPaid,
  approveOrderUpiPayment,
  rejectOrderUpiPayment,
  createOrderFromWhatsAppSession,
  confirmWhatsAppCustomerMapLocation,
  handleIncomingWhatsAppMessage
};
