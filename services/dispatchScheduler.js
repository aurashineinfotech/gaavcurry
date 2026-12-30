/**
 * Smart Kitchen Prep, Borzo Auto-Dispatch & Restaurant Automation Scheduler (IST Asia/Kolkata)
 * - Live Orders ("Deliver Now"): Starts cooking immediately on UPI payment, auto-books Borzo after 15 mins (configurable).
 * - Scheduled Slot Orders (e.g. "7:30 PM – 8:00 PM"): Holds in "Scheduled" until 60 mins before slot start (6:30 PM),
 *   fires Kitchen Prep Wakeup Alert at T-60m, and auto-books Borzo at T-45m (>6 km) or T-30m (<=6 km).
 * - Background Automations:
 *   • 15-min Abandoned Cart WhatsApp Recovery
 *   • 10-min Unpaid Order Reminder & 45-min Unpaid Order Auto-Expiry
 *   • Smart Kitchen Rush Auto-Pause (8+ active cooking orders)
 *   • Daily 9:30 AM IST Morning Fish Rate Prompt to Owner
 *   • Cached Borzo Wallet Balance Monitor & Low-Balance (< ₹300) Owner WhatsApp Alert
 */

const {
  db,
  saveDb,
  getOperatingStatus,
  addOwnerNotification,
  saveWhatsAppSession,
  createSqliteBackupSnapshot,
  getKvMeta,
  setKvMeta
} = require("../data/store");
const {
  sendWhatsAppMessage,
  uploadWhatsAppMedia,
  bookDelivery,
  testBorzoConnection,
  getBorzoOrderInfo,
  shiprocketService
} = require("./integrations");

const SHIPROCKET_LOW_ALERT_PHONES = ["919987659517", "919833628782"];
let _lastShiprocketAlertMs = 0;

async function sendUtilityTemplateWithFallback(phone, templateName, bodyParams, fallbackText) {
  try {
    const tplRes = await sendWhatsAppMessage(phone, {
      type: "template",
      template: {
        name: templateName,
        language: { code: "en" },
        components: [
          {
            type: "body",
            parameters: bodyParams.map((v) => ({ type: "text", text: String(v ?? "") }))
          }
        ]
      }
    });
    if (tplRes && tplRes.ok) return tplRes;
  } catch (_) {}
  if (fallbackText) {
    return sendWhatsAppMessage(phone, { type: "text", text: { body: fallbackText } }).catch(() => null);
  }
  return null;
}

async function sendClosingExcelToOwners(kind, periodKey, nowMs) {
  if (typeof global.__buildClosingReportArtifact !== "function" || typeof global.__getClosingReportDownloadUrl !== "function") {
    return false;
  }
  const art = await global.__buildClosingReportArtifact(kind, periodKey);
  const downloadUrl = global.__getClosingReportDownloadUrl(kind, periodKey);
  const s = art.summary || { period: periodKey, totalOrders: 0, paidSales: 0, cancelledCount: 0 };
  const tplName = kind === "monthly" ? "gaavcurry_monthly_closing_report" : "gaavcurry_daily_closing_report";
  const labelTitle = kind === "monthly" ? `Monthly Closing Report (${periodKey})` : `Daily Closing Report (${periodKey})`;

  let mediaId = null;
  try {
    mediaId = await uploadWhatsAppMedia(art.buf, art.fileName);
  } catch (_) {}

  const fallbackText =
    `📊 *Gaav Curry ${labelTitle}*\n` +
    `• Paid Orders: *${s.totalOrders}*\n` +
    `• Paid Sales: *₹${Number(s.paidSales || 0).toLocaleString("en-IN")}*\n` +
    `• Cancelled: *${s.cancelledCount}*\n` +
    `📥 Excel Report: ${downloadUrl}`;

  for (const ph of SHIPROCKET_LOW_ALERT_PHONES) {
    await sendUtilityTemplateWithFallback(
      ph,
      tplName,
      [String(periodKey), String(s.totalOrders), String(s.paidSales), String(s.cancelledCount), downloadUrl],
      fallbackText
    );
    if (mediaId) {
      try {
        await sendWhatsAppMessage(ph, {
          type: "document",
          document: {
            id: mediaId,
            filename: art.fileName,
            caption: `📊 Gaav Curry ${labelTitle} • Orders: ${s.totalOrders} • Sales: ₹${s.paidSales}`
          }
        });
      } catch (_) {}
    }
  }

  addOwnerNotification({
    type: "DAILY_CLOSING_REPORT",
    title: `📊 ${labelTitle} Sent to WhatsApp`,
    message: `Paid Orders: ${s.totalOrders} • Sales: ₹${s.paidSales} • Cancelled: ${s.cancelledCount} • Sent Excel to Poonam Parab & Owner`
  });
  return true;
}

async function checkShiprocketLowBalanceAlert(force = false) {
  try {
    if (!shiprocketService?.getShiprocketCreds?.().configured) return;
    const w = await shiprocketService.getShiprocketWalletStatus(force);
    if (!w || !w.ok || w.balance === null || w.balance === undefined) return;
    const bal = Number(w.balance);
    if (!Number.isFinite(bal)) return;

    if (bal > 100) {
      // Reset cooldown once wallet is recharged above ₹100
      if (getKvMeta("shiprocketLowAlertActive")) {
        setKvMeta("shiprocketLowAlertActive", "");
      }
      return;
    }

    const nowMs = Date.now();
    const lastSentIso = getKvMeta("lastShiprocketLowAlertAt");
    const lastSentMs = lastSentIso ? new Date(lastSentIso).getTime() : 0;
    // Alert once when dropping <= ₹100, and remind at most every 4 hours if still <= ₹100
    if (nowMs - _lastShiprocketAlertMs < 4 * 60 * 60 * 1000) return;
    if (lastSentMs && nowMs - lastSentMs < 4 * 60 * 60 * 1000) return;

    _lastShiprocketAlertMs = nowMs;
    setKvMeta("lastShiprocketLowAlertAt", new Date(nowMs).toISOString());
    setKvMeta("shiprocketLowAlertActive", "1");

    addOwnerNotification({
      type: "LOW_BORZO_WALLET",
      title: `⚠️ Low Shiprocket Wallet: ₹${bal}`,
      message: `Shiprocket wallet balance (₹${bal}) is ≤ ₹100. WhatsApp alert sent to Poonam Parab & Owner.`
    });

    const bodyText =
      `⚠️ *Shiprocket Wallet Low Balance Alert*\n\n` +
      `Namaskar Poonam Parab ji / Team,\n` +
      `Gaav Curry ke Shiprocket Quick wallet mein abhi sirf *₹${bal}* bache hain (₹100 ya usse kam).\n\n` +
      `Kripya jaldi recharge karein taaki delivery orders dispatch hone mein koi rukawat na aaye. 🙏\n` +
      `🔗 Recharge: https://app.shiprocket.in/seller/billing`;

    for (const ph of SHIPROCKET_LOW_ALERT_PHONES) {
      await sendUtilityTemplateWithFallback(
        ph,
        "gaavcurry_shiprocket_low_balance",
        [String(bal), "https://app.shiprocket.in/seller/billing"],
        bodyText
      );
    }
  } catch (_) {}
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // UTC+05:30 (India Standard Time, no DST)

const STANDARD_DAILY_SLOTS = [
  // Lunch 1-hour windows (11:30 AM – 3:30 PM)
  { startH: 11, startM: 30, label: "11:30 AM – 12:30 PM", short: "11:30–12:30 PM", shift: "Lunch" },
  { startH: 12, startM: 30, label: "12:30 PM – 1:30 PM", short: "12:30–1:30 PM", shift: "Lunch" },
  { startH: 13, startM: 30, label: "1:30 PM – 2:30 PM", short: "1:30–2:30 PM", shift: "Lunch" },
  { startH: 14, startM: 30, label: "2:30 PM – 3:30 PM", short: "2:30–3:30 PM", shift: "Lunch" },
  // Dinner 1-hour windows (7:30 PM – 11:30 PM)
  { startH: 19, startM: 30, label: "7:30 PM – 8:30 PM", short: "7:30–8:30 PM", shift: "Dinner" },
  { startH: 20, startM: 30, label: "8:30 PM – 9:30 PM", short: "8:30–9:30 PM", shift: "Dinner" },
  { startH: 21, startM: 30, label: "9:30 PM – 10:30 PM", short: "9:30–10:30 PM", shift: "Dinner" },
  { startH: 22, startM: 30, label: "10:30 PM – 11:30 PM", short: "10:30–11:30 PM", shift: "Dinner" }
];

let _schedulerInterval = null;
let _isTickRunning = false;
let _lastKeepAliveMs = 0;
let _lastWalletCheckMs = 0;
let _lastBorzoActivePollMs = 0;
let _cachedBorzoWallet = {
  ok: false,
  configured: false,
  balance: null,
  lowBalance: false,
  threshold: 300,
  clientName: "Gaav Curry",
  checkedAt: null
};
const _bookingInFlightOrderIds = new Set();

function getIstComponents(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const shifted = new Date(d.getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes()
  };
}

function getIstDateKey(date = new Date()) {
  const c = getIstComponents(date);
  return `${c.year}-${String(c.month + 1).padStart(2, "0")}-${String(c.day).padStart(2, "0")}`;
}

function buildDateFromIst(year, month, day, hour, minute = 0) {
  return new Date(Date.UTC(year, month, day, hour, minute, 0, 0) - IST_OFFSET_MS);
}

function formatTimeIST(dateInput) {
  if (!dateInput) return "";
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  });
}

function formatDateTimeIST(dateInput) {
  if (!dateInput) return "";
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  });
}

function isLiveSlotLabel(slotStr) {
  if (!slotStr) return true;
  const clean = String(slotStr).trim().toLowerCase();
  return clean.startsWith("now") || clean.startsWith("⚡") || clean.includes("deliver now");
}

/**
 * Cached Borzo Wallet Balance & Low-Balance (< ₹300) Owner Alert Monitor
 */
async function getBorzoWalletStatus(force = false) {
  const nowMs = Date.now();
  if (!force && _cachedBorzoWallet.checkedAt && nowMs - _lastWalletCheckMs < 5 * 60 * 1000) {
    return _cachedBorzoWallet;
  }

  _lastWalletCheckMs = nowMs;
  const threshold = Number(db.config?.automations?.lowWalletThreshold ?? 300);

  try {
    const conn = await testBorzoConnection();
    const rawBal =
      conn?.client?.balance_amount ??
      conn?.client?.balance ??
      conn?.client?.points ??
      null;
    const balance =
      rawBal !== null && rawBal !== undefined && rawBal !== "" && !isNaN(Number(rawBal))
        ? Math.round(Number(rawBal) * 100) / 100
        : null;
    const lowBalance = conn.ok && balance !== null && balance < threshold;

    _cachedBorzoWallet = {
      ok: !!conn.ok,
      configured: !!conn.configured,
      balance,
      lowBalance,
      threshold,
      clientName: conn?.client?.name || conn?.client?.legal_name || "Gaav Curry",
      checkedAt: new Date().toISOString(),
      error: conn.ok ? null : (conn.error || conn.message || null)
    };

    if (lowBalance && db.config?.automations?.lowWalletAlert !== false) {
      const todayKey = getIstDateKey();
      if (getKvMeta("lastLowBorzoWalletAlertDate") !== todayKey) {
        setKvMeta("lastLowBorzoWalletAlertDate", todayKey);
        addOwnerNotification({
          type: "LOW_BORZO_WALLET",
          title: `⚠️ Low Borzo Courier Wallet: ₹${balance}`,
          message: `Borzo wallet balance (₹${balance}) is below ₹${threshold}. Please top up Borzo Business wallet so auto-dispatch never fails!`
        });
      }
    }
  } catch (err) {
    _cachedBorzoWallet = {
      ..._cachedBorzoWallet,
      ok: false,
      checkedAt: new Date().toISOString(),
      error: err.message
    };
  }

  return _cachedBorzoWallet;
}

function getCachedBorzoWalletSnapshot() {
  return _cachedBorzoWallet;
}

/**
 * Generates upcoming 1-hour Lunch & Dinner slots in IST (default max 10 for WhatsApp list; pass higher maxSlots for web checkout)
 */
function getAvailableTimeSlots(now = new Date(), maxSlots = 10) {
  const op = getOperatingStatus(db.config);
  const istNow = getIstComponents(now);
  const minFutureMs = now.getTime() + 40 * 60 * 1000; // Slot must start >= 40 mins from now

  const options = [];

  if (op.isOpenForLive) {
    options.push({
      id: "SLOT_NOW",
      label: "Deliver Now",
      shortTitle: "⚡ Deliver Now",
      description: "Freshly cooked immediately • Express delivery",
      isPreOrder: false,
      slotStartIso: null
    });
  }

  if (!op.allowPreOrder) {
    return options;
  }

  // 1. Today's upcoming 1-hour slots
  for (const s of STANDARD_DAILY_SLOTS) {
    if (options.length >= maxSlots) break;
    const startDt = buildDateFromIst(istNow.year, istNow.month, istNow.day, s.startH, s.startM);
    if (startDt.getTime() >= minFutureMs) {
      options.push({
        id: `SLOT_TODAY_${s.startH}_${s.startM}`,
        label: `Today ${s.label}`,
        shortTitle: `🕒 ${s.short || s.label}`.slice(0, 24),
        description: `Today ${s.shift} Slot • Kitchen starts 1 hr prior`,
        isPreOrder: true,
        slotStartIso: startDt.toISOString()
      });
    }
  }

  // 2. Tomorrow's 1-hour slots (all tomorrow slots on web, or up to maxSlots on WhatsApp)
  if (options.length < maxSlots) {
    for (const s of STANDARD_DAILY_SLOTS) {
      if (options.length >= maxSlots) break;
      const startDt = buildDateFromIst(istNow.year, istNow.month, istNow.day + 1, s.startH, s.startM);
      options.push({
        id: `SLOT_TOM_${s.startH}_${s.startM}`,
        label: `Tomorrow ${s.label}`,
        shortTitle: `📅 Tom ${s.short || s.label}`.slice(0, 24),
        description: `Tomorrow ${s.shift} Pre-Order • Fresh on-time delivery`,
        isPreOrder: true,
        slotStartIso: startDt.toISOString()
      });
    }
  }

  return options.slice(0, maxSlots);
}

/**
 * Parses a slot string like "Today 7:30 PM – 8:00 PM", "7:30 PM – 8:00 PM", "7:30 - 8 PM", "Tomorrow 12:30 PM"
 * into an exact Date object anchored in IST (Asia/Kolkata). Returns null for "Now (35-50 mins)".
 */
function parseSlotStartTimeIST(deliverySlot, refDate = new Date()) {
  if (isLiveSlotLabel(deliverySlot)) return null;

  const raw = String(deliverySlot).trim();
  const lower = raw.toLowerCase();
  const isTomorrow = lower.includes("tomorrow") || lower.startsWith("tom ");

  let hour = null;
  let minute = 0;
  let meridiem = null;

  const rangeMatch = raw.match(/(\d{1,2})(?::(\d{2}))?\s*[-–to]+\s*(\d{1,2})(?::\d{2})?\s*(am|pm)/i);
  if (rangeMatch) {
    hour = parseInt(rangeMatch[1], 10);
    minute = rangeMatch[2] ? parseInt(rangeMatch[2], 10) : 0;
    meridiem = rangeMatch[4].toLowerCase();
  } else {
    const directMatch = raw.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
    if (directMatch) {
      hour = parseInt(directMatch[1], 10);
      minute = directMatch[2] ? parseInt(directMatch[2], 10) : 0;
      meridiem = directMatch[3].toLowerCase();
    } else {
      const bareMatch = raw.match(/(\d{1,2}):(\d{2})/);
      if (bareMatch) {
        hour = parseInt(bareMatch[1], 10);
        minute = parseInt(bareMatch[2], 10);
        if (hour >= 1 && hour <= 10 && (lower.includes("dinner") || lower.includes("evening") || hour >= 7)) {
          meridiem = "pm";
        }
      }
    }
  }

  if (hour === null || isNaN(hour)) return null;

  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;

  const istRef = getIstComponents(refDate);
  let targetDay = istRef.day + (isTomorrow ? 1 : 0);
  let slotDate = buildDateFromIst(istRef.year, istRef.month, targetDay, hour, minute);

  if (!isTomorrow && !lower.includes("today") && slotDate.getTime() < refDate.getTime() - 2 * 60 * 60 * 1000) {
    slotDate = buildDateFromIst(istRef.year, istRef.month, istRef.day + 1, hour, minute);
  }

  return slotDate;
}

/**
 * Computes and attaches preparation & Borzo dispatch schedule to a PAID order.
 */
function scheduleOrderAfterPayment(order, now = new Date()) {
  if (!order) return order;
  if (order.orderType === "DINE_IN" || order.orderType === "TAKEAWAY") {
    if (!["Delivered", "Completed"].includes(order.status)) {
      order.status = "Preparing";
    }
    order.borzoScheduledAt = null;
    order.prepStartAt = now.toISOString();
    order.prepAlertSent = true;
    return order;
  }

  const totalItemQty = (order.items || []).reduce((sum, i) => sum + (Number(i.qty) || 1), 0);
  const prepDelayMins = totalItemQty > 5 ? 20 : 10;
  order.prepDelayMins = prepDelayMins;
  const wakeupLeadMins = Math.max(15, Number(db.config?.preOrderWakeupLeadMins ?? 60));
  const autoDispatchEnabled =
    db.config?.autoAssignPorter !== false &&
    db.config?.automations?.autoBorzoDispatch !== false;

  const slotStart = parseSlotStartTimeIST(order.deliverySlot, now);

  if (!slotStart) {
    // ================= FLOW 1: LIVE ORDER ("Deliver Now") — 15-Min Auto-Borzo Delay =================
    order.orderType = "LIVE";
    order.status = "Preparing";
    order.slotStartIso = null;
    order.prepStartAt = now.toISOString();
    order.prepAlertSent = true;

    if (autoDispatchEnabled) {
      const borzoAt = new Date(now.getTime() + prepDelayMins * 60 * 1000);
      order.borzoScheduledAt = borzoAt.toISOString();
      order.partner = {
        provider: "Express Delivery (Auto-Scheduled)",
        bookingStatus: "SCHEDULED",
        scheduledAt: order.borzoScheduledAt,
        name: `Auto-books at ${formatTimeIST(borzoAt)} (${prepDelayMins}m)`,
        bike: "2-Wheeler • Cooking First",
        phone: "",
        trackingUrl: ""
      };
    } else {
      order.borzoScheduledAt = null;
      order.partner = {
        provider: "Manual Dispatch",
        bookingStatus: "MANUAL_MODE",
        name: "Manual Dispatch",
        bike: "2-Wheeler",
        phone: "",
        trackingUrl: ""
      };
    }
    return order;
  }

  // ================= FLOW 2: SCHEDULED TIME-SLOT ORDER (e.g. "7:30 PM – 8:00 PM") =================
  order.orderType = "PRE_ORDER";
  order.slotStartIso = slotStart.toISOString();

  const prepStart = new Date(slotStart.getTime() - wakeupLeadMins * 60 * 1000);
  order.prepStartAt = prepStart.toISOString();

  const distKm = Number(order.customer?.distanceKm) || 3;
  const borzoLeadBeforeSlotMins = distKm > 6 ? 45 : 30;
  let borzoAt = new Date(slotStart.getTime() - borzoLeadBeforeSlotMins * 60 * 1000);

  const minBorzoFromNow = new Date(now.getTime() + prepDelayMins * 60 * 1000);
  if (borzoAt.getTime() < minBorzoFromNow.getTime()) {
    borzoAt = minBorzoFromNow;
  }

  if (now.getTime() >= prepStart.getTime()) {
    order.status = "Preparing";
    order.prepAlertSent = true;
  } else {
    order.status = "Scheduled";
    order.prepAlertSent = false;
  }

  if (autoDispatchEnabled) {
    order.borzoScheduledAt = borzoAt.toISOString();
    order.partner = {
      provider: "Borzo Express (Slot Scheduled)",
      bookingStatus: "SCHEDULED",
      scheduledAt: order.borzoScheduledAt,
      name: `Auto-books at ${formatTimeIST(borzoAt)}`,
      bike: `Slot: ${order.deliverySlot}`,
      phone: "",
      trackingUrl: ""
    };
  } else {
    order.borzoScheduledAt = null;
    order.partner = {
      provider: "Borzo (Manual Mode)",
      bookingStatus: "MANUAL_MODE",
      name: "Manual Borzo Dispatch",
      bike: `Slot: ${order.deliverySlot}`,
      phone: "",
      trackingUrl: ""
    };
  }

  return order;
}

/**
 * Executes actual Borzo courier booking for an order (called by Scheduler Tick or Owner "Book Now" button)
 */
function validateOrderForRiderBooking(order) {
  if (!order || !order.orderId) return "Order not found.";
  if (["Cancelled", "Rejected", "Delivered", "Completed"].includes(order.status)) {
    return `Cannot book rider: Order #${order.orderId} is already ${order.status}.`;
  }
  if (["Payment Pending", "Payment Verification Pending"].includes(order.status) || (order.payment?.status !== "PAID" && order.payment?.method !== "COD")) {
    return `Cannot book rider before payment is verified for #${order.orderId}.`;
  }
  if (order.partner?.borzoOrderId || order.partner?.bookingStatus === "AUTO_ASSIGNED") {
    return `Rider is already booked for #${order.orderId}.`;
  }
  if (order.orderType === "DINE_IN" || order.orderType === "TAKEAWAY") {
    return `Rider booking is only allowed for Delivery orders (this is ${order.orderType}).`;
  }
  const addr = String(order.customer?.address || "").trim();
  if (!addr || addr.length < 10 || /^(dine-?in|takeaway|na|n\/a|none|test|mumbai|india)$/i.test(addr)) {
    return "Valid delivery address (min 10 chars) is required before booking a rider.";
  }
  const dist = Number(order.customer?.distanceKm || 0);
  const maxKm = Math.min(10, Number(db?.config?.deliveryRadiusKm) || 10);
  if (dist > maxKm) {
    return `Not delivering outside ${maxKm} km (${dist} km from Chandivali Kitchen). Cannot book rider.`;
  }
  return null;
}

async function executeBorzoBookingForOrder(order, triggerSource = "AUTO_SCHEDULER") {
  if (!order || !order.orderId) return null;
  if (validateOrderForRiderBooking(order)) return null;
  if (_bookingInFlightOrderIds.has(order.orderId)) return null;

  _bookingInFlightOrderIds.add(order.orderId);
  try {
    const partner = await bookDelivery({
      orderId: order.orderId,
      customer: order.customer,
      items: order.items,
      otp: order.otp,
      totalAmount: order.total
    });

    order.partner = partner;
    const bookingFailed =
      !partner ||
      partner.ok === false ||
      ["PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED", "PENDING_DISPATCH"].includes(partner.bookingStatus);

    if (bookingFailed) {
      // Never send fake "Rider Assigned" messages to Customer when Borzo API failed (e.g. insufficient_balance)!
      order.borzoScheduledAt = null;
      saveDb(db);
      return partner;
    }

    order.borzoBookedAt = new Date().toISOString();
    order.otp = partner?.borzoOtp ? String(partner.borzoOtp).trim() : "";
    if (order.status === "Scheduled" || order.status === "Order Received") {
      order.status = "Preparing";
    }
    saveDb(db);

    const trackingUrl = partner?.trackingUrl || "";
    const hasAssignedRider = Boolean(partner?.bookingStatus === "AUTO_ASSIGNED" && partner?.name && !partner.name.includes("Finding Rider"));
    const otpSuffix = order.otp ? ` • Borzo OTP: ${order.otp}` : "";
    const otpWaLine = order.otp ? `• Borzo Delivery OTP: *${order.otp}*\n` : "";

    addOwnerNotification({
      type: "BORZO_AUTO_DISPATCHED",
      orderId: order.orderId,
      title: `🛵 Borzo Booked (${triggerSource === "MANUAL_NOW" ? "Manual Now" : "Auto-Timer"}) • #${order.orderId}`,
      message: `${hasAssignedRider ? `Rider: ${partner.name} (${partner.phone || "Borzo"})` : "Borzo order created — assigning nearest rider"} • Deliver to ${order.customer.name} (${order.customer.areaName})${otpSuffix}`
    });

    if (db.config?.automations?.autoTrackingWhatsApp !== false) {
      const custMsgBody = hasAssignedRider
        ? `🛵 *Delivery Partner Assigned (#${order.orderId})*\n` +
          `────────────────────────\n` +
          `• Rider: *${partner.name}* (${partner.bike || "2-Wheeler"})\n` +
          `${partner.phone ? `• Rider Phone: ${partner.phone}\n` : ""}` +
          `• Delivery Slot: *${order.deliverySlot}*\n` +
          otpWaLine +
          `────────────────────────\n` +
          `${trackingUrl ? `📍 *Live GPS Tracking:* ${trackingUrl}\n\n` : ""}` +
          `Your fresh Gavran meal from Gaav Curry is ready for pickup! 🙏`
        : `📦 *Order Packed & Borzo Express Booked (#${order.orderId})*\n` +
          `────────────────────────\n` +
          `• Status: *Finding Nearest 2-Wheeler Rider*\n` +
          `• Delivery Slot: *${order.deliverySlot}*\n` +
          otpWaLine +
          `────────────────────────\n` +
          `${trackingUrl ? `📍 *Live Order Tracking:* ${trackingUrl}\n\n` : ""}` +
          `Rider name & mobile number will be sent here automatically as soon as assigned! 🙏`;

      await sendWhatsAppMessage(order.customer.phone, {
        type: "text",
        text: { body: custMsgBody }
      });
    }

    return partner;
  } finally {
    _bookingInFlightOrderIds.delete(order.orderId);
  }
}

/**
 * Periodic Scheduler Tick (runs every 30s + via /api/scheduler/tick)
 */
async function processScheduledOrdersTick(now = new Date()) {
  if (_isTickRunning) {
    return { skipped: true, reason: "TICK_IN_PROGRESS" };
  }

  _isTickRunning = true;
  const actions = {
    checkedAt: now.toISOString(),
    prepWakeupsSent: [],
    borzoBookingsTriggered: [],
    borzoStatusSynced: [],
    paymentRemindersSent: [],
    expiredUnpaidOrders: [],
    abandonedCartRemindersSent: [],
    rushAutoPausedUntil: null,
    morningFishPromptSent: false,
    nightlyClosingReportSent: false
  };

  try {
    const nowMs = now.getTime();
    const candidates = (db.orders || []).filter((o) => {
      if (!o || !o.orderId) return false;
      if (["Cancelled", "Rejected", "Delivered", "Payment Pending", "Payment Verification Pending"].includes(o.status)) return false;
      if (!o.payment || o.payment.status !== "PAID") return false;
      return true;
    });

    // Unconditional 3.5-min anti-sleep keepalive on live domain so Hostinger LiteSpeed/Passenger never cold-sleeps timers!
    const publicBase =
      global.LIVE_PUBLIC_BASE_URL ||
      process.env.PUBLIC_INVOICE_BASE_URL ||
      "";
    if (
      publicBase &&
      !publicBase.includes("localhost") &&
      !publicBase.includes("127.0.0.1") &&
      nowMs - _lastKeepAliveMs > 3.5 * 60 * 1000
    ) {
      _lastKeepAliveMs = nowMs;
      fetch(`${publicBase.replace(/\/$/, "")}/api/health`).catch(() => {});
    }

    // ================= 1 & 2. PAID ORDER WAKEUPS & BORZO AUTO-DISPATCH =================
    for (const order of candidates) {
      if (!order.prepAlertSent && order.prepStartAt) {
        const prepMs = new Date(order.prepStartAt).getTime();
        if (!isNaN(prepMs) && nowMs >= prepMs) {
          order.prepAlertSent = true;
          if (order.status === "Scheduled" || order.status === "Order Received") {
            order.status = "Preparing";
          }
          saveDb(db);
          actions.prepWakeupsSent.push(order.orderId);

          const itemSummary = (order.items || []).map((i) => `${i.name} x${i.qty}`).join(", ");
          const borzoTimeStr = order.borzoScheduledAt ? formatTimeIST(order.borzoScheduledAt) : "shortly";

          addOwnerNotification({
            type: "PREORDER_WAKEUP",
            orderId: order.orderId,
            title: `⏰ START COOKING: Slot Order #${order.orderId} (${order.deliverySlot})`,
            message: `1 Hour to slot! Items: ${itemSummary} • Customer: ${order.customer.name} (${order.customer.areaName}) • Borzo auto-books at ${borzoTimeStr}`
          });

          await sendWhatsAppMessage(order.customer.phone, {
            type: "text",
            text: {
              body:
                `👨‍🍳 *Kitchen Prep Started (#${order.orderId})*\n` +
                `Namaskar ${order.customer.name}! Gaav Curry Kitchen has started freshly cooking your meal for your *${order.deliverySlot}* delivery slot. 🍛\n\n` +
                `We will send your live Borzo rider GPS tracking link & OTP as soon as your food is packed!`
            }
          });
        }
      }

      if (
        order.partner &&
        order.partner.bookingStatus === "SCHEDULED" &&
        order.borzoScheduledAt &&
        !_bookingInFlightOrderIds.has(order.orderId)
      ) {
        const borzoMs = new Date(order.borzoScheduledAt).getTime();
        if (!isNaN(borzoMs) && nowMs >= borzoMs) {
          await executeBorzoBookingForOrder(order, "AUTO_SCHEDULER");
          actions.borzoBookingsTriggered.push(order.orderId);
        }
      }
    }

    // ================= 3. 20-MINUTE AUTO-CANCEL OF UNPAID DELIVERY / UPI ORDERS =================
    let cancelledAnyUnpaid = false;
    for (const order of (db.orders || [])) {
      if (!order) continue;
      if (order.status !== "Payment Pending" && order.status !== "Payment Verification Pending") continue;
      if (order.payment?.status === "PAID" || order.payment?.status === "PAY_AT_COUNTER" || order.payment?.status === "EXPIRED") continue;

      const isDeliveryOrder = order.orderType !== "DINE_IN" && order.orderType !== "TAKEAWAY";
      const payMethodUpper = String(order.payment?.method || "").toUpperCase();
      const payStatusUpper = String(order.payment?.status || "").toUpperCase();
      const isUpiChosen =
        ["UPI", "MANUAL_UPI", "CASHFREE"].includes(payMethodUpper) ||
        ["PENDING_UPI_QR", "AWAITING_OWNER_VERIFY", "PENDING_CASHFREE"].includes(payStatusUpper);

      if (!isDeliveryOrder && !isUpiChosen) continue;

      const refTs = order.payment?.submittedAt || order.payment?.customerClaimedPaidAt || order.payment?.rejectedAt || order.createdAt || 0;
      const refMs = new Date(refTs).getTime();
      if (isNaN(refMs) || refMs <= 0) continue;
      const ageMins = (nowMs - refMs) / 60000;

      if (ageMins >= 20) {
        order.status = "Cancelled";
        order.cancelledAt = new Date(nowMs).toISOString();
        order.cancelledReason = "Auto-cancelled: Payment not received within 20 minutes";
        order.payment = {
          ...(order.payment || {}),
          status: "EXPIRED"
        };
        if (order.partner && order.partner.bookingStatus !== "DINE_IN" && order.partner.bookingStatus !== "TAKEAWAY") {
          order.partner.bookingStatus = "CANCELLED";
        }
        try { restoreInventoryForOrder(order, "Payment Expired"); } catch (_) {}
        actions.expiredUnpaidOrders.push(order.orderId);
        cancelledAnyUnpaid = true;

        try {
          if (order.customer?.phone) {
            await sendWhatsAppMessage(order.customer.phone, {
              type: "text",
              text: {
                body:
                  `❌ *Order Cancelled (#${order.orderId})*\n` +
                  `Payment was not received within 20 minutes, so this order has been automatically cancelled.\n\n` +
                  `Whenever you're ready, you can place a fresh order anytime! 🙏`
              }
            });
          }
        } catch (_) {}
      }
    }
    if (cancelledAnyUnpaid) {
      saveDb(db);
    }

    // ================= 4. 1-HOUR ABANDONED CART REMINDER (DELIVERY MODE ONLY) =================
    try {
      const botMod = require("./whatsappBotEngine");
      const sessMap = botMod?.sessions || {};
      const delayMins = 60;

      for (const sess of Object.values(sessMap)) {
        if (!sess || !Array.isArray(sess.cart) || sess.cart.length === 0) continue;
        if (String(sess.orderMode || "").toUpperCase() !== "DELIVERY") continue;
        if (!sess.cartUpdatedAt || sess.abandonedReminderSent) continue;

        const updatedMs = new Date(sess.cartUpdatedAt).getTime();
        if (isNaN(updatedMs)) continue;
        const hasOrderAfterCart = (db.orders || []).some(
          (o) =>
            o &&
            normalizePhone(o.customer?.phone) === normalizePhone(sess.phone) &&
            new Date(o.createdAt || 0).getTime() >= updatedMs
        );
        if (hasOrderAfterCart) {
          sess.cart = [];
          sess.abandonedReminderSent = true;
          saveWhatsAppSession(sess);
          continue;
        }
        const idleMins = (nowMs - updatedMs) / 60000;

        if (idleMins >= delayMins && idleMins <= 12 * 60) {
          sess.abandonedReminderSent = true;
          saveWhatsAppSession(sess);
          actions.abandonedCartRemindersSent.push(sess.phone);

          const menuUrl = botMod.getQuickWebMenuUrl ? botMod.getQuickWebMenuUrl(sess.phone) : "https://gaavcurry.aurafam.in/order";
          const firstName =
            sess.customerName && sess.customerName !== "WhatsApp Customer"
              ? ` ${String(sess.customerName).split(" ")[0]}`
              : "";
          await sendWhatsAppMessage(sess.phone, {
            type: "interactive",
            interactive: {
              type: "cta_url",
              body: {
                text:
                  `Namaskar${firstName}! 🙏\n\n` +
                  `Looks like you were ordering from *Gaav Curry*! Your items are still waiting in your cart.\n\n` +
                  `Tap *View Menu* below to complete your delivery order:\n👉 ${menuUrl}`
              },
              action: {
                name: "cta_url",
                parameters: {
                  display_text: "🍽️ View Menu",
                  url: menuUrl
                }
              }
            }
          });
        }
      }
    } catch (_) {}

    // ================= 5. SMART KITCHEN RUSH AUTO-PAUSE (FRESH PAID ORDERS ONLY + COOLDOWN + NO WHATSAPP SPAM) =================
    const opNow = getOperatingStatus(db.config);
    const lastRushPauseMs = Number(getKvMeta("lastRushAutoPauseMs") || 0);
    const rushCooldownPassed = nowMs - lastRushPauseMs >= 60 * 60 * 1000; // Minimum 60-min cooldown between auto-pauses

    if (
      db.config?.automations?.autoKitchenRushPause !== false &&
      db.config?.shopOpen &&
      opNow.isOpenForLive &&
      !db.config?.pausedUntil &&
      rushCooldownPassed
    ) {
      const rushThreshold = Math.max(3, Number(db.config?.automations?.rushOrderThreshold ?? 8));
      const pauseMins = Math.max(15, Number(db.config?.automations?.rushPauseDurationMins ?? 30));

      // Count ONLY genuine recent PAID orders from the last 3 hours (never count old unclosed demo/historical orders!)
      const activeCookingCount = (db.orders || []).filter((o) => {
        if (!o || (o.status !== "Order Received" && o.status !== "Preparing")) return false;
        if (o.payment?.status !== "PAID") return false;
        const createdMs = new Date(o.createdAt || 0).getTime();
        if (isNaN(createdMs)) return false;
        return nowMs - createdMs <= 3 * 60 * 60 * 1000;
      }).length;

      if (activeCookingCount >= rushThreshold) {
        const untilIso = new Date(nowMs + pauseMins * 60 * 1000).toISOString();
        db.config.pausedUntil = untilIso;
        db.config.pauseReason = `Auto Kitchen Rush Guard (${activeCookingCount} live cooking orders)`;
        db.config.pausedChannels = { delivery: true, schedule: false, dineIn: false };
        setKvMeta("lastRushAutoPauseMs", String(nowMs));
        saveDb(db);
        actions.rushAutoPausedUntil = untilIso;

        addOwnerNotification({
          type: "RUSH_AUTO_PAUSE",
          title: `⏳ Smart Rush Guard Triggered (${activeCookingCount} Live Cooking Orders)`,
          message: `Live ordering auto-paused for ${pauseMins} mins (until ${formatTimeIST(untilIso)}). WhatsApp customers are offered upcoming Pre-Order slots.`
        });
      }
    }

    // ================= 6. DAILY 9:30 AM IST MORNING FISH PRICE REMINDER (DASHBOARD NOTIFICATION ONLY) =================
    const istNow = getIstComponents(now);
    const todayKey = getIstDateKey(now);
    if (
      db.config?.automations?.autoFishPriceMorningAlert !== false &&
      istNow.hour === 9 &&
      istNow.minute >= 30 &&
      getKvMeta("lastFishAlertDate") !== todayKey
    ) {
      setKvMeta("lastFishAlertDate", todayKey);
      actions.morningFishPromptSent = true;

      const fishLines = (db.menu || [])
        .filter((m) => m.isAPS || /surmai|pomfret|bangda|bombil/i.test(m.name))
        .map((m) => `${m.name}: ₹${m.price} (${m.inStock ? "In Stock" : "Out"})`)
        .join(" • ");

      addOwnerNotification({
        type: "MORNING_FISH_SYNC",
        title: `🐟 9:30 AM Daily Coastal Fish Rate Reminder`,
        message: `Current APS Rates: ${fishLines}. Open Menu tab to update today's Sassoon Dock / market catch prices.`
      });
    }

    // ================= 7. LIVE BORZO RIDER & DELIVERY STATUS POLLING FALLBACK (EVERY 2 MINS) =================
    if (nowMs - _lastBorzoActivePollMs >= 2 * 60 * 1000) {
      _lastBorzoActivePollMs = nowMs;
      const activeBorzoOrders = (db.orders || []).filter((o) => {
        if (!o || ["Delivered", "Cancelled", "Rejected"].includes(o.status)) return false;
        const bId = o.partner?.borzoOrderId;
        if (!bId || String(bId).startsWith("BORZO_SIM_")) return false;
        const ageHours = (nowMs - new Date(o.createdAt || 0).getTime()) / (3600 * 1000);
        return ageHours <= 12;
      });

      for (const ord of activeBorzoOrders) {
        try {
          const infoRes = await getBorzoOrderInfo(ord.partner.borzoOrderId);
          const bOrd = infoRes?.data?.orders?.[0] || infoRes?.data?.order || null;
          if (!infoRes?.ok || !bOrd) continue;

          let changed = false;
          const courier = bOrd.courier || null;
          const dropPt = bOrd.points?.[1] || {};
          const trackUrl = dropPt.tracking_url || bOrd.tracking_url || ord.partner.trackingUrl || "";
          const polledFee = Number(bOrd.payment_amount || bOrd.delivery_fee_amount || 0);
          if (polledFee > 0 && ord.partner.borzoActualFee !== polledFee) {
            ord.partner.borzoActualFee = polledFee;
            changed = true;
          }

          if (trackUrl && trackUrl !== ord.partner.trackingUrl) {
            ord.partner.trackingUrl = trackUrl;
            changed = true;
          }

          if (courier && courier.name) {
            if (ord.partner.name !== courier.name || ord.partner.phone !== (courier.phone || "")) {
              ord.partner.name = courier.name;
              ord.partner.phone = courier.phone || "";
              ord.partner.bookingStatus = "AUTO_ASSIGNED";
              changed = true;
            }
            if (!ord.partner.riderAssignedNotified) {
              ord.partner.riderAssignedNotified = true;
              changed = true;
              await sendWhatsAppMessage(ord.customer.phone, {
                type: "text",
                text: {
                  body:
                    `🛵 *Live Rider Details Updated (#${ord.orderId})*\n` +
                    `• Rider: *${courier.name}*\n` +
                    `${courier.phone ? `• Rider Phone: ${courier.phone}\n` : ""}` +
                    `${ord.otp ? `• Delivery OTP: *${ord.otp}*\n` : ""}` +
                    `${trackUrl ? `📍 *Live GPS Map:* ${trackUrl}` : ""}`
                }
              });
            }
          }

          const rawSt = String(bOrd.status || "").toLowerCase();
          if (["active", "in_transit", "courier_arrived_to_destination"].includes(rawSt) && ord.status === "Preparing") {
            ord.status = "Out for Delivery";
            changed = true;
          } else if (["finished", "delivered", "completed"].includes(rawSt) && ord.status !== "Delivered") {
            ord.status = "Delivered";
            changed = true;
            let botMod = null;
            try { botMod = require("./whatsappBotEngine"); } catch (_) {}
            if (botMod?.getSession) {
              const sess = botMod.getSession(ord.customer.phone);
              sess.lastOrderId = ord.orderId;
              sess.step = "AWAITING_FEEDBACK";
              saveWhatsAppSession(sess);
            }
            if (db.config?.automations?.autoPostDeliveryReview !== false) {
              await sendWhatsAppMessage(ord.customer.phone, {
                type: "interactive",
                interactive: {
                  type: "button",
                  header: { type: "text", text: `Order ${ord.orderId} Delivered! 🎉` },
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
            }
          }

          if (changed) {
            saveDb(db);
            actions.borzoStatusSynced.push(ord.orderId);
          }
        } catch (_) {}
      }
    }

    // ================= 7B. DAILY 12:00 PM IST CUSTOMER LOYALTY RE-ORDER ENGINE =================
    if (
      db.config?.automations?.autoLoyaltyNudge !== false &&
      istNow.hour >= 12 &&
      istNow.hour <= 20 &&
      getKvMeta("lastLoyaltyCheckDate") !== todayKey
    ) {
      setKvMeta("lastLoyaltyCheckDate", todayKey);
      const targetDays = Math.max(3, Number(db.config?.automations?.loyaltyNudgeDays ?? 7));
      const lastOrderByPhone = new Map();
      for (const o of db.orders || []) {
        if (!o || o.status !== "Delivered" || !o.customer?.phone) continue;
        const ph = String(o.customer.phone).replace(/\D/g, "");
        if (ph.length < 10) continue;
        const ts = new Date(o.createdAt || 0).getTime();
        if (isNaN(ts)) continue;
        const prev = lastOrderByPhone.get(ph);
        if (!prev || ts > prev.ts) {
          lastOrderByPhone.set(ph, { ts, name: o.customer.name || "Customer", phone: ph });
        }
      }

      const dueCustomers = [];
      for (const rec of lastOrderByPhone.values()) {
        const daysSince = Math.floor((nowMs - rec.ts) / (24 * 3600 * 1000));
        if (daysSince >= targetDays && daysSince <= targetDays + 2) {
          dueCustomers.push(rec);
        }
      }

      if (dueCustomers.length > 0) {
        const tplName = String(db.config?.automations?.loyaltyTemplateName || "").trim();
        let sentTplCount = 0;
        if (tplName) {
          for (const c of dueCustomers.slice(0, 25)) {
            const res = await sendWhatsAppMessage(c.phone, {
              type: "template",
              template: {
                name: tplName,
                language: { code: db.config?.automations?.loyaltyTemplateLang || "en" },
                components: [
                  {
                    type: "body",
                    parameters: [{ type: "text", text: c.name }]
                  }
                ]
              }
            });
            if (res.ok) sentTplCount++;
          }
        }

        addOwnerNotification({
          type: "LOYALTY_REMINDER",
          title: `🎂 ${dueCustomers.length} Customer(s) Due for ${targetDays}-Day Re-Order`,
          message:
            `Past patrons (${dueCustomers.slice(0, 5).map((c) => c.name).join(", ")}) ordered ${targetDays} days ago.` +
            (sentTplCount > 0
              ? ` Auto-sent '${tplName}' template to ${sentTplCount} customer(s)!`
              : ` Open Customers & CRM -> Broadcast Template to invite them back!`)
        });
      }
    }

    // ================= 8. NIGHTLY 11:30 PM IST DAILY CLOSING SUMMARY (DASHBOARD NOTIFICATION + ROLLING SQLITE BACKUP) =================
    if (istNow.hour === 23 && istNow.minute >= 30 && getKvMeta("lastNightlyReportDate") !== todayKey) {
      setKvMeta("lastNightlyReportDate", todayKey);
      actions.nightlyClosingReportSent = true;

      let backupNote = "";
      try {
        const bk = createSqliteBackupSnapshot(`gaavcurry-${todayKey}.sqlite`);
        backupNote = ` • Auto DB Backup saved (${bk.fileName}, ${bk.sizeKB} KB)`;
      } catch (_) {}

      const todaysOrders = (db.orders || []).filter((o) => getIstDateKey(new Date(o.createdAt || 0)) === todayKey);
      const paidValid = todaysOrders.filter(
        (o) =>
          !["Cancelled", "Rejected", "Payment Pending", "Payment Verification Pending"].includes(o.status) &&
          o.payment?.status === "PAID"
      );
      const cancelledToday = todaysOrders.filter((o) => o.status === "Cancelled" || o.status === "Rejected").length;
      const totalRevenue = paidValid.reduce((s, o) => s + (Number(o.total) || 0), 0);

      const dishCountMap = {};
      paidValid.forEach((o) => {
        (o.items || []).forEach((it) => {
          if (!it.name || it.isFreeAddon || it.isAddon) return;
          dishCountMap[it.name] = (dishCountMap[it.name] || 0) + (Number(it.qty) || 1);
        });
      });
      const topEntry = Object.entries(dishCountMap).sort((a, b) => b[1] - a[1])[0];
      const topDishStr = topEntry ? `${topEntry[0]} (${topEntry[1]}x)` : "—";
      const upcomingPreOrders = (db.orders || []).filter((o) => o.status === "Scheduled").length;

      addOwnerNotification({
        type: "DAILY_CLOSING_REPORT",
        title: `📊 Daily Closing Summary (${todayKey}) • ₹${totalRevenue.toLocaleString("en-IN")}`,
        message: `Paid Orders: ${paidValid.length} • Verified Sales: ₹${totalRevenue.toLocaleString("en-IN")} • Top Dish: ${topDishStr} • Cancelled: ${cancelledToday} • Scheduled Pre-Orders: ${upcomingPreOrders}${backupNote}`
      });
    }

    // ================= 8B. 1:00 AM IST DAILY & MONTH-END EXCEL REPORT ON WHATSAPP =================
    if (istNow.hour === 1 && istNow.minute <= 30) {
      const yesterdayIstKey = getIstDateKey(new Date(nowMs - 3 * 60 * 60 * 1000));
      if (getKvMeta("lastDailyExcelReportDate") !== yesterdayIstKey) {
        setKvMeta("lastDailyExcelReportDate", yesterdayIstKey);
        await sendClosingExcelToOwners("daily", yesterdayIstKey, nowMs).catch(() => {});
      }
      if (istNow.day === 1) {
        const prevMonthKey = yesterdayIstKey.slice(0, 7);
        if (getKvMeta("lastMonthlyExcelReportMonth") !== prevMonthKey) {
          setKvMeta("lastMonthlyExcelReportMonth", prevMonthKey);
          await sendClosingExcelToOwners("monthly", prevMonthKey, nowMs).catch(() => {});
        }
      }
    }

    // ================= 9. BACKGROUND WALLET BALANCE CHECK (EVERY 10 MINS) =================
    if (nowMs - _lastWalletCheckMs >= 10 * 60 * 1000) {
      getBorzoWalletStatus(false).catch(() => {});
      checkShiprocketLowBalanceAlert(false).catch(() => {});
    }
  } catch (err) {
    console.error("Error in processScheduledOrdersTick:", err);
  } finally {
    _isTickRunning = false;
  }

  return actions;
}

/**
 * Manual instant override from Owner Dashboard ("🚀 Book Borzo Now")
 */
async function triggerImmediateBorzoBooking(orderId) {
  const order = (db.orders || []).find((o) => o.orderId === orderId);
  if (!order) {
    return { ok: false, error: "Order not found." };
  }
  const guardErr = validateOrderForRiderBooking(order);
  if (guardErr) {
    return { ok: false, error: guardErr };
  }
  if (order.status === "Cancelled" || order.status === "Rejected") {
    return { ok: false, error: "Cannot book Borzo for a cancelled/rejected order." };
  }

  order.prepAlertSent = true;
  const partner = await executeBorzoBookingForOrder(order, "MANUAL_NOW");
  if (!partner || partner.ok === false || ["PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED"].includes(partner.bookingStatus)) {
    return {
      ok: false,
      needsWalletTopup: !!partner?.needsWalletTopup || partner?.bookingStatus === "PENDING_WALLET_TOPUP",
      error:
        partner?.needsWalletTopup || partner?.bookingStatus === "PENDING_WALLET_TOPUP"
          ? "Borzo Wallet Insufficient Balance! Please recharge your Borzo Business wallet and click Retry Borzo."
          : `Borzo Booking Failed: ${partner?.error || "Check Borzo API / Addresses"}`,
      order,
      partner
    };
  }
  return { ok: true, order, partner };
}

function startDispatchScheduler() {
  if (_schedulerInterval) return;
  setTimeout(() => {
    getBorzoWalletStatus(true).catch(() => {});
    processScheduledOrdersTick().catch((err) => console.error("Initial scheduler tick error:", err));
  }, 3000);

  _schedulerInterval = setInterval(() => {
    processScheduledOrdersTick().catch((err) => console.error("Scheduler interval tick error:", err));
  }, 30 * 1000);

  if (typeof _schedulerInterval.unref === "function") {
    _schedulerInterval.unref();
  }
}

module.exports = {
  formatTimeIST,
  formatDateTimeIST,
  isLiveSlotLabel,
  getAvailableTimeSlots,
  parseSlotStartTimeIST,
  scheduleOrderAfterPayment,
  executeBorzoBookingForOrder,
  processScheduledOrdersTick,
  triggerImmediateBorzoBooking,
  getBorzoWalletStatus,
  getCachedBorzoWalletSnapshot,
  startDispatchScheduler
};
