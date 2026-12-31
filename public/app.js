/**
 * Gaav Curry • Chav Maharashtrachi — Unified Restaurant Admin & Automation Console
 * Complete CRUD for Orders, Menu, Customers CRM, Delivery Zones, Coupons & Automation Engine
 */

// ================= GLOBAL STATE =================
const state = {
  authRole: "ADMIN",
  activeTab: "analytics",
  analyticsPeriod: "today",
  ordersFilter: "ALL",
  orderTypeFilter: "ALL",
  dineInFilter: "ALL",
  orderSearchQuery: "",
  customerSearchQuery: "",
  menu: [],
  categories: [],
  orders: [],
  customers: [],
  deliveryAreas: [],
  coupons: [],
  automations: {},
  config: {},
  operatingStatus: {},
  ownerNotifications: [],
  chatThreads: [],
  activeChatPhone: null,
  activeChatThread: null,
  borzoWallet: null,
  soundEnabled: localStorage.getItem("gc_kitchen_sound") !== "off"
};

// ================= IN-APP CONFIRM & ALERT MODALS (NO NATIVE BROWSER DIALOGS) =================
window.appConfirm = function (message, opts = {}) {
  return new Promise((resolve) => {
    const modal = document.getElementById("appDialogModal");
    const titleEl = document.getElementById("appDialogTitle");
    const msgEl = document.getElementById("appDialogMessage");
    const cancelBtn = document.getElementById("appDialogCancelBtn");
    const okBtn = document.getElementById("appDialogOkBtn");
    if (!modal || !msgEl || !okBtn) {
      resolve(true);
      return;
    }
    if (titleEl) titleEl.textContent = opts.title || "⚠️ Confirm Action";
    msgEl.textContent = String(message || "");
    if (cancelBtn) {
      cancelBtn.style.display = "inline-flex";
      cancelBtn.textContent = opts.cancelText || "Cancel";
    }
    okBtn.textContent = opts.okText || "Confirm";
    okBtn.style.background = opts.okColor || "#dc2626";
    okBtn.style.borderColor = opts.okColor || "#dc2626";
    const close = (val) => {
      modal.classList.add("hidden");
      window._appDialogOk = null;
      window._appDialogCancel = null;
      resolve(val);
    };
    window._appDialogOk = () => close(true);
    window._appDialogCancel = () => close(false);
    modal.classList.remove("hidden");
  });
};

window.appAlert = function (message, title = "ℹ️ Notice") {
  const modal = document.getElementById("appDialogModal");
  const titleEl = document.getElementById("appDialogTitle");
  const msgEl = document.getElementById("appDialogMessage");
  const cancelBtn = document.getElementById("appDialogCancelBtn");
  const okBtn = document.getElementById("appDialogOkBtn");
  if (!modal || !msgEl || !okBtn) return;
  const txt = String(message || "");
  if (titleEl) {
    titleEl.textContent = txt.startsWith("✅") ? "✅ Success" : txt.startsWith("⚠️") || txt.startsWith("❌") ? "⚠️ Attention" : title;
  }
  msgEl.textContent = txt;
  if (cancelBtn) cancelBtn.style.display = "none";
  okBtn.textContent = "OK";
  okBtn.style.background = "#065f46";
  okBtn.style.borderColor = "#065f46";
  const close = () => {
    modal.classList.add("hidden");
    window._appDialogOk = null;
    window._appDialogCancel = null;
  };
  window._appDialogOk = close;
  window._appDialogCancel = close;
  modal.classList.remove("hidden");
};

window.alert = function (message) {
  window.appAlert(message);
};

// ================= LOUD KITCHEN ORDER BELL & PAYMENT ALERT SIREN (WEB AUDIO + WAV FALLBACK) =================
let _audioCtx = null;
let _bellIntervalId = null;
let _bellWavAudio = null;
let _bellWavAudioPrimed = false;
let _initialOrdersSeeded = false;
const _initialLoadedOrderIds = new Set();
const _newArrivalRingOrderIds = new Set();
const _wakeupRingOrderIds = new Set();
const _prevOrderStatuses = new Map();
const _prevOrderPayClaims = new Map();
const _acknowledgedOrderIds = new Set();

const RINGTONE_STYLES = [
  { id: "song_marimba", title: "🎵 Marimba Song Ringtone (Default)", desc: "Crisp melodic marimba song", audioUrl: "/audio/marimba-ringtone.mp3" },
  { id: "song_upbeat", title: "🎶 Upbeat Happy Song", desc: "Cheerful melodic track", audioUrl: "/audio/song-ringtone.mp3" },
  { id: "custom", title: "🎧 Custom Uploaded Song / Audio", desc: "Play your own uploaded .mp3 / .wav file" }
];

function getSelectedRingtoneStyle() {
  const saved = localStorage.getItem("gc_ringtone_style");
  return RINGTONE_STYLES.some((r) => r.id === saved) ? saved : "song_marimba";
}

function getStyleAudioUrl(styleId) {
  const found = RINGTONE_STYLES.find((r) => r.id === styleId);
  if (found && found.audioUrl) return found.audioUrl;
  if (styleId === "custom") return localStorage.getItem("gc_custom_ringtone_data") || null;
  return null;
}

function getRingtoneNotes(style, urgent = false) {
  if (style === "flute") {
    // Raag Bhupali Bansuri melody (Sa Re Ga Pa Dha Sa' Dha Pa) + gentle Tanpura drone
    return {
      duration: 2.0,
      decay: 3.4,
      attack: 0.045,
      oscType: "sine",
      vibratoHz: 5.2,
      vibratoDepth: 4.5,
      harmonyRatio: 2.0,
      droneFreqs: [261.63, 392.0],
      hits: [
        { start: 0.0, len: 0.28, f: 523.25 },
        { start: 0.22, len: 0.28, f: 587.33 },
        { start: 0.44, len: 0.30, f: 659.25 },
        { start: 0.68, len: 0.32, f: 783.99 },
        { start: 0.94, len: 0.30, f: 880.0 },
        { start: 1.18, len: 0.42, f: 1046.5 },
        { start: 1.48, len: 0.26, f: 880.0 },
        { start: 1.68, len: 0.38, f: 783.99 }
      ]
    };
  }
  if (style === "temple") {
    // Resonant Singing Bowl chord + twinkling temple bells
    return {
      duration: 2.0,
      decay: 2.2,
      attack: 0.03,
      oscType: "sine",
      vibratoHz: 2.5,
      vibratoDepth: 1.5,
      harmonyRatio: 2.0,
      droneFreqs: [293.66, 440.0],
      hits: [
        { start: 0.0, len: 1.0, f: 587.33 },
        { start: 0.06, len: 0.95, f: 739.99 },
        { start: 0.12, len: 0.90, f: 880.0 },
        { start: 0.85, len: 0.55, f: 1174.66 },
        { start: 1.12, len: 0.75, f: 880.0 },
        { start: 1.38, len: 0.70, f: 1174.66 }
      ]
    };
  }
  if (style === "classic") {
    return {
      duration: 1.25,
      decay: 8.5,
      attack: 0.008,
      oscType: "triangle",
      harmonyRatio: 1.5,
      hits: urgent
        ? [
            { start: 0.0, len: 0.24, f: 1046.5 },
            { start: 0.16, len: 0.24, f: 1318.51 },
            { start: 0.32, len: 0.30, f: 1567.98 },
            { start: 0.68, len: 0.24, f: 1046.5 },
            { start: 0.84, len: 0.24, f: 1318.51 },
            { start: 1.0, len: 0.36, f: 1567.98 }
          ]
        : [
            { start: 0.0, len: 0.22, f: 1046.5 },
            { start: 0.16, len: 0.24, f: 1318.51 },
            { start: 0.32, len: 0.32, f: 1567.98 }
          ]
    };
  }
  // Default: "marimba" — bright, joyful musical arpeggio (C5 E5 G5 B5 C6 G5 E5 C6)
  return {
    duration: 1.85,
    decay: 4.8,
    attack: 0.01,
    oscType: "sine",
    harmonyRatio: 2.0,
    droneFreqs: [261.63],
    hits: [
      { start: 0.0, len: 0.32, f: 523.25 },
      { start: 0.16, len: 0.32, f: 659.25 },
      { start: 0.32, len: 0.32, f: 783.99 },
      { start: 0.48, len: 0.34, f: 987.77 },
      { start: 0.66, len: 0.46, f: 1046.5 },
      { start: 1.00, len: 0.28, f: 783.99 },
      { start: 1.18, len: 0.28, f: 659.25 },
      { start: 1.36, len: 0.52, f: 1046.5 }
    ]
  };
}

function buildOrderBellWavUrl(styleOverride = null) {
  try {
    const style = styleOverride || getSelectedRingtoneStyle();
    const directUrl = getStyleAudioUrl(style);
    if (directUrl) return directUrl;
    const prof = getRingtoneNotes(style === "custom" ? "marimba" : style, true);
    const sampleRate = 22050;
    const duration = prof.duration || 1.4;
    const numSamples = Math.floor(sampleRate * duration);
    const buf = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buf);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, numSamples * 2, true);

    for (let i = 0; i < numSamples; i++) {
      const t = i / sampleRate;
      let sample = 0;
      for (const h of prof.hits) {
        if (t >= h.start && t <= h.start + h.len) {
          const dt = t - h.start;
          const env = Math.min(1, dt / 0.012) * Math.exp(-dt * (prof.decay || 6.0));
          sample += env * (
            0.58 * Math.sin(2 * Math.PI * h.f * dt) +
            0.28 * Math.sin(2 * Math.PI * (h.f * 1.5) * dt) +
            0.14 * Math.sin(2 * Math.PI * (h.f * 2.0) * dt)
          );
        }
      }
      const clamped = Math.max(-1, Math.min(1, sample * 1.35));
      view.setInt16(44 + i * 2, clamped * 32767, true);
    }
    return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  } catch (_) {
    return null;
  }
}

function reloadBellWavAudio() {
  try {
    if (_bellWavAudio) {
      _bellWavAudio.pause();
      _bellWavAudio = null;
    }
    const url = buildOrderBellWavUrl();
    if (url) {
      _bellWavAudio = new Audio(url);
      _bellWavAudio.volume = 1.0;
      _bellWavAudioPrimed = false;
    }
  } catch (_) {}
}

function showAudioUnlockBanner(show) {
  let el = document.getElementById("audioUnlockBanner");
  if (!show) {
    if (el) el.remove();
    return;
  }
  if (el) return;
  el = document.createElement("button");
  el.id = "audioUnlockBanner";
  el.type = "button";
  el.textContent = "🔊 Tap here once to enable Loud Order Ringing!";
  el.style.cssText = "position:fixed; top:14px; left:50%; transform:translateX(-50%); z-index:9999; background:#dc2626; color:#fff; border:2px solid #fecaca; border-radius:999px; padding:9px 18px; font-size:0.84rem; font-weight:800; cursor:pointer; box-shadow:0 8px 24px rgba(220,38,38,0.45); animation:pulse 1.2s infinite;";
  el.onclick = () => {
    ensureAudioContext();
    showAudioUnlockBanner(false);
    if (getUnacknowledgedRingingOrders().length > 0) playKitchenOrderBell(true);
  };
  document.body.appendChild(el);
}

function ensureAudioContext(fromUserGesture = false) {
  try {
    const AudioContextCls = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCls) return null;
    if (!_audioCtx) _audioCtx = new AudioContextCls();
    if (_audioCtx.state === "suspended") {
      _audioCtx.resume().then(() => {
        showAudioUnlockBanner(false);
      }).catch(() => {});
    } else {
      showAudioUnlockBanner(false);
    }
    if (!_bellWavAudio) {
      const wavUrl = buildOrderBellWavUrl();
      if (wavUrl) {
        _bellWavAudio = new Audio(wavUrl);
        _bellWavAudio.volume = 1.0;
      }
    }
    if (fromUserGesture && _bellWavAudio && !_bellWavAudioPrimed) {
      _bellWavAudioPrimed = true;
      _bellWavAudio.muted = false;
      _bellWavAudio.volume = 0.001;
      const p = _bellWavAudio.play();
      if (p && p.then) {
        p.then(() => {
          if (!document.hidden || getUnacknowledgedRingingOrders().length === 0 || !state.soundEnabled) {
            _bellWavAudio.pause();
            _bellWavAudio.currentTime = 0;
          }
          _bellWavAudio.volume = 1.0;
        }).catch(() => {
          _bellWavAudio.volume = 1.0;
          _bellWavAudioPrimed = false;
        });
      }
    }
    return _audioCtx;
  } catch (_) {
    return null;
  }
}

["click", "touchstart", "pointerdown", "keydown"].forEach((evt) => {
  document.addEventListener(evt, () => ensureAudioContext(true), { passive: true });
});

document.addEventListener("visibilitychange", () => {
  if (typeof evaluateKitchenBellQueue === "function") evaluateKitchenBellQueue();
});

(function setupKeyboardAutoDismiss() {
  const isEditable = (el) => Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable));
  let touchStartY = 0;
  document.addEventListener("touchstart", (e) => {
    touchStartY = e.touches?.[0]?.clientY || 0;
    const active = document.activeElement;
    if (!isEditable(active)) return;
    if (e.target && !e.target.closest("input, textarea, select, option, label, [contenteditable='true']")) {
      active.blur();
    }
  }, { passive: true, capture: true });
  document.addEventListener("touchmove", (e) => {
    const active = document.activeElement;
    if (!isEditable(active)) return;
    const dy = Math.abs((e.touches?.[0]?.clientY || 0) - touchStartY);
    if (dy > 14 && !e.target?.closest("textarea, select")) {
      active.blur();
    }
  }, { passive: true, capture: true });
})();

function playKitchenOrderBell(urgent = false, styleOverride = null) {
  if (!state.soundEnabled && !styleOverride) return;
  const style = styleOverride || getSelectedRingtoneStyle();
  const ctx = ensureAudioContext(Boolean(styleOverride));
  if (ctx && ctx.state === "suspended") {
    showAudioUnlockBanner(true);
  }

  // Play MP3/Audio file styles (saved in /audio/ or custom uploaded) without restarting mid-song
  const directAudioUrl = getStyleAudioUrl(style);
  if (directAudioUrl) {
    try {
      if (styleOverride) {
        if (window._previewAudioEl) { window._previewAudioEl.pause(); }
        window._previewAudioEl = new Audio(directAudioUrl);
        window._previewAudioEl.volume = 1.0;
        window._previewAudioEl.play().catch(() => {});
        return;
      }
      if (!_bellWavAudio || !String(_bellWavAudio.src || "").includes(directAudioUrl.replace(/^\//, ""))) {
        reloadBellWavAudio();
      }
      if (_bellWavAudio) {
        _bellWavAudio.volume = 1.0;
        _bellWavAudio.loop = true;
        if (_bellWavAudio.paused) {
          const p = _bellWavAudio.play();
          if (p && p.catch) p.catch(() => {});
        }
        return;
      }
    } catch (_) {}
  }

  // When tab is in background or browser is minimized, HTML5 <audio> plays reliably even if Web Audio is throttled
  if (document.hidden && _bellWavAudio && !styleOverride) {
    try {
      _bellWavAudio.volume = 1.0;
      _bellWavAudio.currentTime = 0;
      const p = _bellWavAudio.play();
      if (p && p.catch) p.catch(() => {});
    } catch (_) {}
  }

  // Primary melodic / singing bell ring via Web Audio API
  let playedWebAudio = false;
  if (ctx && ctx.state === "running") {
    try {
      const now = ctx.currentTime;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-18, now);
      comp.knee.setValueAtTime(0, now);
      comp.ratio.setValueAtTime(12, now);
      comp.attack.setValueAtTime(0.002, now);
      comp.release.setValueAtTime(0.15, now);
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(urgent ? 1.35 : 1.0, now);
      comp.connect(masterGain);
      masterGain.connect(ctx.destination);

      const prof = getRingtoneNotes(style === "custom" ? "marimba" : style, urgent);
      if (Array.isArray(prof.droneFreqs)) {
        prof.droneFreqs.forEach((df) => {
          const dOsc = ctx.createOscillator();
          const dGain = ctx.createGain();
          dOsc.type = "sine";
          dOsc.frequency.setValueAtTime(df, now);
          dGain.gain.setValueAtTime(0.001, now);
          dGain.gain.linearRampToValueAtTime(0.14, now + 0.08);
          dGain.gain.exponentialRampToValueAtTime(0.001, now + prof.duration);
          dOsc.connect(dGain);
          dGain.connect(comp);
          dOsc.start(now);
          dOsc.stop(now + prof.duration + 0.02);
        });
      }
      prof.hits.forEach(({ f, start, len }) => {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();
        osc1.type = "sine";
        osc2.type = prof.oscType || "sine";
        osc1.frequency.setValueAtTime(f, now + start);
        osc2.frequency.setValueAtTime(f * (prof.harmonyRatio || 2.0), now + start);
        if (prof.vibratoHz && prof.vibratoDepth) {
          const lfo = ctx.createOscillator();
          const lfoGain = ctx.createGain();
          lfo.frequency.setValueAtTime(prof.vibratoHz, now + start);
          lfoGain.gain.setValueAtTime(prof.vibratoDepth, now + start);
          lfo.connect(lfoGain);
          lfoGain.connect(osc1.frequency);
          lfo.start(now + start);
          lfo.stop(now + start + len + 0.02);
        }
        gain.gain.setValueAtTime(0.001, now + start);
        gain.gain.exponentialRampToValueAtTime(urgent ? 0.85 : 0.65, now + start + (prof.attack || 0.014));
        gain.gain.exponentialRampToValueAtTime(0.001, now + start + len);
        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(comp);
        osc1.start(now + start);
        osc2.start(now + start);
        osc1.stop(now + start + len + 0.02);
        osc2.stop(now + start + len + 0.02);
      });
      playedWebAudio = true;
    } catch (_) {}
  }

  // Fallback / reinforce via HTML5 <audio> WAV
  if (!playedWebAudio && _bellWavAudio) {
    try {
      _bellWavAudio.currentTime = 0;
      const p = _bellWavAudio.play();
      if (p && p.catch) p.catch(() => showAudioUnlockBanner(true));
    } catch (_) {}
  }
}

// Distinct gentle 2-note "Ding-Dong" ONLY for general notifications (separate from Order Ring!)
function playNotificationChime() {
  if (!state.soundEnabled) return;
  const ctx = ensureAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const notes = [
      { f: 587.33, t: 0.0, d: 0.20 },
      { f: 880.0, t: 0.18, d: 0.28 }
    ];
    notes.forEach(({ f, t, d }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, now + t);
      gain.gain.setValueAtTime(0.001, now + t);
      gain.gain.exponentialRampToValueAtTime(0.36, now + t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + t + d);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + t);
      osc.stop(now + t + d + 0.02);
    });
  } catch (_) {}
}

function syncSoundButtonUI(isRinging = false) {
  const btn = document.getElementById("btnSoundToggle");
  const icon = document.getElementById("soundToggleIcon");
  const label = document.getElementById("soundToggleLabel");
  if (btn) {
    btn.classList.toggle("muted", !state.soundEnabled);
    btn.classList.toggle("ringing", state.soundEnabled && isRinging);
  }
  const ringingList = isRinging && state.soundEnabled ? getUnacknowledgedRingingOrders() : [];
  if (icon) icon.textContent = !state.soundEnabled ? "🔕" : (isRinging ? "🔔" : "🔊");
  if (label) {
    if (!state.soundEnabled) {
      label.textContent = "Muted";
    } else if (isRinging && ringingList.length > 0) {
      const firstId = ringingList[0].orderId;
      label.textContent = ringingList.length > 1
        ? `Stop Ring (#${firstId} +${ringingList.length - 1})`
        : `Stop Ring (#${firstId})`;
    } else {
      label.textContent = "Bell ON";
    }
  }
  if (isRinging && state.soundEnabled) {
    const cnt = ringingList.length || 1;
    document.title = `🔔 (${cnt}) NEW ORDER! • Gaav Curry`;
  } else if (document.title.startsWith("🔔")) {
    document.title = "Parampara Foods (Gaav Curry) • Restaurant Portal";
  }
}

window.toggleKitchenSound = function () {
  const activeRinging = state.soundEnabled ? getUnacknowledgedRingingOrders() : [];
  if (activeRinging.length > 0) {
    activeRinging.forEach((o) => { if (o?.orderId) _acknowledgedOrderIds.add(o.orderId); });
    evaluateKitchenBellQueue();
    showDashboardToast(
      "🔕 Ring Stopped",
      `Silenced alert for ${activeRinging.map((o) => "#" + o.orderId).join(", ")}. Bell stays ON for new orders.`,
      "🔕",
      3500
    );
    return;
  }
  state.soundEnabled = !state.soundEnabled;
  localStorage.setItem("gc_kitchen_sound", state.soundEnabled ? "on" : "off");
  ensureAudioContext();
  if (state.soundEnabled) {
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
    playKitchenOrderBell(false);
    showDashboardToast("🔊 Kitchen Bell Enabled", "Loud chime & browser alerts will fire on new orders & UPI confirmations!", "🔔", 3500);
  } else {
    showDashboardToast("🔕 Kitchen Bell Muted", "Sound alerts paused on this device.", "🔕", 3000);
  }
  evaluateKitchenBellQueue();
};

window.acknowledgeOrderBell = function (orderId) {
  if (orderId) _acknowledgedOrderIds.add(orderId);
  evaluateKitchenBellQueue();
};

window.openRingtonePickerModal = function () {
  const modal = document.getElementById("ringtonePickerModal");
  if (!modal) return;
  renderRingtoneOptions();
  modal.classList.remove("hidden");
};

window.closeRingtonePickerModal = function () {
  if (window._previewAudioEl) {
    try { window._previewAudioEl.pause(); window._previewAudioEl.currentTime = 0; } catch (_) {}
  }
  const modal = document.getElementById("ringtonePickerModal");
  if (modal) modal.classList.add("hidden");
};

function renderRingtoneOptions() {
  const listEl = document.getElementById("ringtoneOptionsList");
  const statusEl = document.getElementById("customRingtoneFileStatus");
  if (!listEl) return;
  const cur = getSelectedRingtoneStyle();
  const customName = localStorage.getItem("gc_custom_ringtone_name") || "";
  if (statusEl) {
    statusEl.textContent = customName ? `✅ Saved Custom Audio: ${customName}` : "";
  }
  listEl.innerHTML = RINGTONE_STYLES.map((r) => {
    const isSel = cur === r.id;
    const isDisabled = r.id === "custom" && !localStorage.getItem("gc_custom_ringtone_data");
    return `
      <div onclick="${isDisabled ? "" : `selectRingtoneStyle('${r.id}')`}" style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:10px 12px; border-radius:12px; border:1.5px solid ${isSel ? "#065f46" : "#e2e8f0"}; background:${isSel ? "#ecfdf5" : "#fff"}; cursor:${isDisabled ? "not-allowed" : "pointer"}; opacity:${isDisabled ? "0.6" : "1"};">
        <div style="display:flex; align-items:flex-start; gap:8px; flex:1;">
          <input type="radio" name="gcRingtoneChoice" value="${r.id}" ${isSel ? "checked" : ""} ${isDisabled ? "disabled" : ""} style="margin-top:3px; pointer-events:none;" />
          <div>
            <div style="font-size:0.86rem; font-weight:800; color:#0f172a;">${r.title} ${isSel ? `<span style="background:#065f46;color:#fff;font-size:0.65rem;padding:1px 6px;border-radius:999px;margin-left:4px;">Active</span>` : ""}</div>
            <div style="font-size:0.74rem; color:#475569;">${r.desc}${r.id === "custom" && customName ? ` (${escapeHtml(customName)})` : ""}</div>
          </div>
        </div>
        <button type="button" onclick="event.stopPropagation(); previewRingtoneStyle('${r.id}')" ${isDisabled ? "disabled" : ""} style="background:#0f172a; color:#fff; border:none; border-radius:8px; padding:6px 10px; font-size:0.74rem; font-weight:800; cursor:pointer; white-space:nowrap;">▶ Test</button>
      </div>
    `;
  }).join("");
}

window.selectRingtoneStyle = function (styleId) {
  localStorage.setItem("gc_ringtone_style", styleId);
  reloadBellWavAudio();
  renderRingtoneOptions();
  playKitchenOrderBell(true, styleId);
};

window.previewRingtoneStyle = function (styleId) {
  ensureAudioContext(true);
  playKitchenOrderBell(true, styleId);
};

window.handleCustomRingtoneUpload = function (input) {
  const file = input?.files?.[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    alert("⚠️ Audio file must be under 2 MB.");
    input.value = "";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      localStorage.setItem("gc_custom_ringtone_data", String(reader.result || ""));
      localStorage.setItem("gc_custom_ringtone_name", file.name);
      localStorage.setItem("gc_ringtone_style", "custom");
      reloadBellWavAudio();
      renderRingtoneOptions();
      playKitchenOrderBell(true, "custom");
    } catch (err) {
      alert("⚠️ Could not save audio in browser storage (file too large).");
    }
  };
  reader.readAsDataURL(file);
};

function getUnacknowledgedRingingOrders() {
  const nowMs = Date.now();
  if (!_initialOrdersSeeded) {
    (state.orders || []).forEach((o) => {
      if (o?.orderId) {
        _initialLoadedOrderIds.add(o.orderId);
        _prevOrderStatuses.set(o.orderId, o.status);
        _prevOrderPayClaims.set(
          o.orderId,
          `${o.payment?.status || ""}|${o.payment?.submittedAt || ""}|${o.pendingAddon?.status || ""}|${o.pendingAddon?.submittedAt || ""}`
        );
      }
    });
    _initialOrdersSeeded = true;
  } else {
    (state.orders || []).forEach((o) => {
      if (!o?.orderId) return;
      const prevSt = _prevOrderStatuses.get(o.orderId);
      if (prevSt === "Scheduled" && o.status === "Preparing") {
        _acknowledgedOrderIds.delete(o.orderId);
        _wakeupRingOrderIds.add(o.orderId);
      }
      _prevOrderStatuses.set(o.orderId, o.status);

      const curClaim = `${o.payment?.status || ""}|${o.payment?.submittedAt || ""}|${o.pendingAddon?.status || ""}|${o.pendingAddon?.submittedAt || ""}`;
      const prevClaim = _prevOrderPayClaims.get(o.orderId);
      const isAwaitingVerify =
        o.status === "Payment Verification Pending" ||
        o.payment?.status === "AWAITING_OWNER_VERIFY" ||
        o.pendingAddon?.status === "AWAITING_OWNER_VERIFY";
      if (isAwaitingVerify && prevClaim !== curClaim) {
        _acknowledgedOrderIds.delete(o.orderId);
      }
      _prevOrderPayClaims.set(o.orderId, curClaim);

      if (!_initialLoadedOrderIds.has(o.orderId) && !["Cancelled", "Rejected", "Delivered", "Completed"].includes(o.status)) {
        _newArrivalRingOrderIds.add(o.orderId);
      }
    });
  }
  return (state.orders || []).filter((o) => {
    if (!o || !o.orderId || _acknowledgedOrderIds.has(o.orderId)) return false;
    if (["Cancelled", "Rejected", "Delivered", "Completed"].includes(o.status)) return false;

    const createdMs = new Date(o.createdAt || 0).getTime();
    const isRecent = !isNaN(createdMs) && nowMs - createdMs <= 15 * 60 * 1000;
    const claimTs = o.pendingAddon?.submittedAt || o.payment?.submittedAt || o.createdAt || 0;
    const claimMs = new Date(claimTs).getTime();
    const isRecentClaim = !isNaN(claimMs) && nowMs - claimMs <= 15 * 60 * 1000;

    // Ring when a Scheduled Pre-Order hits its 1-hour prep wakeup!
    if (_wakeupRingOrderIds.has(o.orderId) && o.status === "Preparing") {
      return true;
    }
    // Ring when customer clicked "I Have Paid" (main order OR add-on) within last 15 mins
    if (
      isRecentClaim &&
      (o.status === "Payment Verification Pending" ||
        o.payment?.status === "AWAITING_OWNER_VERIFY" ||
        o.pendingAddon?.status === "AWAITING_OWNER_VERIFY")
    ) {
      return true;
    }
    // Ring on ANY brand-new order arriving after dashboard opened
    if (_newArrivalRingOrderIds.has(o.orderId) && isRecent) {
      return true;
    }
    // Ring on fresh "Order Received" orders placed within last 15 mins until Chef clicks Prep / Acknowledge
    if (o.status === "Order Received" && isRecent) {
      return true;
    }
    // Ring if an active recent order's delivery auto-booking failed
    if (
      ["Order Received", "Preparing"].includes(o.status) &&
      isRecent &&
      o.partner &&
      (o.partner.ok === false || ["PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED"].includes(o.partner.bookingStatus))
    ) {
      return true;
    }
    return false;
  });
}

const _desktopNotifiedOrderIds = new Set();
const _autoPrintedKotIds = new Set();
const _seenNotifIds = new Set();
let _initialKotSeedDone = false;
let _initialNotifSeedDone = false;

function evaluateKitchenBellQueue() {
  const ringingOrders = getUnacknowledgedRingingOrders();
  const hasRinging = ringingOrders.length > 0;
  syncSoundButtonUI(hasRinging);

  if (hasRinging && "Notification" in window && Notification.permission === "default" && navigator.userAgent.includes("Electron")) {
    Notification.requestPermission().catch(() => {});
  }
  if (hasRinging && "Notification" in window && Notification.permission === "granted") {
    for (const ro of ringingOrders) {
      const sigKey = `${ro.orderId}:${ro.status}:${ro.partner?.bookingStatus || ""}:${ro.payment?.submittedAt || ""}:${ro.pendingAddon?.status || ""}:${ro.pendingAddon?.submittedAt || ""}`;
      if (!_desktopNotifiedOrderIds.has(sigKey)) {
        _desktopNotifiedOrderIds.add(sigKey);
        try {
          const isAddonVerify = ro.pendingAddon?.status === "AWAITING_OWNER_VERIFY";
          const title = isAddonVerify
            ? `🔔 Verify Add-On +₹${ro.pendingAddon.total} • #${ro.orderId}`
            : `🔔 Gaav Curry Order #${ro.orderId} (₹${ro.total})`;
          const n = new Notification(title, {
            body: `${ro.customer?.name || "Customer"} • Status: ${isAddonVerify ? "Add-On Verification Pending" : ro.status}`,
            tag: sigKey,
            requireInteraction: true
          });
          n.onclick = () => {
            try { window.focus(); } catch (_) {}
          };
        } catch (_) {}
      }
    }
  }

  if (hasRinging && state.soundEnabled) {
    if (document.hidden && _bellWavAudio) {
      try {
        _bellWavAudio.loop = true;
        _bellWavAudio.muted = false;
        _bellWavAudio.volume = 1.0;
        if (_bellWavAudio.paused) {
          const p = _bellWavAudio.play();
          if (p && p.catch) p.catch(() => {});
        }
      } catch (_) {}
    } else if (_bellWavAudio && _bellWavAudio.loop) {
      _bellWavAudio.loop = false;
    }
    if (!_bellIntervalId) {
      playKitchenOrderBell(true);
      _bellIntervalId = setInterval(() => {
        const stillRinging = getUnacknowledgedRingingOrders();
        if (stillRinging.length === 0 || !state.soundEnabled) {
          clearInterval(_bellIntervalId);
          _bellIntervalId = null;
          if (_bellWavAudio) {
            _bellWavAudio.loop = false;
            _bellWavAudio.pause();
            _bellWavAudio.currentTime = 0;
          }
          syncSoundButtonUI(false);
          return;
        }
        playKitchenOrderBell(true);
      }, 2400);
    }
  } else {
    if (_bellWavAudio) {
      _bellWavAudio.loop = false;
      _bellWavAudio.pause();
      _bellWavAudio.currentTime = 0;
    }
    if (_bellIntervalId) {
      clearInterval(_bellIntervalId);
      _bellIntervalId = null;
    }
  }
}

window.refreshBorzoWallet = async function (force = false) {
  if (state.authRole === "STAFF") return;
  const textEl = document.getElementById("borzoWalletText");
  const ovBalEl = document.getElementById("overviewWalletBalance");
  if (force && textEl) textEl.textContent = "Wallet: Syncing...";
  if (force && ovBalEl) ovBalEl.textContent = "Syncing...";
  try {
    const res = await fetch(`/api/integrations/delivery/wallet${force ? "?refresh=1" : ""}`);
    const data = await res.json();
    if (res.ok && data.ok && data.wallet) {
      state.borzoWallet = data.wallet;
      updateBorzoWalletUI(data.wallet);
      if (force) {
        const label = data.wallet.provider === "SHIPROCKET_QUICK" ? "Shiprocket" : "Borzo";
        const balStr = data.wallet.balance !== null && data.wallet.balance !== undefined ? `₹${data.wallet.balance}` : "Connected";
        showDashboardToast(`💳 ${label} Wallet Synced`, `Balance: ${data.wallet.ok ? balStr : (data.wallet.error || "Check API")}`, "💳", 4000);
      }
    }
  } catch (_) {}
};

function updateBorzoWalletUI(wallet) {
  if (!wallet) return;
  const isSr = wallet.provider === "SHIPROCKET_QUICK";
  const billingUrl = isSr ? "https://app.shiprocket.in/seller/billing" : "https://cabinet.borzodelivery.com/in";

  const topAdd = document.getElementById("topbarWalletAddBtn");
  const fleetBal = document.getElementById("fleetWalletBalance");
  const fleetTitle = document.getElementById("fleetProviderTitle");
  const fleetAdd = document.getElementById("fleetWalletAddBtn");

  if (topAdd) topAdd.href = billingUrl;
  if (fleetTitle) fleetTitle.textContent = isSr ? "Shiprocket Quick (2-Wheeler)" : "2-Wheeler Instant Fleet";
  if (fleetAdd) fleetAdd.href = billingUrl;

  if (wallet.ok && wallet.balance !== null && wallet.balance !== undefined) {
    const formatted = `₹${Number(wallet.balance).toLocaleString("en-IN")}`;
    if (fleetBal) fleetBal.textContent = formatted;
  } else {
    if (fleetBal) fleetBal.textContent = wallet.ok ? "Live" : "Check API";
  }

  const pill = document.getElementById("borzoWalletPill");
  const textEl = document.getElementById("borzoWalletText");
  if (!pill || !textEl) return;
  if (wallet.ok && wallet.balance !== null && wallet.balance !== undefined) {
    textEl.textContent = `Delivery: ₹${Number(wallet.balance).toLocaleString("en-IN")}`;
    pill.classList.toggle("low", !!wallet.lowBalance);
  } else if (wallet.ok) {
    textEl.textContent = "Delivery: Live";
    pill.classList.remove("low");
  } else if (wallet.configured) {
    textEl.textContent = "Delivery: Check API";
    pill.classList.remove("low");
  } else {
    textEl.textContent = "Delivery: Sim";
    pill.classList.remove("low");
  }
}

// ================= OWNER PIN AUTH (PER-TAB SESSION ONLY) & FETCH INTERCEPTOR =================
// Wipe any legacy localStorage token so closing a browser tab ALWAYS requires re-entering PIN!
try {
  localStorage.removeItem("gc_owner_token");
} catch (_) {}

const _origFetch = window.fetch.bind(window);
window.fetch = async function (resource, config = {}) {
  const url = typeof resource === "string" ? resource : (resource?.url || "");
  const nextConfig = { ...config };
  if (url.startsWith("/api/") || url.includes("/api/")) {
    const token = sessionStorage.getItem("gc_owner_token") || "";
    nextConfig.headers = {
      ...(config.headers || {}),
      ...(token ? { "x-owner-token": token } : {})
    };
  }
  const res = await _origFetch(resource, nextConfig);
  if (res.status === 401 && !url.includes("/api/auth/login")) {
    sessionStorage.removeItem("gc_owner_token");
    document.body.classList.remove("auth-unlocked");
    document.getElementById("ownerLockScreen")?.classList.remove("hidden");
  }
  return res;
};

let _appInitialized = false;

function applyRolePermissionsUI(role = "ADMIN") {
  const cleanRole = role === "STAFF" ? "STAFF" : "ADMIN";
  state.authRole = cleanRole;
  sessionStorage.setItem("gc_owner_role", cleanRole);

  const isStaff = cleanRole === "STAFF";
  document.body.classList.toggle("staff-mode", isStaff);

  const roleBadge = document.getElementById("topRoleBadge");
  const roleIcon = document.getElementById("topRoleIcon");
  const roleLabel = document.getElementById("topRoleLabel");
  if (roleBadge) roleBadge.classList.toggle("staff-badge", isStaff);
  if (roleIcon) roleIcon.textContent = isStaff ? "👨‍🍳" : "👑";
  if (roleLabel) roleLabel.textContent = isStaff ? "Staff" : "Admin";

  if (isStaff && ["analytics", "reports"].includes(state.activeTab)) {
    switchTab("orders");
  }
}

async function checkOwnerAuth() {
  try {
    const res = await fetch("/api/auth/status");
    const data = await res.json();
    if (res.ok && data.ok && data.authenticated) {
      document.body.classList.add("auth-unlocked");
      applyRolePermissionsUI(data.role || "ADMIN");
      document.getElementById("ownerLockScreen")?.classList.add("hidden");
      return true;
    }
  } catch (_) {}
  document.body.classList.remove("auth-unlocked");
  document.getElementById("ownerLockScreen")?.classList.remove("hidden");
  return false;
}

window.submitOwnerPin = async function (e) {
  e.preventDefault();
  const pinInput = document.getElementById("ownerPinInput");
  const errEl = document.getElementById("ownerPinError");
  const btn = document.getElementById("btnUnlockDashboard");
  const pin = pinInput?.value.trim() || "";
  if (!pin) return;

  if (errEl) errEl.classList.add("hidden");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Verifying...";
  }

  try {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin })
    });
    const data = await res.json();
    if (res.ok && data.ok && data.token) {
      sessionStorage.setItem("gc_owner_token", data.token);
      document.body.classList.add("auth-unlocked");
      applyRolePermissionsUI(data.role || "ADMIN");
      if (pinInput) pinInput.value = "";
      document.getElementById("ownerLockScreen")?.classList.add("hidden");
      await startAuthenticatedApp();
    } else {
      if (errEl) {
        errEl.textContent = data.error || "Galat PIN! Please try again.";
        errEl.classList.remove("hidden");
      }
    }
  } catch (err) {
    if (errEl) {
      errEl.textContent = "Connection error: " + err.message;
      errEl.classList.remove("hidden");
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "🔓 Unlock Dashboard";
    }
  }
};

window.lockOwnerDashboard = async function () {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } catch (_) {}
  sessionStorage.removeItem("gc_owner_token");
  sessionStorage.removeItem("gc_owner_role");
  document.body.classList.remove("auth-unlocked");
  document.getElementById("storeDropdownList")?.classList.add("hidden");
  document.getElementById("ownerLockScreen")?.classList.remove("hidden");
  document.getElementById("ownerPinInput")?.focus();
};

window.downloadSqliteBackup = function () {
  if (state.authRole !== "ADMIN") return;
  document.getElementById("storeDropdownList")?.classList.add("hidden");
  const token = sessionStorage.getItem("gc_owner_token") || "";
  window.location.href = `/api/admin/backup-sqlite?token=${encodeURIComponent(token)}`;
  showDashboardToast("💾 Generating SQLite Backup...", "Your full atomic .sqlite database backup download has started!", "💾", 4500);
};

window.openOrderInvoice = function (orderId) {
  const order = (state.orders || []).find((o) => o.orderId === orderId);
  const keyParam = order && order.invoiceKey ? `?k=${encodeURIComponent(order.invoiceKey)}` : `?token=${encodeURIComponent(sessionStorage.getItem("gc_owner_token") || "")}`;
  window.open(`/invoice/${encodeURIComponent(orderId)}${keyParam}`, "_blank");
};

window.openSecurityAuditModal = async function () {
  if (state.authRole !== "ADMIN") return;
  document.getElementById("storeDropdownList")?.classList.add("hidden");
  document.getElementById("securityAuditModal")?.classList.remove("hidden");

  // Load Staff PIN & Access Toggle state
  try {
    const staffRes = await fetch("/api/auth/staff-settings");
    const staffData = await staffRes.json();
    if (staffRes.ok && staffData.ok) {
      const disp = document.getElementById("currentStaffPinDisplay");
      if (disp) disp.textContent = staffData.staffPin || "1234";
      const toggle = document.getElementById("staffLoginEnabledToggle");
      if (toggle) toggle.checked = staffData.staffLoginEnabled !== false;
    }
  } catch (_) {}

  loadTrustedDevicesUi();
  loadAllowedAdminIpsUi();

  const list = document.getElementById("auditLogsList");
  if (!list) return;
  list.innerHTML = `<div style="color:#64748b; font-size:0.82rem;">Loading IP &amp; activity logs...</div>`;
  try {
    const res = await fetch("/api/audit-logs");
    const data = await res.json();
    if (res.ok && data.ok) {
      const active = data.activeSessions || [];
      const logs = data.logs || [];
      const activeHtml = active.length > 0
        ? `
          <div style="background:#f0fdf4; border:1px solid #86efac; border-radius:10px; padding:10px 12px; margin-bottom:10px;">
            <div style="font-size:0.82rem; font-weight:800; color:#065f46; margin-bottom:8px;">🖥️ Currently Logged-In Computers / Devices (${active.length})</div>
            <div style="display:flex; flex-direction:column; gap:6px;">
              ${active.map((s) => `
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:#fff; border:1px solid #bbf7d0; border-radius:8px; padding:8px 10px; font-size:0.78rem;">
                  <div>
                    <strong style="color:#0f172a;">🌐 ${escapeHtml(s.ip)}</strong>
                    <span style="background:${s.role === "STAFF" ? "#dbeafe" : "#dcfce7"}; color:${s.role === "STAFF" ? "#1d4ed8" : "#065f46"}; font-size:0.68rem; font-weight:800; padding:1px 6px; border-radius:999px; margin-left:4px;">${escapeHtml(s.role)}</span>
                    ${s.isCurrent ? `<span style="background:#0f172a; color:#fff; font-size:0.66rem; font-weight:800; padding:1px 6px; border-radius:999px; margin-left:4px;">This PC</span>` : ""}
                    <div style="font-size:0.7rem; color:#475569; margin-top:2px;">📱 ${escapeHtml(s.userAgent)} • 🕒 ${formatDateTime(s.createdAt)}</div>
                  </div>
                  ${s.isCurrent ? "" : `<button type="button" onclick="revokeDeviceSession('${escapeHtml(s.id)}')" style="background:#fef2f2; color:#dc2626; border:1px solid #fecaca; border-radius:7px; padding:5px 9px; font-size:0.72rem; font-weight:800; cursor:pointer; white-space:nowrap;">🚫 Logout</button>`}
                </div>
              `).join("")}
            </div>
          </div>
        `
        : "";
      if (logs.length === 0 && active.length === 0) {
        list.innerHTML = `<div style="color:#64748b; font-size:0.82rem;">No security logs recorded yet.</div>`;
        return;
      }
      list.innerHTML = activeHtml + logs.map((l) => {
        const isAlert = l.status === "ALERT";
        const isStaffActor = l.actorRole === "STAFF";
        return `
          <div style="border:1px solid ${isAlert ? "#fecaca" : isStaffActor ? "#bfdbfe" : "#e2e8f0"}; background:${isAlert ? "#fef2f2" : isStaffActor ? "#f8fafc" : "#ffffff"}; border-radius:8px; padding:10px 12px; font-size:0.8rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:3px;">
              <strong style="color:${isAlert ? "#b91c1c" : isStaffActor ? "#1d4ed8" : "#0f172a"};">${escapeHtml(l.action)}</strong>
              <span style="font-size:0.72rem; color:#64748b;">${formatDateTime(l.timestamp)}</span>
            </div>
            <div style="color:#334155; margin-bottom:3px;">${escapeHtml(l.details)}</div>
            <div style="font-size:0.72rem; color:#0369a1; font-weight:600;">🌐 IP: ${escapeHtml(l.ip)} • 📱 ${escapeHtml(l.userAgent)}</div>
          </div>
        `;
      }).join("");
    }
  } catch (err) {
    list.innerHTML = `<div style="color:#b91c1c; font-size:0.82rem;">Error loading logs: ${escapeHtml(err.message)}</div>`;
  }
};

window.closeSecurityAuditModal = function () {
  document.getElementById("securityAuditModal")?.classList.add("hidden");
};

window.submitChangeOwnerPin = async function (e) {
  e.preventDefault();
  const currentPin = document.getElementById("currentPinInput")?.value.trim();
  const newPin = document.getElementById("newPinInput")?.value.trim();
  try {
    const res = await fetch("/api/auth/change-pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPin, newPin })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      alert("✅ Admin PIN updated successfully!");
      document.getElementById("currentPinInput").value = "";
      document.getElementById("newPinInput").value = "";
      openSecurityAuditModal();
    } else {
      alert("⚠️ " + (data.error || "Could not change Admin PIN"));
    }
  } catch (err) {
    alert("Error: " + err.message);
  }
};

window.loadTrustedDevicesUi = async function () {
  try {
    const res = await fetch("/api/security/trusted-devices");
    const data = await res.json();
    if (!res.ok || !data.ok) return;
    const sel = document.getElementById("trustedDeviceModeSelect");
    if (sel) sel.value = data.mode || "HYBRID";
    const wrap = document.getElementById("trustedDevicesList");
    if (!wrap) return;
    const devs = data.devices || [];
    if (devs.length === 0) {
      wrap.innerHTML = `<div style="font-size:0.76rem; color:#475569;">No trusted devices registered yet (reload page to register this device).</div>`;
      return;
    }
    wrap.innerHTML = devs.map((d) => {
      const isMe = d.id === data.currentDeviceId;
      return `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:#fff; border:1px solid #bfdbfe; border-radius:8px; padding:7px 10px; font-size:0.76rem;">
          <div>
            <strong style="color:#0f172a;">${escapeHtml(d.label || "Device")}</strong>
            ${isMe ? `<span style="background:#065f46;color:#fff;font-size:0.65rem;padding:1px 6px;border-radius:999px;margin-left:4px;">This Device</span>` : ""}
            <div style="font-size:0.68rem; color:#475569;">🌐 ${escapeHtml(d.ip)} • Last seen: ${formatDateTime(d.lastSeenAt)}</div>
          </div>
          ${isMe ? "" : `<button type="button" onclick="revokeTrustedDevice('${escapeHtml(d.id)}')" style="background:#fef2f2; color:#dc2626; border:1px solid #fecaca; border-radius:6px; padding:4px 8px; font-size:0.7rem; font-weight:800; cursor:pointer;">🚫 Remove</button>`}
        </div>
      `;
    }).join("");
  } catch (_) {}
};

window.setTrustedDeviceMode = async function (mode) {
  await fetch("/api/security/trusted-devices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "SET_MODE", mode })
  });
  loadTrustedDevicesUi();
};

window.createDeviceInviteLink = async function () {
  const inp = document.getElementById("newDeviceInviteLabel");
  const label = inp?.value.trim() || "";
  const res = await fetch("/api/security/trusted-devices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "CREATE_INVITE", label })
  });
  const data = await res.json();
  if (res.ok && data.ok && data.inviteUrl) {
    try { await navigator.clipboard.writeText(data.inviteUrl); } catch (_) {}
    if (inp) inp.value = "";
    alert(`✅ 10-Minute Device Approve Link copied!\n\nOpen this link once on the new device:\n${data.inviteUrl}`);
  }
};

window.revokeTrustedDevice = async function (id) {
  const res = await fetch("/api/security/trusted-devices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "REVOKE", id })
  });
  if (res.ok) loadTrustedDevicesUi();
};

window.loadAllowedAdminIpsUi = async function () {
  try {
    const res = await fetch("/api/security/allowed-ips");
    const data = await res.json();
    if (!res.ok || !data.ok) return;
    const lbl = document.getElementById("currentAdminIpLabel");
    if (lbl) lbl.textContent = data.currentIp || "";
    const tog = document.getElementById("ipWhitelistToggle");
    if (tog) tog.checked = data.enabled !== false;
    const wrap = document.getElementById("allowedIpsList");
    if (!wrap) return;
    wrap.innerHTML = (data.ips || []).map((ip) => {
      const isMe = ip === data.currentIp;
      return `<span style="display:inline-flex; align-items:center; gap:5px; background:#fff; border:1px solid #86efac; border-radius:999px; padding:3px 9px; font-size:0.72rem; font-family:monospace; color:#0f172a;">
        ${escapeHtml(ip)}${isMe ? " (You)" : ""}
        ${isMe ? "" : `<button type="button" onclick="removeAllowedAdminIp('${escapeHtml(ip)}')" style="border:none; background:none; color:#dc2626; cursor:pointer; font-weight:800; padding:0 2px;" title="Remove IP">✕</button>`}
      </span>`;
    }).join("");
  } catch (_) {}
};

window.addAllowedAdminIp = async function () {
  const inp = document.getElementById("newAllowedIpInput");
  const ip = inp?.value.trim() || "";
  if (!ip) return;
  const res = await fetch("/api/security/allowed-ips", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "ADD", ip })
  });
  const data = await res.json();
  if (res.ok && data.ok) {
    if (inp) inp.value = "";
    loadTrustedDevicesUi();
  loadAllowedAdminIpsUi();
  } else {
    alert("⚠️ " + (data.error || "Could not add IP"));
  }
};

window.removeAllowedAdminIp = async function (ip) {
  const res = await fetch("/api/security/allowed-ips", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "REMOVE", ip })
  });
  const data = await res.json();
  if (res.ok && data.ok) loadAllowedAdminIpsUi();
  else alert("⚠️ " + (data.error || "Could not remove IP"));
};

window.toggleIpWhitelist = async function (enabled) {
  await fetch("/api/security/allowed-ips", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled: Boolean(enabled) })
  });
  loadTrustedDevicesUi();
  loadAllowedAdminIpsUi();
};

window.revokeDeviceSession = async function (id) {
  try {
    const res = await fetch("/api/auth/sessions/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      openSecurityAuditModal();
    } else {
      alert("⚠️ " + (data.error || "Could not logout device"));
    }
  } catch (err) {
    alert("Error: " + err.message);
  }
};

window.submitStaffPinSettings = async function (e) {
  e.preventDefault();
  const newStaffPin = document.getElementById("newStaffPinInput")?.value.trim() || "";
  const staffLoginEnabled = !!document.getElementById("staffLoginEnabledToggle")?.checked;
  try {
    const res = await fetch("/api/auth/staff-pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ newStaffPin, staffLoginEnabled })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      document.getElementById("newStaffPinInput").value = "";
      alert(
        `✅ Staff Access Updated!\n• Active Staff PIN: ${data.staffPin}\n• Status: ${data.staffLoginEnabled ? "ENABLED" : "DISABLED"}${data.revokedCount > 0 ? `\n• Logged out ${data.revokedCount} open staff tab(s).` : ""}`
      );
      openSecurityAuditModal();
    } else {
      alert("⚠️ " + (data.error || "Could not update Staff PIN"));
    }
  } catch (err) {
    alert("Error: " + err.message);
  }
};

// ================= 1. INITIALIZATION & DATA FETCHING =================

document.addEventListener("DOMContentLoaded", () => {
  initApp();
});

async function initApp() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  initTopbarAutoHide();
  const savedCollapsed = localStorage.getItem("gc_sidebar_collapsed");
  const sidebar = document.getElementById("adminSidebar");
  if (sidebar && savedCollapsed === "true" && window.innerWidth > 992) {
    sidebar.classList.add("collapsed");
  }

  const isAuth = await checkOwnerAuth();
  if (isAuth) {
    await startAuthenticatedApp();
  }
}

async function startAuthenticatedApp() {
  syncSoundButtonUI(false);
  await fetchBootstrap();
  const savedTab = localStorage.getItem("gc_active_tab") || "";
  if (state.authRole === "STAFF") {
    const allowedStaff = savedTab && !["analytics", "reports"].includes(savedTab) ? savedTab : "orders";
    switchTab(allowedStaff);
  } else {
    refreshBorzoWallet(false);
    if (savedTab && savedTab !== "analytics") {
      switchTab(savedTab);
    } else {
      await loadAnalytics(state.analyticsPeriod);
    }
  }
  await loadChatThreads();

  if (_appInitialized) return;
  _appInitialized = true;

  // Fast 3s real-time sync when viewing WhatsApp Live Chat
  setInterval(async () => {
    if (document.hidden || !sessionStorage.getItem("gc_owner_token")) return;
    try {
      if (state.activeTab === "chat") {
        await loadChatThreads(true);
        if (state.activeChatPhone) {
          await loadActiveChatThread(state.activeChatPhone, true);
        }
      }
    } catch (_) {}
  }, 3000);

  // Real-time 4s auto-sync across Orders, Dine-In, Kitchen Stock, Menu, Overview & Reports (no manual refresh needed)
  let _liveSyncBusy = false;
  async function runLiveDashboardSync() {
    if (_liveSyncBusy || !sessionStorage.getItem("gc_owner_token")) return;
    _liveSyncBusy = true;
    try {
      const prevOrderSig = (state.orders || []).map((o) => `${o.orderId}:${o.status}:${o.payment?.status || ""}:${o.partner?.bookingStatus || ""}:${o.billRequested ? 1 : 0}:${o.dineInPayChoice || ""}:${o.pendingAddon?.status || ""}`).join("|");
      const prevMenuSig = (state.menu || []).map((m) => `${m.id}:${m.inStock}:${m.price}:${m.isAddon ? 1 : 0}`).join("|");
      const prevInvSig = (state.inventoryIngredients || []).map((i) => `${i.id}:${i.currentStock}`).join("|");
      await fetchBootstrap(true);
      const nextOrderSig = (state.orders || []).map((o) => `${o.orderId}:${o.status}:${o.payment?.status || ""}:${o.partner?.bookingStatus || ""}:${o.billRequested ? 1 : 0}:${o.dineInPayChoice || ""}:${o.pendingAddon?.status || ""}`).join("|");
      const nextMenuSig = (state.menu || []).map((m) => `${m.id}:${m.inStock}:${m.price}:${m.isAddon ? 1 : 0}`).join("|");
      const nextInvSig = (state.inventoryIngredients || []).map((i) => `${i.id}:${i.currentStock}`).join("|");

      const ordersChanged = prevOrderSig !== nextOrderSig;
      const menuChanged = prevMenuSig !== nextMenuSig;
      const invChanged = prevInvSig !== nextInvSig;

      if (ordersChanged) {
        if (state.activeTab === "orders") renderOrdersTable();
        else if (state.activeTab === "dinein") renderDineInBoard();
        else if (state.activeTab === "analytics" && state.authRole === "ADMIN") loadAnalytics(state.analyticsPeriod);
        else if (state.activeTab === "reports" && state.authRole === "ADMIN") loadReportsView();
        else if (state.activeTab === "customers" && typeof loadCustomers === "function") loadCustomers(true);
        const odModal = document.getElementById("orderDetailModal");
        const odTitle = document.getElementById("modalOrderTitle")?.textContent || "";
        const odMatch = odTitle.match(/Order #([A-Z0-9-]+)/i);
        if (odModal && !odModal.classList.contains("hidden") && odMatch) {
          openOrderDetailModal(odMatch[1]);
        }
      }
      if (menuChanged && state.activeTab === "menu") {
        renderMenuControl();
      }
      if ((invChanged || ordersChanged) && state.activeTab === "inventory") {
        loadInventoryView();
      }
    } catch (_) {
    } finally {
      _liveSyncBusy = false;
    }
  }
  let _lastPulseRev = null;
  let _pulseBusy = false;
  let _sseConnected = false;

  async function handlePulsePayload(p) {
    if (!p) return;
    if (p.v && _initialBuildVersion && p.v !== _initialBuildVersion) {
      showAppUpdateBanner();
      return;
    }
    if (_lastPulseRev !== null && p.rev !== _lastPulseRev) {
      await runLiveDashboardSync();
    }
    _lastPulseRev = p.rev;
  }

  try {
    const es = new EventSource("/api/public/events");
    es.onmessage = (ev) => {
      _sseConnected = true;
      try { handlePulsePayload(JSON.parse(ev.data)); } catch (_) {}
    };
    es.onerror = () => { _sseConnected = false; };
  } catch (_) {}

  async function checkLivePulse() {
    if (_sseConnected || _pulseBusy || !sessionStorage.getItem("gc_owner_token")) return;
    _pulseBusy = true;
    try {
      const r = await fetch("/api/public/pulse", { cache: "no-store" });
      const p = await r.json();
      if (p && p.ok) await handlePulsePayload(p);
    } catch (_) {
    } finally {
      _pulseBusy = false;
    }
  }
  setInterval(checkLivePulse, 1000);
  setInterval(runLiveDashboardSync, 15000);

  // Unthrottled Web Worker heartbeat so Chrome never sleeps background-tab polling
  try {
    const workerBlob = new Blob(["setInterval(() => postMessage(1), 1500);"], { type: "application/javascript" });
    const pulseWorker = new Worker(URL.createObjectURL(workerBlob));
    pulseWorker.onmessage = () => {
      if (document.hidden) checkLivePulse();
    };
  } catch (_) {}

  // Instant 0ms cross-tab sync when testing/placing orders in another tab on same origin
  try {
    const bc = new BroadcastChannel("gaavcurry_live_events");
    bc.onmessage = () => {
      runLiveDashboardSync();
    };
  } catch (_) {}

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      checkLivePulse();
      runLiveDashboardSync();
    }
  });
}

let _initialBuildVersion = null;
let _autoReloadScheduled = false;
function showAppUpdateBanner() {
  const activeTag = String(document.activeElement?.tagName || "").toUpperCase();
  const isTyping = activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT";
  const anyModalOpen = Boolean(document.querySelector(".modal-backdrop:not(.hidden)"));
  if (!isTyping && !anyModalOpen && !_autoReloadScheduled) {
    _autoReloadScheduled = true;
    setTimeout(() => {
      window.location.replace(window.location.pathname + "?_u=" + Date.now());
    }, 900);
  }
  if (document.getElementById("gcAppUpdateBanner")) return;
  const bar = document.createElement("div");
  bar.id = "gcAppUpdateBanner";
  bar.style.cssText = "position:fixed; top:14px; left:50%; transform:translateX(-50%); z-index:99999; background:#065f46; color:#fff; padding:10px 18px; border-radius:999px; box-shadow:0 8px 28px rgba(0,0,0,0.28); display:flex; align-items:center; gap:12px; font-size:0.84rem; font-weight:800; border:2px solid #a7f3d0;";
  bar.innerHTML = `
    <span>✨ Live Update Detected — Syncing...</span>
    <button type="button" onclick="window.location.replace(window.location.pathname + '?_u=' + Date.now())" style="background:#fff; color:#065f46; border:none; border-radius:999px; padding:5px 14px; font-size:0.78rem; font-weight:900; cursor:pointer;">🔄 Refresh Now</button>
  `;
  document.body.appendChild(bar);
}

function showDineInServicePopup(notif) {
  if (!notif) return;
  let stack = document.getElementById("gcDineInAlertStack");
  if (!stack) {
    stack = document.createElement("div");
    stack.id = "gcDineInAlertStack";
    stack.style.cssText = "position:fixed; top:16px; right:16px; z-index:99998; display:flex; flex-direction:column; gap:10px; max-width:340px; width:calc(100% - 32px);";
    document.body.appendChild(stack);
  }
  const card = document.createElement("div");
  const isBill = notif.type === "DINEIN_BILL_REQUEST";
  card.style.cssText = `background:${isBill ? "#ecfdf5" : "#fffbeb"}; border:2px solid ${isBill ? "#10b981" : "#f59e0b"}; color:#0f172a; border-radius:14px; padding:12px 14px; box-shadow:0 12px 30px rgba(0,0,0,0.22); display:flex; flex-direction:column; gap:8px;`;
  card.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
      <div style="font-size:0.92rem; font-weight:900; color:${isBill ? "#065f46" : "#92400e"};">${escapeHtml(notif.title || "Table Alert")}</div>
      <button type="button" onclick="this.closest('div').parentElement.remove()" style="background:transparent; border:none; font-size:1rem; font-weight:800; cursor:pointer; color:#64748b;">✕</button>
    </div>
    <div style="font-size:0.8rem; font-weight:700; color:#334155;">${escapeHtml(notif.message || "")}</div>
    <button type="button" onclick="this.parentElement.remove()" style="align-self:flex-end; background:${isBill ? "#065f46" : "#d97706"}; color:#fff; border:none; border-radius:8px; padding:6px 12px; font-size:0.78rem; font-weight:800; cursor:pointer;">✅ Got It</button>
  `;
  stack.prepend(card);
}

async function fetchBootstrap(silent = false) {
  try {
    const res = await fetch("/api/bootstrap");
    const data = await res.json();
    if (data.buildVersion) {
      if (!_initialBuildVersion) _initialBuildVersion = data.buildVersion;
      else if (_initialBuildVersion !== data.buildVersion) showAppUpdateBanner();
    }
    state.menu = data.menu || [];
    state.categories = data.categories || [];
    state.inventoryIngredients = data.inventoryIngredients || [];
    state.dishRecipes = data.dishRecipes || {};
    state.orders = data.orders || [];
    state.config = data.config || {};
    state.deliveryAreas = data.config?.deliveryAreas || [];
    state.coupons = data.config?.coupons || [];
    state.automations = data.config?.automations || {};
    state.operatingStatus = data.operatingStatus || {};
    state.integrationReadiness = data.integrationReadiness || {};
    state.ownerNotifications = data.ownerNotifications || [];
    if (!_initialNotifSeedDone) {
      state.ownerNotifications.forEach((n) => _seenNotifIds.add(n.id));
      _initialNotifSeedDone = true;
    } else {
      const wakeupNotifs = state.ownerNotifications.filter(
        (n) => n.id && !_seenNotifIds.has(n.id) && n.type === "PREORDER_WAKEUP" && n.orderId
      );
      wakeupNotifs.forEach((n) => {
        _acknowledgedOrderIds.delete(n.orderId);
        _wakeupRingOrderIds.add(n.orderId);
      });
      const urgentReRingNotifs = state.ownerNotifications.filter(
        (n) => n.id && !_seenNotifIds.has(n.id) && ["PAYMENT_VERIFY_REQUEST", "NEW_ORDER"].includes(n.type) && n.orderId
      );
      urgentReRingNotifs.forEach((n) => {
        _acknowledgedOrderIds.delete(n.orderId);
      });
      const newDineInAlerts = state.ownerNotifications.filter(
        (n) => n.id && !_seenNotifIds.has(n.id) && ["DINEIN_WAITER_CALL", "DINEIN_BILL_REQUEST"].includes(n.type)
      );
      const newGeneralNotifs = state.ownerNotifications.filter(
        (n) => n.id && !_seenNotifIds.has(n.id) && !["NEW_ORDER", "PAYMENT_CONFIRMED", "PAYMENT_VERIFY_REQUEST", "PREORDER_WAKEUP", "DINEIN_WAITER_CALL", "DINEIN_BILL_REQUEST"].includes(n.type)
      );
      state.ownerNotifications.forEach((n) => { if (n.id) _seenNotifIds.add(n.id); });
      if (newDineInAlerts.length > 0) {
        playNotificationChime();
        newDineInAlerts.forEach((n) => showDineInServicePopup(n));
      } else if (newGeneralNotifs.length > 0 && getUnacknowledgedRingingOrders().length === 0) {
        playNotificationChime();
      }
    }
    if (data.borzoWallet) {
      state.borzoWallet = data.borzoWallet;
      updateBorzoWalletUI(data.borzoWallet);
    }

    updateStoreStatusUI();
    syncOwnerPaymentModeDropdown();
    renderWhatsappSetupStatus();
    updateBadges();
    evaluateKitchenBellQueue();

    // Manual-only Thermal KOT: never auto-open KOT modal or print dialog unless user clicks KOT/Print manually
    if (!_initialKotSeedDone) {
      (state.orders || []).forEach((o) => {
        if (o?.orderId) _autoPrintedKotIds.add(o.orderId);
      });
      _initialKotSeedDone = true;
    }

    const upiWarn = document.getElementById("upiPlaceholderWarningBanner");
    if (upiWarn) {
      const currentVpa = (state.config?.merchantUpiId || "gaavcurry@upi").trim().toLowerCase();
      const usingCashfree = !!state.config?.cashfreeActive;
      const showUpiWarn = !usingCashfree && state.authRole === "ADMIN" && (currentVpa === "gaavcurry@upi" || !currentVpa.includes("@"));
      upiWarn.classList.toggle("hidden", !showUpiWarn);
    }

    if (!silent) {
      if (state.activeTab === "orders") renderOrdersTable();
      if (state.activeTab === "menu") renderMenuControl();
      if (state.activeTab === "customers") loadCustomers();
      if (state.activeTab === "zones") loadDeliveryZones();
      if (state.activeTab === "coupons") loadCoupons();
      if (state.activeTab === "automations") loadAutomations();
      if (state.activeTab === "schedule") renderScheduleView();
    }
  } catch (err) {
    console.error("Failed to fetch bootstrap:", err);
  }
}

// ================= 2. STORE STATUS & PAUSE CONTROLS =================

function updateStoreStatusUI() {
  const pill = document.getElementById("headerStatusPill");
  const quickResumeBtn = document.getElementById("btnQuickResume");
  const pauseBanner = document.getElementById("pauseAlertBanner");
  const storeLabel = document.getElementById("storeControlLabel");
  const toggleLabel = document.getElementById("toggleCloseLabel");
  const op = state.operatingStatus;

  if (toggleLabel) {
    toggleLabel.textContent = state.config.shopOpen ? "Turn OFF / Close Kitchen" : "Turn ON Kitchen (Open)";
  }

  if (pill) {
    if (!state.config.shopOpen) {
      pill.textContent = "🔴 CLOSED";
      pill.className = "live-pill pill-closed";
      if (storeLabel) storeLabel.innerHTML = "🔴 Closed";
      if (quickResumeBtn) quickResumeBtn.classList.add("hidden");
    } else if (op.code === "TEMPORARILY_PAUSED") {
      pill.textContent = `⏸️ PAUSED (${op.minsLeft || 30}m)`;
      pill.className = "live-pill pill-paused";
      if (storeLabel) storeLabel.innerHTML = `⏸️ Paused<span class="desktop-only"> (${op.minsLeft || 30}m)</span>`;
      if (quickResumeBtn) {
        quickResumeBtn.classList.remove("hidden");
        quickResumeBtn.textContent = "▶️ Open Now";
      }
    } else {
      let shortBadge = "🟢 OPEN";
      if (op.badgeText) {
        if (op.badgeText.includes("DINNER")) shortBadge = "🟢 OPEN • DINNER";
        else if (op.badgeText.includes("LUNCH")) shortBadge = "🟢 OPEN • LUNCH";
        else if (op.badgeText.includes("BREAK")) shortBadge = "☕ BREAK";
        else shortBadge = op.badgeText;
      }
      pill.textContent = shortBadge;
      pill.className = "live-pill pill-open";
      if (storeLabel) storeLabel.innerHTML = `🟢 <span class="desktop-only">Kitchen </span>Open`;
      if (quickResumeBtn) quickResumeBtn.classList.add("hidden");
    }
  }

  if (pauseBanner) {
    if (op.code === "TEMPORARILY_PAUSED") {
      pauseBanner.classList.remove("hidden");
      let autoOpenStr = "";
      if (state.config.pausedUntil) {
        autoOpenStr = new Date(state.config.pausedUntil).toLocaleTimeString("en-IN", {
          timeZone: "Asia/Kolkata",
          hour: "2-digit",
          minute: "2-digit"
        });
      }
      document.getElementById("pauseBannerTitle").textContent = `Kitchen Paused! (${op.minsLeft || 30} mins remaining ${autoOpenStr ? "— Auto-opens at " + autoOpenStr : ""})`;
      document.getElementById("pauseBannerMsg").textContent = op.bannerMessage || "Live ordering is paused. Customers on WhatsApp will see pre-orders for the upcoming delivery slot.";
    } else {
      pauseBanner.classList.add("hidden");
    }
  }

  // Update Topbar Quick Pause / Resume Action Button
  const topPauseBtn = document.getElementById("btnTopPause");
  const topPauseLabel = document.getElementById("topPauseLabel");
  const topPauseIcon = document.getElementById("topPauseIcon");
  if (topPauseBtn && topPauseLabel && topPauseIcon) {
    if (op.code === "TEMPORARILY_PAUSED") {
      topPauseBtn.classList.add("paused");
      topPauseIcon.textContent = "▶️";
      topPauseLabel.textContent = "Resume";
      topPauseBtn.title = "Click to resume live orders instantly";
    } else {
      topPauseBtn.classList.remove("paused");
      topPauseIcon.textContent = "⏸️";
      topPauseLabel.textContent = "Pause";
      topPauseBtn.title = "Click to temporarily pause kitchen";
    }
  }
}

// Global In-Page Banner / Toast System (replaces primitive browser alerts)
window.showDashboardToast = function (title, msg, icon = "⏱️", duration = 6000) {
  const toast = document.getElementById("dashboardToast");
  if (!toast) return;
  const iconEl = document.getElementById("toastIcon");
  if (iconEl) iconEl.textContent = icon;
  const titleEl = document.getElementById("toastTitle");
  if (titleEl) titleEl.textContent = title;
  const msgEl = document.getElementById("toastMsg");
  if (msgEl) msgEl.textContent = msg;

  toast.classList.remove("hidden");
  toast.classList.add("visible");

  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    window.hideDashboardToast();
  }, duration);
};

window.hideDashboardToast = function () {
  const toast = document.getElementById("dashboardToast");
  if (toast) {
    toast.classList.remove("visible");
    setTimeout(() => toast.classList.add("hidden"), 300);
  }
};

// ================= ADVANCED PAUSE & AUTO-OPEN SCHEDULER =================
let schedulerTargetDate = new Date(Date.now() + 30 * 60000);

window.openPauseSchedulerModal = function () {
  document.getElementById("storeDropdownList")?.classList.add("hidden");
  const modal = document.getElementById("modalSchedulePause");
  if (!modal) return;

  const op = state.operatingStatus;
  const statusText = document.getElementById("schedulerCurrentStatusText");
  const resumeBtn = document.getElementById("btnModalResumeNow");

  if (statusText) {
    if (!state.config.shopOpen) {
      statusText.textContent = "🔴 Kitchen Closed (Holiday / Turned OFF)";
      statusText.style.color = "#dc2626";
    } else if (op.code === "TEMPORARILY_PAUSED") {
      statusText.textContent = `⏸️ Paused (${op.minsLeft || 0}m remaining • Auto-opens ${op.badgeText ? op.badgeText.replace(/.*opens/, "at") : ""})`;
      statusText.style.color = "#ea580c";
      if (resumeBtn) resumeBtn.classList.remove("hidden");
    } else {
      statusText.textContent = `🟢 Open (${op.badgeText || "Live Orders Active"})`;
      statusText.style.color = "#16a34a";
      if (resumeBtn) resumeBtn.classList.add("hidden");
    }
  }

  // Default to 30 mins preset
  selectPausePreset(30);
  modal.classList.remove("hidden");
};

window.closePauseSchedulerModal = function () {
  document.getElementById("modalSchedulePause")?.classList.add("hidden");
};

window.selectPausePreset = function (preset) {
  document.querySelectorAll(".btn-quick-chip").forEach((btn) => btn.classList.remove("active"));
  const now = new Date();

  if (typeof preset === "number") {
    schedulerTargetDate = new Date(now.getTime() + preset * 60000);
    const chipText = preset >= 60 ? `+${preset / 60} Hour` : `+${preset} Mins`;
    Array.from(document.querySelectorAll(".btn-quick-chip")).find((b) => b.textContent.includes(chipText))?.classList.add("active");
  } else if (preset === "dinner") {
    schedulerTargetDate = new Date();
    schedulerTargetDate.setHours(19, 30, 0, 0);
    if (schedulerTargetDate <= now) {
      schedulerTargetDate.setDate(schedulerTargetDate.getDate() + 1);
    }
    Array.from(document.querySelectorAll(".btn-quick-chip")).find((b) => b.textContent.includes("Dinner"))?.classList.add("active");
  } else if (preset === "tomorrow_lunch") {
    schedulerTargetDate = new Date();
    schedulerTargetDate.setDate(schedulerTargetDate.getDate() + 1);
    schedulerTargetDate.setHours(11, 30, 0, 0);
    Array.from(document.querySelectorAll(".btn-quick-chip")).find((b) => b.textContent.includes("Tomorrow"))?.classList.add("active");
  }

  syncSchedulerInputsAndSummary();
};

window.onManualTimeChange = function () {
  document.querySelectorAll(".btn-quick-chip").forEach((btn) => btn.classList.remove("active"));
  const timeVal = document.getElementById("pauseInputTime")?.value;
  const dateVal = document.getElementById("pauseInputDate")?.value;

  if (timeVal) {
    const [h, m] = timeVal.split(":").map(Number);
    const dateObj = dateVal ? new Date(dateVal) : new Date();
    dateObj.setHours(h, m, 0, 0);
    if (!dateVal && dateObj <= new Date()) {
      dateObj.setDate(dateObj.getDate() + 1);
    }
    schedulerTargetDate = dateObj;
  }
  syncSchedulerInputsAndSummary(true);
};

function syncSchedulerInputsAndSummary(skipInputUpdate = false) {
  const timeInput = document.getElementById("pauseInputTime");
  const dateInput = document.getElementById("pauseInputDate");
  const summaryText = document.getElementById("pauseSummaryText");

  if (!skipInputUpdate) {
    const hh = String(schedulerTargetDate.getHours()).padStart(2, "0");
    const mm = String(schedulerTargetDate.getMinutes()).padStart(2, "0");
    const yyyy = schedulerTargetDate.getFullYear();
    const mon = String(schedulerTargetDate.getMonth() + 1).padStart(2, "0");
    const dd = String(schedulerTargetDate.getDate()).padStart(2, "0");

    if (timeInput) timeInput.value = `${hh}:${mm}`;
    if (dateInput) dateInput.value = `${yyyy}-${mon}-${dd}`;
  }

  const minsLeft = Math.max(1, Math.round((schedulerTargetDate.getTime() - Date.now()) / 60000));
  const timeFormatted = schedulerTargetDate.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit"
  });

  const dateFormatted = schedulerTargetDate.toLocaleDateString("en-IN", {
    month: "short",
    day: "numeric"
  });

  const ch = {
    delivery: document.getElementById("pauseChkDelivery")?.checked !== false,
    schedule: document.getElementById("pauseChkSchedule")?.checked === true,
    dineIn: document.getElementById("pauseChkDineIn")?.checked === true
  };
  const pausedNames = [
    ch.delivery ? "🛵 Live Delivery" : null,
    ch.schedule ? "📅 Schedule Orders" : null,
    ch.dineIn ? "🍽️ Dine-In" : null
  ].filter(Boolean);
  const openNames = [
    !ch.delivery ? "🛵 Live Delivery" : null,
    !ch.schedule ? "📅 Schedule Orders" : null,
    !ch.dineIn ? "🍽️ Dine-In" : null
  ].filter(Boolean);

  if (summaryText) {
    summaryText.innerHTML = pausedNames.length
      ? `Pausing <strong>${pausedNames.join(", ")}</strong> until <strong>${timeFormatted} (${dateFormatted})</strong> — in ${minsLeft} mins`
      : `⚠️ Select at least 1 mode above to pause.`;
  }
  const summarySub = document.getElementById("pauseSummarySub");
  if (summarySub) {
    summarySub.innerHTML = `${openNames.length ? `✓ Staying OPEN: <strong>${openNames.join(", ")}</strong><br>` : ""}✓ Auto-reopens at ${timeFormatted} without you touching anything.`;
  }
}

window.applyPauseSchedule = async function () {
  const reason = document.getElementById("pauseInputReason")?.value || "Kitchen Rush";
  const pauseChannels = {
    delivery: document.getElementById("pauseChkDelivery")?.checked !== false,
    schedule: document.getElementById("pauseChkSchedule")?.checked === true,
    dineIn: document.getElementById("pauseChkDineIn")?.checked === true
  };
  if (!pauseChannels.delivery && !pauseChannels.schedule && !pauseChannels.dineIn) {
    showDashboardToast("⚠️ Select Mode", "Kam se kam ek option (Delivery, Schedule, ya Dine-In) select karein.", "⚠️", 4000);
    return;
  }
  try {
    const res = await fetch("/api/store/pause", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        autoResumeIso: schedulerTargetDate.toISOString(),
        reason,
        pauseChannels
      })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closePauseSchedulerModal();
      await fetchBootstrap();
      const timeFormatted = new Date(data.pausedUntil).toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit"
      });
      // In-Page Banner / Toast Notification instead of blocking browser alert!
      showDashboardToast(
        `⏱️ Kitchen Paused (${data.minsLeft || 0}m left)`,
        `Will automatically OPEN at ${timeFormatted}. Customers on WhatsApp will see pre-orders.`,
        "⏱️",
        7000
      );
    } else {
      showDashboardToast("⚠️ Pause Error", data.error || "Could not apply pause schedule", "⚠️", 5000);
    }
  } catch (err) {
    showDashboardToast("⚠️ Error", err.message, "⚠️", 5000);
  }
};

// ================= QUICK KITCHEN PAUSE CONFIRMATION =================
window.handleTopPauseClick = function () {
  const op = state.operatingStatus || {};
  if (op.code === "TEMPORARILY_PAUSED" || !state.config.shopOpen) {
    // If already paused, 1-click instant resume!
    setStoreAction("resume");
  } else {
    // Open the lightweight confirmation modal
    openQuickPauseModal();
  }
};

window.openQuickPauseModal = function () {
  document.getElementById("storeDropdownList")?.classList.add("hidden");
  const modal = document.getElementById("modalQuickPauseConfirm");
  if (modal) {
    modal.classList.remove("hidden");
  }
};

window.closeQuickPauseModal = function () {
  const modal = document.getElementById("modalQuickPauseConfirm");
  if (modal) {
    modal.classList.add("hidden");
  }
};

window.confirmQuickPause = async function () {
  const reasonSelect = document.getElementById("quickPauseReasonSelect");
  const reason = reasonSelect ? reasonSelect.value : "Kitchen Rush";
  closeQuickPauseModal();

  try {
    const res = await fetch("/api/store/pause", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ minutes: 60, reason })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      await fetchBootstrap();
      showDashboardToast("⏸️ Kitchen Paused", `Paused due to ${reason}. Pre-orders active.`, "⏸️", 5000);
    } else {
      showDashboardToast("⚠️ Error", data.error || "Could not pause kitchen", "⚠️", 5000);
    }
  } catch (err) {
    showDashboardToast("⚠️ Error", err.message, "⚠️", 5000);
  }
};

function updateBadges() {
  const activeOrders = state.orders.filter(
    (o) => !["Delivered", "Cancelled", "Rejected", "Payment Pending", "Payment Verification Pending"].includes(o.status)
  );
  const badgeActive = document.getElementById("badgeActiveOrders");
  if (badgeActive) badgeActive.textContent = activeOrders.length;
  const badgeActiveSidebar = document.getElementById("sidebarOrdersBadge");
  if (badgeActiveSidebar) badgeActiveSidebar.textContent = activeOrders.length;
  const badgeActiveBottom = document.getElementById("badgeActiveOrdersBottom");
  if (badgeActiveBottom) badgeActiveBottom.textContent = activeOrders.length;

  const notifBadge = document.getElementById("notifBadge");
  if (notifBadge) {
    notifBadge.textContent = state.ownerNotifications.length;
    notifBadge.classList.toggle("hidden", state.ownerNotifications.length === 0);
  }

  const unreadChats = state.chatThreads.filter((t) => t.unread).length;
  const badgeChat = document.getElementById("badgeUnreadChats");
  if (badgeChat) {
    badgeChat.textContent = unreadChats;
    badgeChat.style.display = unreadChats > 0 ? "inline-block" : "none";
  }
  const badgeChatSidebar = document.getElementById("sidebarChatsBadge");
  if (badgeChatSidebar) {
    badgeChatSidebar.textContent = unreadChats;
    badgeChatSidebar.style.display = unreadChats > 0 ? "inline-block" : "none";
  }
  const badgeChatBottom = document.getElementById("badgeUnreadChatsBottom");
  if (badgeChatBottom) {
    badgeChatBottom.textContent = unreadChats;
    badgeChatBottom.style.display = unreadChats > 0 ? "inline-block" : "none";
  }

  // Update Pulse Monitor Widget in Sidebar (hide cumulative sales from Staff)
  const todayIstStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const todayValidOrders = state.orders.filter((o) => {
    if (["Cancelled", "Rejected", "Payment Pending", "Payment Verification Pending"].includes(o.status)) return false;
    if (!o.createdAt) return true;
    const ordDateStr = new Date(o.createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    return ordDateStr === todayIstStr;
  });
  const pulseOrders = document.getElementById("pulseTodayOrders");
  if (pulseOrders) pulseOrders.textContent = todayValidOrders.length;
  const pulseQueue = document.getElementById("pulseActiveQueue");
  if (pulseQueue) pulseQueue.textContent = activeOrders.length;
  const pulseRev = document.getElementById("pulseTodayRevenue");
  if (pulseRev) {
    if (state.authRole === "STAFF") {
      pulseRev.textContent = "—";
    } else {
      const todayDelivered = state.orders.filter((o) => {
        if (o.status !== "Delivered") return false;
        if (!o.createdAt) return true;
        const ordDateStr = new Date(o.createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
        return ordDateStr === todayIstStr;
      });
      const todayRevenue = todayDelivered.reduce((sum, o) => sum + (o.total || 0), 0);
      pulseRev.textContent = `₹${todayRevenue.toLocaleString("en-IN")}`;
    }
  }
}

window.toggleStoreMenu = function () {
  const menu = document.getElementById("storeDropdownList");
  if (menu) menu.classList.toggle("hidden");
};

document.addEventListener("click", (e) => {
  if (!e.target.closest(".store-control-menu")) {
    document.getElementById("storeDropdownList")?.classList.add("hidden");
  }
});

window.setStoreAction = async function (action, minutes = 30) {
  document.getElementById("storeDropdownList")?.classList.add("hidden");

  try {
    let url = "/api/store/pause";
    let body = { minutes };

    if (action === "resume") {
      url = "/api/store/resume";
      body = {};
    } else if (action === "toggle") {
      url = "/api/store/toggle";
      body = {};
    }

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      await fetchBootstrap();
      if (action === "resume") {
        showDashboardToast("🟢 Kitchen Resumed!", "Accepting live orders now within 10 km of Chandivali.", "🟢", 5000);
      } else if (action === "toggle") {
        showDashboardToast(state.config.shopOpen ? "🟢 Kitchen Live" : "🔴 Kitchen Closed", state.config.shopOpen ? "Orders open for customers." : "Store turned off for holiday/emergency.", state.config.shopOpen ? "🟢" : "🔴", 5000);
      } else {
        showDashboardToast("⏱️ Kitchen Paused", `Paused for ${minutes} mins. Pre-orders active.`, "⏱️", 5000);
      }
    } else {
      showDashboardToast("⚠️ Error", data.error || "Could not update kitchen status", "⚠️", 5000);
    }
  } catch (err) {
    showDashboardToast("⚠️ Error", err.message, "⚠️", 5000);
  }
};

// ================= 3. NAVIGATION TAB SWITCHING & SIDEBAR =================

window.toggleAdminSidebar = function () {
  const sidebar = document.getElementById("adminSidebar");
  const backdrop = document.getElementById("sidebarBackdrop");
  if (!sidebar) return;

  if (window.innerWidth <= 992) {
    const isOpen = sidebar.classList.toggle("mobile-open");
    if (backdrop) backdrop.classList.toggle("hidden", !isOpen);
  } else {
    const isCollapsed = sidebar.classList.toggle("collapsed");
    localStorage.setItem("gc_sidebar_collapsed", isCollapsed ? "true" : "false");
  }
};

window.closeAdminSidebar = function () {
  const sidebar = document.getElementById("adminSidebar");
  const backdrop = document.getElementById("sidebarBackdrop");
  if (sidebar) {
    sidebar.classList.remove("mobile-open");
  }
  if (backdrop) {
    backdrop.classList.add("hidden");
  }
};

// Keyboard shortcut: Ctrl+B to toggle sidebar
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
    e.preventDefault();
    window.toggleAdminSidebar();
  }
});

function initTopbarAutoHide() {
  const topbar = document.querySelector(".owner-topbar");
  if (!topbar) return;

  let lastScrollY = window.scrollY || window.pageYOffset || 0;
  let ticking = false;

  const evaluateScroll = () => {
    const currentScrollY = window.scrollY || window.pageYOffset || 0;

    // Only auto-hide on mobile/tablet widths where vertical space is precious
    if (window.innerWidth > 768) {
      topbar.classList.remove("topbar-hidden");
      lastScrollY = currentScrollY;
      ticking = false;
      return;
    }

    const dropdownOpen = !document.getElementById("storeDropdownList")?.classList.contains("hidden");
    const sidebarOpen = document.getElementById("adminSidebar")?.classList.contains("mobile-open");
    const notifOpen = !document.getElementById("notifDrawer")?.classList.contains("hidden");

    if (dropdownOpen || sidebarOpen || notifOpen || currentScrollY <= 24) {
      topbar.classList.remove("topbar-hidden");
      lastScrollY = currentScrollY;
      ticking = false;
      return;
    }

    const delta = currentScrollY - lastScrollY;
    if (delta > 6 && currentScrollY > 56) {
      topbar.classList.add("topbar-hidden");
    } else if (delta < -6) {
      topbar.classList.remove("topbar-hidden");
    }

    lastScrollY = currentScrollY;
    ticking = false;
  };

  window.addEventListener("scroll", () => {
    if (!ticking) {
      window.requestAnimationFrame(evaluateScroll);
      ticking = true;
    }
  }, { passive: true });
}

window.switchTab = function (tabName) {
  if (["analytics", "reports"].includes(tabName) && state.authRole === "STAFF") {
    tabName = "orders";
  }
  state.activeTab = tabName;
  try { localStorage.setItem("gc_active_tab", tabName); } catch (_) {}

  // Reveal topbar and reset scroll when switching views
  document.querySelector(".owner-topbar")?.classList.remove("topbar-hidden");
  window.scrollTo({ top: 0, behavior: "instant" });

  // Always auto-close mobile sidebar drawer upon selecting any navigation tab
  window.closeAdminSidebar();

  document.querySelectorAll(".tab-btn, .sidebar-nav-item, .mobile-nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-tab") === tabName);
  });

  document.querySelectorAll(".dashboard-view").forEach((view) => {
    view.classList.remove("active");
  });

  if (tabName === "analytics") {
    document.getElementById("viewAnalytics")?.classList.add("active");
    loadAnalytics(state.analyticsPeriod);
  } else if (tabName === "reports") {
    document.getElementById("viewReports")?.classList.add("active");
    loadReportsView();
  } else if (tabName === "orders") {
    document.getElementById("viewOrders")?.classList.add("active");
    renderOrdersTable();
  } else if (tabName === "dinein") {
    document.getElementById("viewDineIn")?.classList.add("active");
    renderDineInBoard();
  } else if (tabName === "chat") {
    document.getElementById("viewChat")?.classList.add("active");
    loadChatThreads();
  } else if (tabName === "menu") {
    document.getElementById("viewMenu")?.classList.add("active");
    renderMenuControl();
  } else if (tabName === "inventory") {
    document.getElementById("viewInventory")?.classList.add("active");
    loadInventoryView();
  } else if (tabName === "customers") {
    document.getElementById("viewCustomers")?.classList.add("active");
    loadCustomers();
  } else if (tabName === "zones") {
    document.getElementById("viewZones")?.classList.add("active");
    loadDeliveryZones();
  } else if (tabName === "coupons") {
    document.getElementById("viewCoupons")?.classList.add("active");
    loadCoupons();
  } else if (tabName === "automations") {
    document.getElementById("viewAutomations")?.classList.add("active");
    loadAutomations();
  } else if (tabName === "delivery-setup") {
    document.getElementById("viewDeliverySetup")?.classList.add("active");
    loadDeliveryConfig();
  } else if (tabName === "schedule") {
    document.getElementById("viewSchedule")?.classList.add("active");
    renderScheduleView();
  }
};

// ================= 4. MODULE 1: SALES & ANALYTICS =================

window.setAnalyticsPeriod = async function (period) {
  state.analyticsPeriod = period;
  const fromEl = document.getElementById("analyticsFromDate");
  const toEl = document.getElementById("analyticsToDate");
  if (fromEl) fromEl.value = "";
  if (toEl) toEl.value = "";

  document.querySelectorAll(".btn-timeframe").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-period") === period);
  });

  await loadAnalytics(period);
};

window.applyCustomAnalyticsRange = async function () {
  const from = document.getElementById("analyticsFromDate")?.value || "";
  const to = document.getElementById("analyticsToDate")?.value || "";
  if (!from) return;
  document.querySelectorAll(".btn-timeframe").forEach((btn) => btn.classList.remove("active"));
  await loadAnalytics("custom", from, to);
};

window.downloadGstExcelReport = async function () {
  const from = document.getElementById("analyticsFromDate")?.value || "";
  const to = document.getElementById("analyticsToDate")?.value || "";
  const tf = state.analyticsPeriod || "month";
  const qs = from ? `timeframe=custom&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` : `timeframe=${encodeURIComponent(tf)}`;
  try {
    const res = await fetch(`/api/analytics/export-excel?${qs}`);
    if (!res.ok) {
      alert("⚠️ Could not download GST Excel report.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `GaavCurry-CA-GST-Report-${from ? from + "_to_" + (to || "today") : tf}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    alert("Download error: " + err.message);
  }
};

async function loadAnalytics(period = "today", from = "", to = "") {
  try {
    const qs = from
      ? `timeframe=custom&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
      : `timeframe=${encodeURIComponent(period)}`;
    const res = await fetch(`/api/analytics?${qs}`);
    const data = await res.json();
    if (!res.ok || !data.ok) return;

    const summary = data.summary || {};
    const topDishes = data.topDishes || [];
    const areaDist = data.areaDistribution || [];

    document.getElementById("kpiTotalRevenue").textContent = `₹${(summary.totalSales || 0).toLocaleString("en-IN")}`;
    document.getElementById("kpiOrderCountSub").textContent = `${summary.orderCount || 0} orders`;
    document.getElementById("kpiOrderCount").textContent = summary.orderCount || 0;
    document.getElementById("kpiCancelledSub").textContent = `${summary.cancelledCount || 0} cancelled / rejected`;
    document.getElementById("kpiAov").textContent = `₹${summary.aov || 0}`;
    document.getElementById("kpiPaidOnlineTotal").textContent = `₹${(summary.paidOnlineTotal || 0).toLocaleString("en-IN")}`;
    document.getElementById("kpiPaidOnlineCount").textContent = `${summary.paidOnlineCount || 0} UPI orders`;
    document.getElementById("kpiCodTotal").textContent = `₹${(summary.codTotal || 0).toLocaleString("en-IN")}`;
    document.getElementById("kpiCodCount").textContent = `${summary.codCount || 0} COD orders`;

    const elDiTot = document.getElementById("kpiDineInTotal");
    if (elDiTot) elDiTot.textContent = `₹${(summary.dineInTotal || 0).toLocaleString("en-IN")}`;
    const elDiCnt = document.getElementById("kpiDineInCount");
    if (elDiCnt) elDiCnt.textContent = `${summary.dineInCount || 0} Dine-In orders`;
    const elTkTot = document.getElementById("kpiTakeawayTotal");
    if (elTkTot) elTkTot.textContent = `₹${(summary.takeawayTotal || 0).toLocaleString("en-IN")}`;
    const elTkCnt = document.getElementById("kpiTakeawayCount");
    if (elTkCnt) elTkCnt.textContent = `${summary.takeawayCount || 0} Takeaway orders`;
    const elDlTot = document.getElementById("kpiDeliveryTypeTotal");
    if (elDlTot) elDlTot.textContent = `₹${(summary.deliveryTotal || 0).toLocaleString("en-IN")}`;
    const elDlCnt = document.getElementById("kpiDeliveryTypeCount");
    if (elDlCnt) elDlCnt.textContent = `${summary.deliveryCount || 0} Delivery orders`;
    const elAllTot = document.getElementById("kpiAllTypeTotal");
    if (elAllTot) elAllTot.textContent = `₹${(summary.totalSales || 0).toLocaleString("en-IN")}`;
    const elAllCnt = document.getElementById("kpiAllTypeCount");
    if (elAllCnt) elAllCnt.textContent = `${summary.orderCount || 0} Total orders`;

    const elDelivCol = document.getElementById("kpiDelivCollected");
    if (elDelivCol) elDelivCol.textContent = `₹${(summary.deliveryCollected || 0).toLocaleString("en-IN")}`;
    const elOvDelivCol = document.getElementById("kpiOvDelivFeeCollected");
    if (elOvDelivCol) elOvDelivCol.textContent = `₹${(summary.deliveryCollected || 0).toLocaleString("en-IN")}`;
    const elOvDelivSub = document.getElementById("kpiOvDelivFeeSub");
    if (elOvDelivSub) {
      const m = Number(summary.deliveryNetMargin || 0);
      elOvDelivSub.textContent = `Rider Cost: ₹${(summary.borzoActualSpent || 0).toLocaleString("en-IN")} • Margin: ${m >= 0 ? "+" : ""}₹${m.toLocaleString("en-IN")}`;
    }
    const elBorzoSpent = document.getElementById("kpiBorzoSpent");
    if (elBorzoSpent) elBorzoSpent.textContent = `₹${(summary.borzoActualSpent || 0).toLocaleString("en-IN")}`;
    const elDelivMargin = document.getElementById("kpiDelivMargin");
    if (elDelivMargin) {
      const m = Number(summary.deliveryNetMargin || 0);
      elDelivMargin.textContent = `${m >= 0 ? "+" : ""}₹${m.toLocaleString("en-IN")}`;
      elDelivMargin.style.color = m >= 0 ? "#065f46" : "#b91c1c";
    }
    const elGst = document.getElementById("kpiGstTotal");
    if (elGst) elGst.textContent = `₹${(summary.gstCollected || 0).toLocaleString("en-IN")}`;
    const elDisc = document.getElementById("kpiDiscountsGiven");
    if (elDisc) elDisc.textContent = `₹${(summary.discountsGiven || 0).toLocaleString("en-IN")}`;

    const labelMap = {
      today: "Today's Sales",
      yesterday: "Yesterday's Sales",
      week: "Past 7 Days",
      month: "Past 30 Days",
      all: "All Time Sales"
    };
    document.getElementById("kpiRevenuePeriodLabel").textContent = labelMap[period] || "Selected Period";

    const dishesContainer = document.getElementById("topDishesList");
    if (dishesContainer) {
      if (topDishes.length === 0) {
        dishesContainer.innerHTML = `<div style="text-align:center; padding:20px; color:#64748b;">No sales recorded for this timeframe yet.</div>`;
      } else {
        dishesContainer.innerHTML = topDishes.map((dish, idx) => `
          <div class="dish-row-item">
            <div class="dish-info-left">
              <span class="dish-rank">#${idx + 1}</span>
              <span class="dish-icon">${dish.isVeg ? "🟢" : "🔴"}</span>
              <div>
                <span class="dish-name-bold">${escapeHtml(dish.name)}</span>
                <span class="dish-units-sold">${dish.count} portions sold</span>
              </div>
            </div>
            <span class="dish-revenue-bold">₹${(dish.revenue || 0).toLocaleString("en-IN")}</span>
          </div>
        `).join("");
      }
    }

    const areaContainer = document.getElementById("areaDistList");
    if (areaContainer) {
      if (areaDist.length === 0) {
        areaContainer.innerHTML = `<div style="text-align:center; padding:20px; color:#64748b;">No delivery orders for this timeframe.</div>`;
      } else {
        const totalAreaOrders = areaDist.reduce((sum, a) => sum + a.count, 0) || 1;
        areaContainer.innerHTML = areaDist.map((area) => {
          const pct = Math.round((area.count / totalAreaOrders) * 100);
          return `
            <div class="area-row-item">
              <div style="flex:1;">
                <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                  <strong style="font-size:0.85rem; color:#0f172a;">📍 ${escapeHtml(area.name)}</strong>
                  <span style="font-size:0.82rem; font-weight:700; color:#064e3b;">${area.count} orders (${pct}%)</span>
                </div>
                <div style="background:#e2e8f0; height:6px; border-radius:4px; overflow:hidden;">
                  <div style="background:#047857; width:${pct}%; height:100%;"></div>
                </div>
              </div>
            </div>
          `;
        }).join("");
      }
    }

    // Populate Executive Command Hub (Row 3): Live Kitchen Queue & Recent Orders
    const recentContainer = document.getElementById("overviewRecentOrdersList");
    if (recentContainer) {
      const recentOrders = [...state.orders]
        .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
        .slice(0, 5);

      if (recentOrders.length === 0) {
        recentContainer.innerHTML = `<div style="text-align:center; padding:24px; color:#64748b;">No live or recent orders in queue.</div>`;
      } else {
        recentContainer.innerHTML = recentOrders.map((ord) => {
          const itemsStr = (ord.items || []).map((i) => {
            const name = i.name && i.name !== "undefined" ? i.name :
                         i.dishName && i.dishName !== "undefined" ? i.dishName :
                         i.id ? i.id.replace(/_/g, " ") : "Special Dish";
            return `${i.qty || 1}x ${name}`;
          }).join(", ") || "Food Order";
          const isDelivered = ord.status === "Delivered";
          const isCancelled = ord.status === "Cancelled" || ord.status === "Rejected";
          const isOut = ord.status === "Out for Delivery";
          const statusBg = isDelivered ? "#dcfce7" : isCancelled ? "#fee2e2" : isOut ? "#e0f2fe" : "#ffedd5";
          const statusColor = isDelivered ? "#166534" : isCancelled ? "#991b1b" : isOut ? "#0369a1" : "#c2410c";

          return `
            <div class="overview-order-row">
              <div style="display:flex; align-items:center; gap:10px; min-width:0;">
                <div style="background:#f1f5f9; padding:6px 10px; border-radius:6px; font-weight:800; font-size:0.78rem; color:#1e293b; flex-shrink:0;">
                  #${ord.orderId ? ord.orderId.replace("GC-", "") : "ORD"}
                </div>
                <div style="min-width:0;">
                  <div style="font-weight:700; font-size:0.85rem; color:#0f172a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                    ${escapeHtml(ord.customer?.name || ord.customerName || "Customer")}
                    <span style="font-weight:400; font-size:0.75rem; color:#64748b; margin-left:4px;">• ${escapeHtml(ord.customer?.areaName || ord.deliveryArea || "Powai")}</span>
                  </div>
                  <div style="font-size:0.74rem; color:#64748b; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                    ${escapeHtml(itemsStr)}
                  </div>
                </div>
              </div>
              <div style="display:flex; align-items:center; gap:10px; flex-shrink:0;">
                <div style="text-align:right;">
                  <strong style="font-size:0.86rem; color:#064e3b; display:block;">₹${(ord.total || 0).toLocaleString("en-IN")}</strong>
                  <span style="font-size:0.68rem; color:#64748b;">${escapeHtml(ord.payment?.method || ord.paymentMethod || "UPI")}</span>
                </div>
                <span style="background:${statusBg}; color:${statusColor}; font-size:0.7rem; font-weight:700; padding:3px 8px; border-radius:9999px;">
                  ${(ord.orderType === "DINE_IN" || ord.orderType === "TAKEAWAY") && ord.status === "Delivered" ? "Completed" : (ord.status || "Pending")}
                </span>
                <button class="btn-tbl-action" style="padding:4px 8px; font-size:0.75rem;" onclick="openOrderDetailModal('${ord.orderId}')" title="Inspect Order Details">
                  👁️
                </button>
              </div>
            </div>
          `;
        }).join("");
      }
    }
  } catch (err) {
    console.error("Failed to load analytics:", err);
  }
}

// ================= 5. MODULE 2: ORDERS MANAGEMENT (FULL CRUD) =================

window.setOrdersDateScope = function (scope) {
  state.ordersDateScope = scope === "HISTORY" ? "HISTORY" : "TODAY";
  state.ordersSpecificDate = "";
  const dateEl = document.getElementById("ordersSpecificDate");
  if (dateEl) {
    dateEl.value = "";
    dateEl.style.borderColor = "#cbd5e1";
    dateEl.style.background = "#fff";
  }
  document.querySelectorAll(".btn-filter[data-date-scope]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-date-scope") === state.ordersDateScope);
  });
  renderOrdersTable();
};

window.setOrdersSpecificDate = function (dateVal) {
  const clean = String(dateVal || "").trim();
  state.ordersSpecificDate = clean;
  const dateEl = document.getElementById("ordersSpecificDate");
  if (dateEl) {
    dateEl.style.borderColor = clean ? "#065f46" : "#cbd5e1";
    dateEl.style.background = clean ? "#ecfdf5" : "#fff";
  }
  if (clean) {
    state.ordersDateScope = "DATE";
    document.querySelectorAll(".btn-filter[data-date-scope]").forEach((btn) => btn.classList.remove("active"));
  } else {
    state.ordersDateScope = "TODAY";
    document.querySelectorAll(".btn-filter[data-date-scope]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-date-scope") === "TODAY");
    });
  }
  renderOrdersTable();
};

function isOrderInTodayScope(o, todayIstStr) {
  if (!o) return false;
  if (!["Delivered", "Cancelled", "Rejected"].includes(o.status)) return true;
  if (!o.createdAt) return true;
  const ordDateStr = new Date(o.createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  return ordDateStr === todayIstStr;
}

window.setOrdersFilter = function (filter) {
  state.ordersFilter = filter;
  document.querySelectorAll(".btn-filter[data-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-filter") === filter);
  });
  renderOrdersTable();
};

window.setOrderTypeFilter = function (type) {
  state.orderTypeFilter = type;
  document.querySelectorAll(".btn-filter[data-order-type]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-order-type") === type);
  });
  renderOrdersTable();
};

function getOrderChannel(order) {
  if (order.orderType === "DINE_IN") return "DINE_IN";
  if (order.orderType === "TAKEAWAY") return "TAKEAWAY";
  return "DELIVERY";
}

window.handleOrderSearch = function (query) {
  state.orderSearchQuery = (query || "").trim().toLowerCase();
  renderOrdersTable();
};

function renderOrdersTable() {
  if (state.kdsMode) {
    renderKdsBoard();
  }
  renderDineInBoard();
  const tbody = document.getElementById("ordersTableBody");
  if (!tbody) return;

  const todayIstStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const dateScope = state.ordersDateScope || "TODAY";
  const todayOrders = state.orders.filter((o) => isOrderInTodayScope(o, todayIstStr));
  const historyOrders = state.orders.filter((o) => !isOrderInTodayScope(o, todayIstStr));
  const elScopeToday = document.getElementById("countScopeToday");
  if (elScopeToday) elScopeToday.textContent = todayOrders.length;
  const elScopeHist = document.getElementById("countScopeHistory");
  if (elScopeHist) elScopeHist.textContent = historyOrders.length;

  const scopedOrders = state.orderSearchQuery
    ? state.orders
    : dateScope === "DATE" && state.ordersSpecificDate
      ? state.orders.filter((o) => {
          if (!o || !o.createdAt) return false;
          const ordDateStr = new Date(o.createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
          return ordDateStr === state.ordersSpecificDate;
        })
      : (dateScope === "HISTORY" ? historyOrders : todayOrders);

  const isScheduledPreOrder = (o) =>
    o.orderType === "PRE_ORDER" &&
    !["Cancelled", "Rejected", "Delivered", "Payment Pending", "Payment Verification Pending"].includes(o.status);

  const countAll = scopedOrders.length;
  const countActive = scopedOrders.filter(
    (o) =>
      o.status === "Order Received" ||
      o.status === "Preparing" ||
      o.status === "Partner Picked Up" ||
      o.status === "Out for Delivery"
  ).length;
  const countPre = scopedOrders.filter(isScheduledPreOrder).length;
  const countDelivered = scopedOrders.filter((o) => o.status === "Delivered").length;
  const countCancelled = scopedOrders.filter((o) => o.status === "Cancelled" || o.status === "Rejected").length;

  document.getElementById("countAllOrders").textContent = countAll;
  document.getElementById("countActiveOrders").textContent = countActive;
  document.getElementById("countPreOrders").textContent = countPre;
  document.getElementById("countDeliveredOrders").textContent = countDelivered;
  document.getElementById("countCancelledOrders").textContent = countCancelled;

  const countDineIn = scopedOrders.filter((o) => getOrderChannel(o) === "DINE_IN").length;
  const countTakeaway = scopedOrders.filter((o) => getOrderChannel(o) === "TAKEAWAY").length;
  const countDelivery = scopedOrders.filter((o) => getOrderChannel(o) === "DELIVERY").length;
  const elTypeAll = document.getElementById("countTypeAllOrders");
  if (elTypeAll) elTypeAll.textContent = countAll;
  const elTypeDine = document.getElementById("countDineInOrders");
  if (elTypeDine) elTypeDine.textContent = countDineIn;
  const elTypeTake = document.getElementById("countTakeawayOrders");
  if (elTypeTake) elTypeTake.textContent = countTakeaway;
  const elTypeDel = document.getElementById("countDeliveryOrders");
  if (elTypeDel) elTypeDel.textContent = countDelivery;

  // Update Orders KPI Summary Chips
  const kpiActive = document.getElementById("ordersKpiActive");
  if (kpiActive) kpiActive.textContent = countActive;
  const kpiPre = document.getElementById("ordersKpiPreOrder");
  if (kpiPre) kpiPre.textContent = countPre;
  const kpiDelivered = document.getElementById("ordersKpiDelivered");
  if (kpiDelivered) kpiDelivered.textContent = countDelivered;

  let filtered = scopedOrders.filter((order) => {
    if (state.orderSearchQuery) {
      const q = state.orderSearchQuery;
      const matchId = order.orderId.toLowerCase().includes(q);
      const matchName = (order.customer.name || "").toLowerCase().includes(q);
      const matchPhone = (order.customer.phone || "").includes(q);
      const matchArea = (order.customer.areaName || "").toLowerCase().includes(q);
      if (!matchId && !matchName && !matchPhone && !matchArea) return false;
    }

    if (state.orderTypeFilter && state.orderTypeFilter !== "ALL") {
      if (getOrderChannel(order) !== state.orderTypeFilter) return false;
    }

    if (state.ordersFilter === "ACTIVE") {
      return (
        order.status === "Order Received" ||
        order.status === "Preparing" ||
        order.status === "Partner Picked Up" ||
        order.status === "Out for Delivery"
      );
    }
    if (state.ordersFilter === "PRE_ORDER") {
      return isScheduledPreOrder(order);
    }
    if (state.ordersFilter === "DELIVERED") {
      return order.status === "Delivered";
    }
    if (state.ordersFilter === "CANCELLED") {
      return order.status === "Cancelled" || order.status === "Rejected";
    }
    return true;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align:center; padding: 48px 16px; color:#64748b;">
          <span style="font-size:2rem; display:block; margin-bottom:8px;">📦</span>
          <strong>No orders match this filter.</strong>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map((order) => {
    const payStatus = order.payment?.status || "PAID";
    const isPaidUpi = Boolean(order.payment && ["PAID", "CAPTURED", "SUCCESS"].includes(String(payStatus).toUpperCase()));
    const isCancelledOrRejected = order.status === "Cancelled" || order.status === "Rejected";
    const isAddonVerifyPending = Boolean(
      isPaidUpi && !isCancelledOrRejected && order.pendingAddon?.status === "AWAITING_OWNER_VERIFY"
    );
    const isVerifyPending =
      !isCancelledOrRejected &&
      (order.status === "Payment Verification Pending" || payStatus === "AWAITING_OWNER_VERIFY");
    const isPaymentPending =
      !isCancelledOrRejected &&
      (order.status === "Payment Pending" || payStatus === "PENDING_UPI_QR" || payStatus === "PENDING_PAYMENT_LINK" || payStatus === "PENDING_CASHFREE");
    const borzoTracking = order.partner?.trackingUrl || "";
    const itemsPreview = (order.items || []).map((i) => `${i.qty}x ${i.name}`).join(", ");

    let payModeClass = "upi";
    let payModeLabel = "✅ PAID";
    if (isPaidUpi) {
      payModeClass = "upi";
      if (order.payment?.method === "COUNTER") {
        payModeLabel = "✅ COUNTER • PAID";
      } else if (String(order.payment?.provider || "").toLowerCase().includes("cashfree")) {
        payModeLabel = "⚡ CASHFREE • PAID";
      } else if (order.payment?.method === "COD") {
        payModeLabel = "💵 COD • PAID";
      } else {
        payModeLabel = "✅ UPI • PAID";
      }
    } else if (payStatus === "PAY_AT_COUNTER" || order.payment?.method === "COUNTER") {
      payModeClass = "cod";
      payModeLabel = "💵 PAY VIA COUNTER";
    } else if (order.payment?.method === "COD") {
      payModeClass = "cod";
      payModeLabel = "💵 COD";
    } else if (payStatus === "EXPIRED") {
      payModeClass = "pending";
      payModeLabel = "❌ EXPIRED";
    } else if (isCancelledOrRejected) {
      payModeClass = "pending";
      payModeLabel = "❌ CANCELLED";
    } else if (isPaymentPending || isVerifyPending) {
      payModeClass = "pending";
      payModeLabel = isVerifyPending ? "🔔 VERIFY PAID?" : "⏳ UNPAID";
    }

    let statusClass = "new";
    if (isVerifyPending) statusClass = "verify";
    else if (isPaymentPending) statusClass = "unpaid";
    else if (order.status === "Scheduled") statusClass = "scheduled";
    else if (order.status === "Preparing") statusClass = "prep";
    else if (order.status === "Partner Picked Up" || order.status === "Out for Delivery") statusClass = "dispatched";
    else if (order.status === "Delivered") statusClass = "delivered";
    else if (order.status === "Cancelled" || order.status === "Rejected") statusClass = "cancelled";

    const isBorzoScheduled = order.partner && order.partner.bookingStatus === "SCHEDULED" && order.borzoScheduledAt;
    const isBorzoManualPending = order.partner && order.partner.bookingStatus === "MANUAL_MODE";
    const isBorzoFailed = Boolean(
      order.partner &&
        (order.partner.ok === false ||
          ["PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED", "PENDING_DISPATCH"].includes(order.partner.bookingStatus))
    );
    const isBorzoWalletLow = Boolean(
      order.partner?.bookingStatus === "PENDING_WALLET_TOPUP" || order.partner?.needsWalletTopup
    );
    const canSendLiveTracking =
      !["Delivered", "Cancelled", "Rejected", "Payment Pending", "Payment Verification Pending"].includes(order.status) &&
      !isBorzoFailed &&
      !isBorzoScheduled &&
      Boolean(borzoTracking);
    const borzoMinsLeft = isBorzoScheduled
      ? Math.max(0, Math.ceil((new Date(order.borzoScheduledAt).getTime() - Date.now()) / 60000))
      : 0;
    const prepWakeupLine =
      order.status === "Scheduled" && order.prepStartAt
        ? `<span style="font-size:0.7rem; color:#6d28d9; font-weight:700; display:block; margin-top:2px;">⏰ Prep at ${formatTime(order.prepStartAt)}</span>`
        : "";

    const dineInStageTag = order.orderType === "DINE_IN"
      ? (() => {
          const pst = String(order.payment?.status || "").toUpperCase();
          if (pst === "PAID") return `<span style="display:inline-block; margin-top:3px; padding:2px 7px; border-radius:999px; font-size:0.66rem; font-weight:800; background:#dcfce7; color:#166534; border:1px solid #86efac;">✅ Settled</span>`;
          if (order.dineInPayChoice === "COUNTER") return `<span style="display:inline-block; margin-top:3px; padding:2px 7px; border-radius:999px; font-size:0.66rem; font-weight:800; background:#fef3c7; color:#92400e; border:1px solid #fcd34d;">💵 Counter Pay Pending</span>`;
          if (pst === "AWAITING_OWNER_VERIFY") return `<span style="display:inline-block; margin-top:3px; padding:2px 7px; border-radius:999px; font-size:0.66rem; font-weight:800; background:#fef3c7; color:#92400e; border:1px solid #fcd34d;">📲 UPI Verify Pending</span>`;
          if (order.billRequested) return `<span style="display:inline-block; margin-top:3px; padding:2px 7px; border-radius:999px; font-size:0.66rem; font-weight:800; background:#dbeafe; color:#1e40af; border:1px solid #93c5fd;">🧾 Bill Requested</span>`;
          return `<span style="display:inline-block; margin-top:3px; padding:2px 7px; border-radius:999px; font-size:0.66rem; font-weight:800; background:#f1f5f9; color:#334155; border:1px solid #cbd5e1;">🍽️ Dining</span>`;
        })()
      : "";

    const orderTypeTag = order.orderType === "DINE_IN"
      ? `<span style="display:inline-block; margin-top:3px; padding:2px 7px; border-radius:999px; font-size:0.68rem; font-weight:800; background:#fef3c7; color:#92400e; border:1px solid #fcd34d;">🍽️ DINE-IN${order.tableNo ? " • " + escapeHtml(order.tableNo) : ""}</span> ${dineInStageTag}`
      : order.orderType === "TAKEAWAY"
        ? `<span style="display:inline-block; margin-top:3px; padding:2px 7px; border-radius:999px; font-size:0.68rem; font-weight:800; background:#dbeafe; color:#1e40af; border:1px solid #93c5fd;">🛍️ TAKEAWAY</span>`
        : `<span style="display:inline-block; margin-top:3px; padding:2px 7px; border-radius:999px; font-size:0.68rem; font-weight:800; background:#dcfce7; color:#166534; border:1px solid #86efac;">🛵 DELIVERY</span>`;

    return `
      <tr>
        <td>
          <span class="order-id-badge">#${order.orderId}</span>
          <div>${orderTypeTag}</div>
          <span class="order-slot-sub">🕒 ${escapeHtml(order.deliverySlot || "Now")}</span>
          <span style="font-size:0.7rem; color:#94a3b8; display:block;">${formatDateTime(order.createdAt)}</span>
        </td>
        <td>
          <span class="cust-name">${escapeHtml(order.customer.name)}</span>
          <span style="font-size:0.75rem; color:#047857; font-weight:700;">📞 ${escapeHtml(order.customer.phone)}</span>
          <span class="cust-address-sub" title="${escapeHtml(order.customer.address)}">📍 ${escapeHtml(order.customer.address)}</span>
        </td>
        <td>
          <div style="max-width:240px; font-size:0.82rem; color:#0f172a; line-height:1.3;">
            ${escapeHtml(itemsPreview)}
          </div>
          ${order.kitchenNotes ? `<span style="font-size:0.72rem; color:#d97706; display:block; margin-top:2px;">⚠️ Note: ${escapeHtml(order.kitchenNotes)}</span>` : ""}
        </td>
        <td>
          <span class="order-total-bold">₹${order.total}</span>
          <span class="order-paymode-sub ${payModeClass}">
            ${payModeLabel}
          </span>
        </td>
        <td>
          <span class="status-badge ${statusClass}">${(order.orderType === "DINE_IN" || order.orderType === "TAKEAWAY") && order.status === "Delivered" ? "Completed" : order.status}</span>
          ${prepWakeupLine}
          ${order.otp ? `<span style="font-size:0.72rem; color:#64748b; display:block; margin-top:2px;">Delivery OTP: <strong>${escapeHtml(order.otp)}</strong></span>` : ""}
        </td>
        <td>
          ${isBorzoScheduled && !["Delivered", "Cancelled", "Rejected"].includes(order.status) ? `
            <span style="font-size:0.74rem; font-weight:800; color:#b45309; background:#fef3c7; border:1px solid #fde68a; padding:2px 7px; border-radius:6px; display:inline-block; margin-bottom:4px;">
              ⏳ Auto ${formatTime(order.borzoScheduledAt)}${borzoMinsLeft > 0 ? ` (${borzoMinsLeft}m)` : " (Due)"}
            </span>
            <button class="btn-tbl-action" style="background:#059669; color:#fff; font-weight:700; display:block; padding:4px 8px;" onclick="acknowledgeOrderBell('${order.orderId}'); bookBorzoNow('${order.orderId}')" title="Food packed early? Book rider immediately!">
              🚀 Book Now
            </button>
          ` : isBorzoFailed ? `
            <span style="font-size:0.74rem; font-weight:800; color:#991b1b; background:#fef2f2; border:1px solid #fecaca; padding:3px 7px; border-radius:6px; display:inline-block; margin-bottom:4px;">
              ${isBorzoWalletLow ? "⚠️ Delivery Wallet Low — Recharge!" : "⚠️ Dispatch Failed"}
            </span>
            ${order.status !== "Delivered" && order.status !== "Cancelled" && order.status !== "Rejected" ? `
              <button class="btn-tbl-action" style="background:#dc2626; color:#fff; font-weight:800; display:block; padding:4px 9px;" onclick="acknowledgeOrderBell('${order.orderId}'); bookBorzoNow('${order.orderId}')" title="Retry rider booking">
                🚀 Retry Dispatch
              </button>
            ` : `<span style="font-size:0.72rem; color:#64748b; display:block;">Closed (${escapeHtml(order.status)})</span>`}
          ` : `
            <span style="font-size:0.8rem; font-weight:700; color:#0f172a; display:block;">
              ${order.orderType === "DINE_IN" || order.orderType === "TAKEAWAY" ? escapeHtml(order.partner?.name || order.orderType) : `🛵 ${escapeHtml(order.partner?.name || "Express Rider")}`}
            </span>
            <span style="font-size:0.72rem; color:#64748b;">${escapeHtml(order.partner?.bike || "2-Wheeler")}</span>
            ${isBorzoManualPending && !isVerifyPending && !isPaymentPending && order.status !== "Delivered" && order.status !== "Cancelled" ? `
              <button class="btn-tbl-action" style="background:#059669; color:#fff; font-weight:700; display:block; margin-top:4px; padding:4px 8px;" onclick="acknowledgeOrderBell('${order.orderId}'); bookBorzoNow('${order.orderId}')">
                🚀 Book Now
              </button>
            ` : ""}
            ${borzoTracking ? `
              <a href="${borzoTracking}" target="_blank" style="font-size:0.72rem; color:#047857; font-weight:700; display:block; margin-top:2px;">
                📍 Live Map ↗
              </a>
            ` : ""}
          `}
        </td>
        <td>
          <div class="table-action-btns" style="flex-wrap:wrap;">
            ${(isVerifyPending || isPaymentPending || payStatus === "PAY_AT_COUNTER") && !isPaidUpi && order.status !== "Cancelled" && order.status !== "Rejected" ? `
              <button class="btn-tbl-action" style="background:#059669; color:#fff; font-weight:800;" onclick="verifyOrderPayment('${order.orderId}', 'APPROVE')" title="Verify &amp; Mark Payment as Paid">✅ Verify Paid</button>
              ${isVerifyPending ? `<button class="btn-tbl-action" style="background:#dc2626; color:#fff; font-weight:700;" onclick="verifyOrderPayment('${order.orderId}', 'REJECT')" title="Mark Not Paid &amp; Notify Customer">❌ Not Paid</button>` : ""}
            ` : ""}
            ${isAddonVerifyPending ? `
              <button class="btn-tbl-action" style="background:#059669; color:#fff; font-weight:800;" onclick="verifyOrderPayment('${order.orderId}', 'APPROVE')" title="Verify &amp; Add Extra Items (+₹${order.pendingAddon.total})">✅ Verify Add-On (+₹${order.pendingAddon.total})</button>
              <button class="btn-tbl-action" style="background:#dc2626; color:#fff; font-weight:700;" onclick="verifyOrderPayment('${order.orderId}', 'REJECT')" title="Mark Add-On Not Paid">❌ Not Paid</button>
            ` : ""}
            ${isPaidUpi && order.payment?.paidAt && (Date.now() - new Date(order.payment.paidAt).getTime() <= 60000) && !["Delivered", "Out for Delivery", "Partner Picked Up", "Cancelled", "Rejected"].includes(order.status) ? `
              <button class="btn-tbl-action js-undo-paid-btn" data-paid-at="${escapeHtml(order.payment.paidAt)}" style="background:#fef2f2; color:#dc2626; border:1px solid #fecaca; font-weight:800;" onclick="undoOrderPaid('${order.orderId}')" title="Accidentally verified? Revert to Unpaid within 1 min">↩️ Undo Paid (${Math.max(1, Math.ceil((60000 - (Date.now() - new Date(order.payment.paidAt).getTime())) / 1000))}s)</button>
            ` : ""}
            <button class="btn-tbl-action" onclick="acknowledgeOrderBell('${order.orderId}'); openOrderDetailModal('${order.orderId}')" title="View Full Details">👁️ View</button>
            <button class="btn-tbl-action" onclick="openOrderEditModal('${order.orderId}')" title="Edit Customer Details / Slot">✏️ Edit</button>
            <button class="btn-tbl-action kot" onclick="acknowledgeOrderBell('${order.orderId}'); openKotModal('${order.orderId}')" title="Print 80mm KOT">🖨️ KOT</button>
            <button class="btn-tbl-action" style="background:#0284c7; color:#fff;" onclick="openOrderInvoice('${order.orderId}')" title="View & Download Tax Invoice">🧾 Invoice</button>
            ${
              order.status === "Order Received"
                ? `<button class="btn-tbl-action dispatch" onclick="acknowledgeOrderBell('${order.orderId}'); quickUpdateStatus('${order.orderId}', 'Preparing')">👨‍🍳 Prep</button>`
                : order.status === "Preparing"
                ? (order.orderType === "DINE_IN"
                  ? `<button class="btn-tbl-action dispatch" onclick="quickUpdateStatus('${order.orderId}', 'Delivered')">✅ Served</button>`
                  : `<button class="btn-tbl-action dispatch" onclick="quickUpdateStatus('${order.orderId}', 'Partner Picked Up')">${order.orderType === "TAKEAWAY" ? "🛍️ Ready / Dispatch" : "🛵 Dispatch"}</button>`)
                : order.status === "Partner Picked Up" || order.status === "Out for Delivery"
                ? `<button class="btn-tbl-action dispatch" onclick="quickUpdateStatus('${order.orderId}', 'Delivered')">✅ Done</button>`
                : ""
            }
            ${canSendLiveTracking ? `
              <button class="btn-tbl-action tracking" onclick="sendLiveTrackingWhatsApp('${order.orderId}')" title="Send Live Tracking on WhatsApp">📲 Track</button>
            ` : ""}
            ${order.status !== "Cancelled" ? `
              <button class="btn-tbl-action" style="color:#ef4444;" onclick="deleteOrder('${order.orderId}')" title="Cancel / Delete Order">🗑️</button>
            ` : ""}
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

setInterval(() => {
  const btns = document.querySelectorAll(".js-undo-paid-btn[data-paid-at]");
  if (!btns.length) return;
  const now = Date.now();
  btns.forEach((btn) => {
    const paidMs = new Date(btn.dataset.paidAt || 0).getTime();
    const rem = Math.ceil((60000 - (now - paidMs)) / 1000);
    if (!paidMs || rem <= 0) {
      btn.remove();
    } else {
      btn.textContent = `↩️ Undo Paid (${rem}s)`;
    }
  });
}, 1000);

window.undoOrderPaid = async function (orderId) {
  if (!(await appConfirm(`Revert Order #${orderId} back to UNPAID?\n\nCustomer will be notified on WhatsApp to complete payment.`, { title: "↩️ Undo Verify Paid?", okText: "Yes, Mark Unpaid" }))) return;
  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/undo-paid`, { method: "POST" });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      alert("⚠️ " + (data.error || "Could not undo payment."));
      return;
    }
    showDashboardToast("↩️ Reverted to Unpaid", `Order #${orderId} marked Unpaid & customer notified.`, "↩️", 3500);
    await fetchBootstrap(true);
    if (state.activeTab === "orders") renderOrdersTable();
  } catch (err) {
    alert("Network error: " + err.message);
  }
};

window.verifyOrderPayment = async function (orderId, action = "APPROVE") {
  acknowledgeOrderBell(orderId);
  if (action === "REJECT") {
    const ok = await appConfirm(`Mark Order #${orderId} as NOT PAID and notify customer on WhatsApp to complete payment?`, {
      title: "❌ Mark Order Not Paid?",
      okText: "Yes, Mark Not Paid"
    });
    if (!ok) return;
  }
  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      if (action === "APPROVE") _autoPrintedKotIds.add(orderId);
      await fetchBootstrap();
      renderOrdersTable();
      if (state.authRole === "ADMIN" && state.activeTab === "analytics") {
        loadAnalytics(state.analyticsPeriod);
      }
      showDashboardToast(
        action === "REJECT" ? "❌ Marked Unpaid" : `✅ ₹${data.order?.total || ""} Verified!`,
        action === "REJECT"
          ? `Customer notified on WhatsApp with payment QR link.`
          : `Order #${orderId} confirmed! Kitchen prep & Borzo 15m auto-dispatch scheduled.`,
        action === "REJECT" ? "⚠️" : "✅",
        5500
      );
    } else {
      alert(`⚠️ Payment action failed: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error verifying payment: " + err.message);
  }
};

window.bookBorzoNow = async function (orderId) {
  acknowledgeOrderBell(orderId);
  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/book-borzo-now`, {
      method: "POST"
    });
    const data = await res.json();
    await fetchBootstrap();
    renderOrdersTable();
    if (res.ok && data.ok) {
      showDashboardToast(
        "🛵 Borzo Rider Booked!",
        `Order #${orderId} assigned to ${data.partner?.name || "Borzo Partner"} & tracking sent to customer on WhatsApp.`,
        "🛵",
        5500
      );
    } else {
      showDashboardToast(
        data.needsWalletTopup ? "⚠️ Borzo Wallet Low!" : "⚠️ Borzo Booking Failed",
        data.error || "Please check Borzo Business wallet balance or customer address.",
        "🚨",
        7500
      );
      alert(`⚠️ ${data.error || "Could not book Borzo right now."}`);
    }
  } catch (err) {
    alert("Error booking Delivery: " + err.message);
  }
};

window.deleteOrder = async function (orderId) {
  if (!(await appConfirm(`Are you sure you want to cancel and delete Order #${orderId}?`, { title: "🗑️ Delete Order?", okText: "Delete Order" }))) return;

  try {
    const res = await fetch(`/api/orders/${orderId}`, { method: "DELETE" });
    const data = await res.json();
    if (res.ok && data.ok) {
      await fetchBootstrap();
      renderOrdersTable();
      alert(`✅ Order #${orderId} has been cancelled.`);
    } else {
      alert(`⚠️ Could not cancel order: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error cancelling order: " + err.message);
  }
};

let _manualPosCart = []; // [{ id, qty }]

function renderManualPosCart() {
  const box = document.getElementById("manualPosCartList");
  if (!box) return;
  if (_manualPosCart.length === 0) {
    box.innerHTML = `<div style="color:#64748b; font-size:0.78rem; padding:4px 2px;">No items added yet — pick a dish above &amp; click <strong>➕ Add Item</strong> (or press Place Order to add currently selected dish).</div>`;
    return;
  }
  let sub = 0;
  const rowsHtml = _manualPosCart.map((entry) => {
    const dish = state.menu.find((m) => m.id === entry.id);
    if (!dish) return "";
    const line = (Number(dish.price) || 0) * entry.qty;
    sub += line;
    return `
      <div style="display:flex; justify-content:space-between; align-items:center; background:#fff; border:1px solid #e2e8f0; border-radius:7px; padding:6px 10px;">
        <div>
          <strong>${dish.isVeg ? "🟢" : "🔴"} ${escapeHtml(dish.name)}</strong>
          <span style="color:#64748b; margin-left:6px;">₹${dish.price} × ${entry.qty} = <strong>₹${line}</strong></span>
        </div>
        <div style="display:flex; align-items:center; gap:5px;">
          <button type="button" onclick="updateManualPosQty('${escapeHtml(entry.id)}', -1)" style="border:1px solid #cbd5e1; background:#f8fafc; border-radius:5px; width:24px; height:24px; font-weight:800; cursor:pointer;">−</button>
          <span style="min-width:18px; text-align:center; font-weight:800;">${entry.qty}</span>
          <button type="button" onclick="updateManualPosQty('${escapeHtml(entry.id)}', 1)" style="border:1px solid #cbd5e1; background:#f8fafc; border-radius:5px; width:24px; height:24px; font-weight:800; cursor:pointer;">+</button>
          <button type="button" onclick="updateManualPosQty('${escapeHtml(entry.id)}', -99)" style="border:none; background:#fee2e2; color:#b91c1c; border-radius:5px; padding:2px 6px; font-weight:800; cursor:pointer;">✕</button>
        </div>
      </div>
    `;
  }).join("");
  box.innerHTML = rowsHtml + `<div style="text-align:right; font-weight:800; color:#065f46; padding-top:4px;">Items Subtotal: ₹${sub} (${_manualPosCart.reduce((s, i) => s + i.qty, 0)} items)</div>`;
}

window.addManualPosCartItem = function () {
  const dishId = document.getElementById("newOrderDishSelect")?.value;
  const qtyInput = document.getElementById("newOrderDishQty");
  const qty = Math.max(1, Math.min(20, Number(qtyInput?.value) || 1));
  if (!dishId) return;
  const existing = _manualPosCart.find((c) => c.id === dishId);
  if (existing) existing.qty = Math.min(20, existing.qty + qty);
  else _manualPosCart.push({ id: dishId, qty });
  if (qtyInput) qtyInput.value = "1";
  renderManualPosCart();
};

window.updateManualPosQty = function (dishId, delta) {
  const idx = _manualPosCart.findIndex((c) => c.id === dishId);
  if (idx < 0) return;
  _manualPosCart[idx].qty += delta;
  if (_manualPosCart[idx].qty <= 0) _manualPosCart.splice(idx, 1);
  renderManualPosCart();
};

window.openCreateOrderModal = function () {
  _manualPosCart = [];
  const areaSelect = document.getElementById("newOrderAreaSelect");
  if (areaSelect) {
    areaSelect.innerHTML = (state.config?.deliveryAreas || []).map((a) => `
      <option value="${a.id}">${escapeHtml(a.name)} (${a.distanceKm} km • ₹${a.charge})</option>
    `).join("");
  }

  const dishSelect = document.getElementById("newOrderDishSelect");
  if (dishSelect) {
    dishSelect.innerHTML = state.menu.filter((d) => d.inStock !== false).map((d) => `
      <option value="${d.id}">${escapeHtml(d.name)} — ₹${d.price} (${d.category})</option>
    `).join("");
  }
  const notesEl = document.getElementById("newOrderKitchenNotes");
  if (notesEl) notesEl.value = "";
  renderManualPosCart();

  const latEl = document.getElementById("newOrderCustLat");
  const lngEl = document.getElementById("newOrderCustLng");
  if (latEl) latEl.value = "";
  if (lngEl) lngEl.value = "";

  const submitBtn = document.getElementById("newOrderSubmitBtn");
  if (submitBtn) {
    submitBtn.disabled = false;
    submitBtn.style.opacity = "1";
    submitBtn.style.cursor = "pointer";
  }

  const banner = document.getElementById("newOrderEligibilityBanner");
  if (banner) {
    banner.style.background = "#f0fdf4";
    banner.style.borderColor = "#86efac";
    banner.style.color = "#166534";
    banner.innerHTML = "🟢 Enter address, paste a Google Maps link, or pick a pin on the map to verify 10 km delivery eligibility.";
  }

  document.getElementById("createOrderModal")?.classList.remove("hidden");
};

window.closeCreateOrderModal = function () {
  document.getElementById("createOrderModal")?.classList.add("hidden");
};

window.handleCreateOrderSubmit = async function (e) {
  e.preventDefault();
  const name = document.getElementById("newOrderCustName").value.trim();
  const phone = document.getElementById("newOrderCustPhone").value.trim();
  const address = document.getElementById("newOrderCustAddress").value.trim();
  const lat = document.getElementById("newOrderCustLat")?.value || "";
  const lng = document.getElementById("newOrderCustLng")?.value || "";
  const areaId = document.getElementById("newOrderAreaSelect").value;
  const slot = document.getElementById("newOrderSlotSelect").value;
  const payChoice = document.getElementById("newOrderPayMethod").value;
  const dishId = document.getElementById("newOrderDishSelect").value;
  const fallbackQty = Math.max(1, Number(document.getElementById("newOrderDishQty")?.value) || 1);
  const kitchenNotes = document.getElementById("newOrderKitchenNotes")?.value.trim() || "";

  // Verify 10 km eligibility before placing order
  const checkRes = await checkOrderModalLocationEligibility();
  if (checkRes && checkRes.eligible === false) {
    alert(`❌ Delivery Not Eligible!\n\nCustomer location (${checkRes.locality} • ${checkRes.distanceKm} km) is outside our 10 km delivery radius from Chandivali Kitchen.`);
    return;
  }

  const itemsToSubmit = _manualPosCart.length > 0 ? [..._manualPosCart] : [{ id: dishId, qty: fallbackQty }];

  const payload = {
    customer: {
      name,
      phone,
      address,
      areaId,
      lat: lat ? Number(lat) : undefined,
      lng: lng ? Number(lng) : undefined
    },
    items: itemsToSubmit,
    deliverySlot: slot,
    paymentMethod: "UPI",
    paymentModeChoice: payChoice === "SEND_UPI_LINK" ? "SEND_UPI_LINK" : "ALREADY_PAID",
    paymentProvider: payChoice === "SEND_UPI_LINK" ? "Direct UPI QR Link" : "Verified UPI (Console)",
    kitchenNotes
  };

  try {
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closeCreateOrderModal();
      await fetchBootstrap();
      renderOrdersTable();
      alert(`🎉 Order #${data.order.orderId} created successfully! Borzo rider auto-assigned.`);
    } else {
      alert(`⚠️ Could not create order: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error placing order: " + err.message);
  }
};

window.quickUpdateStatus = async function (orderId, newStatus) {
  try {
    const res = await fetch(`/api/orders/${orderId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: newStatus })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      await fetchBootstrap();
      renderOrdersTable();
    } else {
      alert(`⚠️ Could not update order: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error updating order status: " + err.message);
  }
};

window.sendLiveTrackingWhatsApp = async function (orderId) {
  try {
    const res = await fetch(`/api/orders/${orderId}/send-tracking`, { method: "POST" });
    const data = await res.json();
    if (res.ok && data.ok) {
      alert(`✅ Live Borzo Tracking Link & OTP sent to customer (${data.customerPhone}) via WhatsApp!`);
      await fetchBootstrap();
      renderOrdersTable();
    } else {
      alert(`⚠️ Could not send tracking: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error sending tracking WhatsApp: " + err.message);
  }
};

// ================= 6. MODULE 3: WHATSAPP CUSTOMER INBOX =================

function formatChatBubbleTime(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return "";
  const fmtDate = (dt) =>
    dt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" });
  const todayStr = fmtDate(new Date());
  const msgDayStr = fmtDate(d);
  const timePart = d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit"
  });
  return msgDayStr === todayStr ? `Today, ${timePart}` : `${msgDayStr}, ${timePart}`;
}

async function loadChatThreads(silent = false) {
  try {
    const res = await fetch("/api/chats", { cache: "no-store" });
    const data = await res.json();
    if (res.ok && data.ok) {
      const threads = data.threads || [];
      if (data.waStats) {
        state.waStats = data.waStats;
        const elSent = document.getElementById("waCrmTotalSent");
        const elToday = document.getElementById("waCrmTodaySent");
        const elChats = document.getElementById("waCrmTotalChats");
        if (elSent) elSent.textContent = Number(data.waStats.totalSent || 0).toLocaleString("en-IN");
        if (elToday) elToday.textContent = Number(data.waStats.todaySent || 0).toLocaleString("en-IN");
        if (elChats) elChats.textContent = Number(data.waStats.totalThreads || threads.length).toLocaleString("en-IN");
        const custSent = document.getElementById("custKpiWaSent");
        const custToday = document.getElementById("custKpiWaToday");
        if (custSent) custSent.textContent = Number(data.waStats.totalSent || 0).toLocaleString("en-IN");
        if (custToday) custToday.textContent = `Today: ${Number(data.waStats.todaySent || 0).toLocaleString("en-IN")} sent`;
      }
      const nextFp = threads
        .map((t) => `${t.phone}:${t.lastMessageTime}:${t.unread}:${t.lastMessage}`)
        .join("|");
      state.chatThreads = threads;
      updateBadges();

      if (!silent || nextFp !== state._lastThreadsFp || state._lastRenderedActivePhone !== state.activeChatPhone) {
        state._lastThreadsFp = nextFp;
        state._lastRenderedActivePhone = state.activeChatPhone;
        renderChatThreadsList();
        const searchVal = document.getElementById("chatSearchInput")?.value || "";
        if (searchVal.trim()) window.filterChatThreads(searchVal);
      }

      if (!state.activeChatPhone && state.chatThreads.length > 0) {
        if (window.innerWidth > 768) {
          selectChatThread(state.chatThreads[0].phone);
        }
      }
    }
  } catch (err) {
    console.error("Failed to load chat threads:", err);
  }
}

function renderChatThreadsList() {
  const container = document.getElementById("chatThreadsList");
  if (!container) return;

  if (state.chatThreads.length === 0) {
    container.innerHTML = `<div style="text-align:center; padding:32px 16px; color:#64748b;">No WhatsApp customer chats yet.</div>`;
    return;
  }

  container.innerHTML = state.chatThreads.map((thread) => {
    const isActive = thread.phone === state.activeChatPhone;
    const win = computeClient24hWindow(thread);
    const winDot = win.canReply
      ? `<span title="24h Free Reply Window Open (${formatRemainingWindowShort(win.remainingMs)})" style="font-size:0.65rem; color:#059669; font-weight:700; flex-shrink:0; margin-left:4px;">🟢</span>`
      : `<span title="24h Reply Window Closed" style="font-size:0.65rem; color:#94a3b8; flex-shrink:0; margin-left:4px;">🔒</span>`;
    return `
      <div class="chat-thread-item ${isActive ? "active" : ""}" onclick="selectChatThread('${thread.phone}')">
        <div class="thread-avatar">${getInitials(thread.name)}</div>
        <div class="thread-details" style="min-width:0; flex:1; overflow:hidden;">
          <div class="thread-top" style="display:flex; justify-content:space-between; align-items:center; min-width:0; overflow:hidden;">
            <span class="thread-name" style="min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(thread.name)} ${winDot}</span>
            <span class="thread-time" style="flex-shrink:0; margin-left:6px;">${formatChatBubbleTime(thread.lastMessageTime)}</span>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; min-width:0; overflow:hidden; width:100%;">
            <span class="thread-snippet" style="min-width:0; flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(thread.lastMessage || "")}</span>
            ${thread.unread ? `<span class="thread-unread-dot" style="flex-shrink:0; margin-left:6px;"></span>` : ""}
          </div>
        </div>
      </div>
    `;
  }).join("");
}

window.filterChatThreads = function (query) {
  const q = (query || "").toLowerCase().trim();
  const items = document.querySelectorAll(".chat-thread-item");
  state.chatThreads.forEach((thread, idx) => {
    const match = thread.name.toLowerCase().includes(q) || thread.phone.includes(q) || (thread.lastMessage || "").toLowerCase().includes(q);
    if (items[idx]) {
      items[idx].style.display = match ? "flex" : "none";
    }
  });
};

window.selectChatThread = async function (phone) {
  state.activeChatPhone = phone;
  state._lastRenderedActivePhone = phone;
  state._lastActiveMsgFp = null;
  renderChatThreadsList();
  // On mobile viewports, transition to active conversation pane
  document.querySelector(".whatsapp-inbox-container")?.classList.add("mobile-chat-open");
  await loadActiveChatThread(phone, false);
};

window.closeMobileChat = function () {
  document.querySelector(".whatsapp-inbox-container")?.classList.remove("mobile-chat-open");
};

window.manualSyncActiveChat = async function () {
  state._lastThreadsFp = null;
  state._lastActiveMsgFp = null;
  await loadChatThreads(false);
  if (state.activeChatPhone) {
    await loadActiveChatThread(state.activeChatPhone, false);
  }
};

async function loadActiveChatThread(phone, silent = false) {
  try {
    const res = await fetch(`/api/chats/${phone}`, { cache: "no-store" });
    const data = await res.json();
    if (res.ok && data.ok) {
      const thread = data.thread;
      const msgs = thread.messages || [];
      const lastMsg = msgs[msgs.length - 1];
      const nextMsgFp = `${thread.phone}:${msgs.length}:${lastMsg?.id || ""}:${lastMsg?.timestamp || ""}`;
      state.activeChatThread = thread;
      if (!silent || nextMsgFp !== state._lastActiveMsgFp) {
        state._lastActiveMsgFp = nextMsgFp;
        renderActiveChat(thread);
      }
    }
  } catch (err) {
    console.error("Failed to load active chat thread:", err);
  }
}

function computeClient24hWindow(thread) {
  if (!thread) return { canReply: false, remainingMs: 0, lastIncomingAt: null };
  const msgs = Array.isArray(thread.messages) ? thread.messages : [];
  let latestIncomingMs = 0;
  let latestIncomingIso = null;
  for (const m of msgs) {
    if (m && m.direction === "incoming" && m.timestamp) {
      const ms = new Date(m.timestamp).getTime();
      if (!isNaN(ms) && ms > latestIncomingMs) {
        latestIncomingMs = ms;
        latestIncomingIso = m.timestamp;
      }
    }
  }
  if (!latestIncomingMs && thread.replyWindow?.lastIncomingAt) {
    latestIncomingMs = new Date(thread.replyWindow.lastIncomingAt).getTime();
    latestIncomingIso = thread.replyWindow.lastIncomingAt;
  }
  if (!latestIncomingMs || isNaN(latestIncomingMs)) {
    return { canReply: false, remainingMs: 0, lastIncomingAt: null };
  }
  const elapsedMs = Date.now() - latestIncomingMs;
  const windowMs = 24 * 60 * 60 * 1000;
  const remainingMs = Math.max(0, windowMs - elapsedMs);
  return {
    canReply: elapsedMs <= windowMs,
    remainingMs,
    lastIncomingAt: latestIncomingIso
  };
}

function formatRemainingWindowShort(remainingMs) {
  const totalMins = Math.max(0, Math.floor(remainingMs / 60000));
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return hrs > 0 ? `${hrs}h ${mins}m left` : `${mins}m left`;
}

function renderActiveChat(thread) {
  if (!thread) return;

  document.getElementById("activeChatName").textContent = thread.name || "Customer";
  document.getElementById("activeChatPhone").textContent = `+${thread.phone}`;
  document.getElementById("activeChatAvatar").textContent = getInitials(thread.name);

  const win = computeClient24hWindow(thread);
  const expiredBanner = document.getElementById("chatWindowExpiredBanner");
  const quickBar = document.getElementById("quickRepliesBar");
  const inputEl = document.getElementById("chatInputText");
  const sendBtn = document.getElementById("btnSendWhatsApp");

  if (win.canReply) {
    expiredBanner?.classList.add("hidden");
    if (expiredBanner) expiredBanner.style.display = "none";
    if (quickBar) quickBar.style.display = "";
    if (inputEl) {
      inputEl.disabled = false;
      inputEl.placeholder = "Type a message...";
    }
    if (sendBtn) {
      sendBtn.disabled = false;
      sendBtn.style.opacity = "1";
      sendBtn.style.cursor = "pointer";
    }
  } else {
    expiredBanner?.classList.remove("hidden");
    if (expiredBanner) expiredBanner.style.display = "flex";
    if (quickBar) quickBar.style.display = "none";
    if (inputEl) {
      inputEl.value = "";
      inputEl.disabled = true;
      inputEl.placeholder = "🔒 Reply disabled (24 hours passed since customer's last message)";
    }
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.style.opacity = "0.45";
      sendBtn.style.cursor = "not-allowed";
    }
  }

  const actionsEl = document.getElementById("activeChatActions");
  if (actionsEl) {
    const winPill = win.canReply
      ? `<span style="font-size:0.68rem; font-weight:700; color:#047857; background:#d1fae5; border:1px solid #6ee7b7; padding:3px 7px; border-radius:999px; white-space:nowrap;">⏳ ${formatRemainingWindowShort(win.remainingMs)}</span>`
      : `<span style="font-size:0.68rem; font-weight:700; color:#991b1b; background:#fee2e2; border:1px solid #fca5a5; padding:3px 7px; border-radius:999px; white-space:nowrap;">🔒 >24h Closed</span>`;

    actionsEl.innerHTML = `
      <div style="display:flex; align-items:center; gap:6px;">
        ${winPill}
        <button type="button" class="btn-tbl-action" style="padding:4px 7px; font-size:0.75rem; line-height:1;" onclick="manualSyncActiveChat()" title="Sync latest WhatsApp messages">🔄</button>
        ${state.authRole === "ADMIN" ? `<button type="button" class="btn-tbl-action" style="padding:4px 7px; font-size:0.75rem; line-height:1; background:#fef2f2; color:#dc2626; border:1px solid #fecaca;" onclick="deleteActiveChat()" title="Delete this WhatsApp chat">🗑️</button>` : ""}
      </div>
    `;
  }

  const msgContainer = document.getElementById("chatMessagesArea");
  if (!msgContainer) return;

  const messages = thread.messages || [];
  if (messages.length === 0) {
    msgContainer.innerHTML = `<div class="chat-placeholder">No messages in this conversation yet. Send the first message below!</div>`;
    return;
  }

  msgContainer.innerHTML = messages.map((m) => {
    const senderLabel =
      m.direction === "incoming"
        ? escapeHtml(thread.name || m.sender || "Customer")
        : escapeHtml(m.sender || "Gaav Curry Kitchen (You)");
    const cleanText = String(m.text || "").replace(/─{14,}/g, "────────────");
    return `
      <div class="chat-bubble ${m.direction}">
        <span class="bubble-sender">${senderLabel}</span>
        <div style="white-space: pre-wrap; word-break: break-word; overflow-wrap: anywhere;">${escapeHtml(cleanText)}</div>
        ${(() => {
          const matchImg = cleanText.match(/(\/uploads\/proofs\/[^\s\]]+\.(?:jpg|jpeg|png|webp|gif))/i);
          return matchImg
            ? `<a href="${escapeHtml(matchImg[1])}" target="_blank" style="display:block; margin-top:6px;"><img src="${escapeHtml(matchImg[1])}" alt="Payment Screenshot" style="max-width:210px; max-height:240px; border-radius:8px; border:1px solid #cbd5e1;" /></a>`
            : "";
        })()}
        <span class="bubble-time">${formatChatBubbleTime(m.timestamp)}</span>
      </div>
    `;
  }).join("");

  requestAnimationFrame(() => {
    msgContainer.scrollTop = msgContainer.scrollHeight;
  });
}

window.insertQuickReply = function (text) {
  const win = computeClient24hWindow(state.activeChatThread);
  if (!win.canReply) {
    alert("🔒 24-Hour Reply Window Closed: Customer ke aakhri message ko 24 ghante poore ho gaye hain.");
    return;
  }
  const input = document.getElementById("chatInputText");
  if (input) {
    input.value = text;
    input.focus();
  }
};

window.handleChatKeyDown = function (e) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendActiveReply();
  }
};

window.sendActiveReply = async function () {
  if (!state.activeChatPhone) {
    alert("Please select a customer from the left to send a message.");
    return;
  }

  const win = computeClient24hWindow(state.activeChatThread);
  if (!win.canReply) {
    alert("🔒 24-Hour Reply Window Closed: Customer ke aakhri message ko 24 ghante poore ho gaye hain.");
    return;
  }

  const input = document.getElementById("chatInputText");
  const text = (input?.value || "").trim();
  if (!text) return;

  const btn = document.getElementById("btnSendWhatsApp");
  if (btn) btn.disabled = true;

  try {
    const res = await fetch(`/api/chats/${state.activeChatPhone}/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      input.value = "";
      await loadActiveChatThread(state.activeChatPhone);
      await loadChatThreads();
    } else {
      alert(`⚠️ Could not send WhatsApp message: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error sending message: " + err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
};

window.openNewChatModal = function () {
  document.getElementById("newChatModal")?.classList.remove("hidden");
};

window.closeNewChatModal = function () {
  document.getElementById("newChatModal")?.classList.add("hidden");
};

window.handleNewChatSubmit = async function (e) {
  e.preventDefault();
  const phone = document.getElementById("newChatPhone")?.value.trim();
  const name = document.getElementById("newChatName")?.value.trim();
  const text = document.getElementById("newChatMessage")?.value.trim();

  if (!phone || !text) return;

  try {
    const res = await fetch("/api/chats/new", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, name, text })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closeNewChatModal();
      await loadChatThreads();
      selectChatThread(data.thread?.phone || phone);
    } else {
      alert(`⚠️ Could not start chat: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error starting new chat: " + err.message);
  }
};

// ================= 7. MODULE 4: MENU & DISHES (FULL CRUD) =================

state.menuCuisine = "ALL";
state.menuCategory = "ALL";
state.menuStockFilter = "ALL";
state.dishSearchQuery = "";

const ADMIN_CUISINE_SUBCATS = {
  Maharashtrian: [
    "Veg Thali",
    "Non-Veg Thali",
    "Fish Thali",
    "Maharashtrian Bhaji",
    "Dal",
    "Non-Veg Starters",
    "Non-Veg Main Course",
    "Rice & Biryani",
    "Breads & Sides",
    "Beverages & Dessert",
    "Fasting Items"
  ],
  Punjabi: [
    "Veg Starters",
    "Punjabi Bhaji",
    "Non-Veg Starters",
    "Non-Veg Main Course",
    "Rice & Biryani",
    "Breads"
  ],
  Chinese: ["Soups", "Fried Rice", "Noodles"]
};

window.populateDishSubCatOptions = function (cuisineSelectId, subCatSelectId, selectedSubCat = "") {
  const cEl = document.getElementById(cuisineSelectId);
  const sEl = document.getElementById(subCatSelectId);
  if (!cEl || !sEl) return;
  const cuisine = cEl.value || "Maharashtrian";
  const opts = [...(ADMIN_CUISINE_SUBCATS[cuisine] || ADMIN_CUISINE_SUBCATS.Maharashtrian)];
  if (selectedSubCat && !opts.includes(selectedSubCat)) opts.push(selectedSubCat);
  sEl.innerHTML = opts.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join("");
  if (selectedSubCat) sEl.value = selectedSubCat;
};

window.setMenuCuisineFilter = function (cuisine) {
  state.menuCuisine = cuisine || "ALL";
  state.menuCategory = "ALL";
  document.querySelectorAll("#menuCuisinePills .filter-pill").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-cuisine") === state.menuCuisine);
  });
  renderAdminMenuFilterPills();
  renderMenuControl();
};

window.setMenuStockFilter = function (stk) {
  state.menuStockFilter = state.menuStockFilter === stk ? "ALL" : (stk || "ALL");
  document.querySelectorAll("#menuStockPills .filter-pill").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-stock") === state.menuStockFilter);
  });
  renderMenuControl();
};

window.setMenuCategoryFilter = function (cat) {
  state.menuCategory = cat;
  document.querySelectorAll("#menuCategoryPills .filter-pill").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-cat") === cat);
  });
  renderMenuControl();
};

function isMenuDishEffectiveAddon(d, hasExplicitAddons) {
  if (!d) return false;
  if (hasExplicitAddons) return Boolean(d.isAddon);
  const nm = String(d.name || "");
  if (d.isThali || /thali|kolhapuri|bhaji/i.test(nm)) return false;
  return /\b(chapati|bhakri|bhakari|solkadhi|papad|thecha|gulab|chaas|butter milk|raita|puri)\b/i.test(nm);
}

function renderAdminMenuFilterPills() {
  const pillsEl = document.getElementById("menuCategoryPills");
  if (!pillsEl) return;
  const hasExplicitAddons = state.menu.some((m) => m && m.isAddon === true);
  const inCuisine = state.menuCuisine === "ALL"
    ? state.menu
    : state.menuCuisine === "Seasonal"
      ? state.menu.filter((d) => d.isSeasonal || /seasonal/i.test(d.name || ""))
      : state.menuCuisine === "Addons"
        ? state.menu.filter((d) => isMenuDishEffectiveAddon(d, hasExplicitAddons))
        : state.menu.filter((d) => (d.cuisine || "Maharashtrian") === state.menuCuisine);

  let cats = [];
  if (state.menuCuisine === "ALL" || state.menuCuisine === "Seasonal" || state.menuCuisine === "Addons") {
    cats = ["Thalis", "Starters", "Veg Main", "Non-Veg Main", "Biryani & Rice", "Chinese", "Breads", "Snacks & Fasting", "Beverages & Seasonal"];
  } else {
    const present = new Set(inCuisine.map((d) => d.subCategory || d.category));
    cats = (ADMIN_CUISINE_SUBCATS[state.menuCuisine] || []).filter((s) => present.has(s));
    present.forEach((s) => { if (!cats.includes(s)) cats.push(s); });
  }

  const field = state.menuCuisine === "ALL" || state.menuCuisine === "Seasonal" || state.menuCuisine === "Addons" ? "category" : "subCategory";
  const allBtn = `<button class="filter-pill ${state.menuCategory === "ALL" ? "active" : ""}" data-cat="ALL" onclick="setMenuCategoryFilter('ALL')">All (${inCuisine.length})</button>`;
  const catBtns = cats.map((cat) => {
    const cnt = inCuisine.filter((d) => (d[field] || d.category) === cat).length;
    if (cnt === 0) return "";
    return `<button class="filter-pill ${state.menuCategory === cat ? "active" : ""}" data-cat="${escapeHtml(cat)}" onclick="setMenuCategoryFilter('${escapeHtml(cat).replace(/'/g, "\\'")}')">${escapeHtml(cat)} (${cnt})</button>`;
  }).join("");
  pillsEl.innerHTML = allBtn + catBtns;
}

window.filterDishesTable = function (query) {
  state.dishSearchQuery = (query || "").trim().toLowerCase();
  renderMenuControl();
};

function renderMenuControl() {
  const tbody = document.getElementById("inventoryTableBody");
  if (!tbody) return;

  // Update Menu KPI summary cards
  const totalItems = state.menu.length;
  const vegItems = state.menu.filter((d) => d.isVeg).length;
  const nonVegItems = totalItems - vegItems;
  const apsItems = state.menu.filter((d) => d.isAPS || d.name.includes("Surmai") || d.name.includes("Pomfret") || d.name.includes("Bangda")).length;

  const kpiTotal = document.getElementById("menuKpiTotal");
  if (kpiTotal) kpiTotal.textContent = totalItems;
  const kpiVeg = document.getElementById("menuKpiVeg");
  if (kpiVeg) kpiVeg.textContent = `${vegItems} Dishes`;
  const kpiNonVeg = document.getElementById("menuKpiNonVeg");
  if (kpiNonVeg) kpiNonVeg.textContent = `${nonVegItems} Dishes`;
  const kpiAps = document.getElementById("menuKpiAps");
  if (kpiAps) kpiAps.textContent = `${apsItems} Fresh`;
  const catAll = document.getElementById("catCountAll");
  if (catAll) catAll.textContent = totalItems;
  const cAll = document.getElementById("cuisineCountAll");
  if (cAll) cAll.textContent = totalItems;
  const cMh = document.getElementById("cuisineCountMh");
  if (cMh) cMh.textContent = state.menu.filter((d) => (d.cuisine || "Maharashtrian") === "Maharashtrian").length;
  const cPj = document.getElementById("cuisineCountPj");
  if (cPj) cPj.textContent = state.menu.filter((d) => d.cuisine === "Punjabi").length;
  const cCh = document.getElementById("cuisineCountCh");
  if (cCh) cCh.textContent = state.menu.filter((d) => d.cuisine === "Chinese").length;
  const seasonalList = state.menu.filter((d) => d.isSeasonal || /seasonal/i.test(d.name || ""));
  const cSeas = document.getElementById("cuisineCountSeasonal");
  if (cSeas) cSeas.textContent = seasonalList.length;
  const hasExplicitAddons = state.menu.some((m) => m && m.isAddon === true);
  const addonsList = state.menu.filter((d) => isMenuDishEffectiveAddon(d, hasExplicitAddons));
  const cAddons = document.getElementById("cuisineCountAddons");
  if (cAddons) cAddons.textContent = addonsList.length;

  const inStockCnt = state.menu.filter((d) => Boolean(d.inStock && Number(d.price) > 0)).length;
  const outStockCnt = state.menu.length - inStockCnt;
  const sAll = document.getElementById("stockCountAll");
  if (sAll) sAll.textContent = state.menu.length;
  const sIn = document.getElementById("stockCountIn");
  if (sIn) sIn.textContent = inStockCnt;
  const sOut = document.getElementById("stockCountOut");
  if (sOut) sOut.textContent = outStockCnt;

  const seasGrid = document.getElementById("seasonalDishesGrid");
  const addonMasterBtn = document.getElementById("btnToggleDishAddonsMaster");
  if (addonMasterBtn) {
    const on = state.config?.enableDishAddons !== false;
    addonMasterBtn.textContent = on ? "✨ Add-Ons: ON" : "✨ Add-Ons: OFF";
    addonMasterBtn.style.background = on ? "#ecfdf5" : "#fef2f2";
    addonMasterBtn.style.color = on ? "#065f46" : "#991b1b";
    addonMasterBtn.style.borderColor = on ? "#86efac" : "#fecaca";
  }
  if (seasGrid) {
    seasGrid.innerHTML = seasonalList.length === 0
      ? `<div style="color:#92400e; font-size:0.82rem;">No seasonal dishes found.</div>`
      : seasonalList.map((d) => `
        <div style="background:#fff; border:1px solid #fcd34d; border-radius:10px; padding:10px 12px; display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <div style="min-width:0;">
            <strong style="font-size:0.84rem; color:#0f172a; display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${d.isVeg ? "🟢" : "🔴"} ${escapeHtml(d.name)}</strong>
            <span style="font-size:0.75rem; font-weight:700; color:${d.inStock ? "#15803d" : "#dc2626"};">₹${Number(d.price || 0)} • ${d.inStock ? "In Stock" : "Sold Out"}</span>
          </div>
          <div style="display:flex; gap:5px; flex-shrink:0;">
            <button type="button" class="btn-tbl-action" onclick="toggleDishStock('${d.id}', ${!d.inStock})">${d.inStock ? "⏸️ Off" : "✅ On"}</button>
            <button type="button" class="btn-tbl-action" onclick="openEditDishModal('${d.id}')">✏️</button>
          </div>
        </div>
      `).join("");
  }

  renderAdminMenuFilterPills();

  let filtered = state.menu;

  // Filter by Cuisine, Seasonal, or Add-Ons
  if (state.menuCuisine === "Seasonal") {
    filtered = filtered.filter((d) => d.isSeasonal || /seasonal/i.test(d.name || ""));
  } else if (state.menuCuisine === "Addons") {
    filtered = filtered.filter((d) => isMenuDishEffectiveAddon(d, hasExplicitAddons));
  } else if (state.menuCuisine && state.menuCuisine !== "ALL") {
    filtered = filtered.filter((d) => (d.cuisine || "Maharashtrian") === state.menuCuisine);
  }

  // Filter by Category / Sub-Category
  if (state.menuCategory && state.menuCategory !== "ALL") {
    const field = state.menuCuisine === "ALL" || state.menuCuisine === "Seasonal" || state.menuCuisine === "Addons" ? "category" : "subCategory";
    filtered = filtered.filter((d) => ((d[field] || d.category) || "").toLowerCase() === state.menuCategory.toLowerCase());
  }

  // Filter by In Stock / Out of Stock
  if (state.menuStockFilter === "IN") {
    filtered = filtered.filter((d) => Boolean(d.inStock && Number(d.price) > 0));
  } else if (state.menuStockFilter === "OUT") {
    filtered = filtered.filter((d) => !(d.inStock && Number(d.price) > 0));
  }

  // Filter by Search Query
  if (state.dishSearchQuery) {
    const q = state.dishSearchQuery;
    filtered = filtered.filter((d) =>
      (d.name && d.name.toLowerCase().includes(q)) ||
      (d.marathi && d.marathi.toLowerCase().includes(q)) ||
      (d.id && d.id.toLowerCase().includes(q)) ||
      (d.description && d.description.toLowerCase().includes(q))
    );
  }

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:32px; color:#64748b;">No dishes found matching your selection.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((dish) => {
    const recItems = (state.dishRecipes && state.dishRecipes[dish.id]) || [];
    const recBadges = recItems.length > 0
      ? recItems.map((r) => {
          const ing = (state.inventoryIngredients || []).find((x) => x.id === r.ingredientId);
          const isLow = ing && (ing.isOutOfStock || ing.isLowStock);
          return `<span style="display:inline-block; background:${isLow ? "#fef2f2" : "#f0fdf4"}; border:1px solid ${isLow ? "#fca5a5" : "#bbf7d0"}; color:${isLow ? "#991b1b" : "#166534"}; border-radius:5px; padding:1px 6px; margin:1px; font-size:0.71rem; font-weight:700;">${r.quantity} ${esc(r.unit)} ${esc(r.ingredientName)}</span>`;
        }).join("")
      : `<span style="font-size:0.72rem; color:#94a3b8;">Not mapped</span>`;

    return `
    <tr>
      <td><strong style="font-size:0.82rem; color:#475569;">${dish.id}</strong></td>
      <td>
        <span style="font-weight:700; color:#0f172a; display:flex; align-items:center; gap:8px;">
          ${dish.imageUrl ? `<img src="${escapeHtml(dish.imageUrl)}" alt="" style="width:36px; height:36px; border-radius:6px; object-fit:cover; border:1px solid #e2e8f0;" onerror="this.style.display='none'" />` : ""}
          <span>${dish.isVeg ? "🟢" : "🔴"} ${escapeHtml(dish.name)}</span>
          ${dish.badge ? `<span style="font-size:0.68rem; background:#fef3c7; color:#92400e; padding:1px 6px; border-radius:4px; font-weight:700;">${escapeHtml(dish.badge)}</span>` : ""}
        </span>
        <span style="font-size:0.75rem; color:#64748b; display:block; margin-top:1px;">${escapeHtml(dish.marathi || "")}</span>
        <div style="font-size:0.75rem; color:#475569; margin-top:4px; max-width:300px; line-height:1.35; background:#f8fafc; padding:4px 8px; border-radius:4px; border:1px solid #f1f5f9;">
          ${escapeHtml(dish.description || "No description set")}
        </div>
      </td>
      <td>
        <span style="font-size:0.74rem; font-weight:800; color:#065f46; display:block;">${escapeHtml(dish.cuisine || "Maharashtrian")}</span>
        <span style="font-size:0.74rem; font-weight:600; background:#f1f5f9; padding:2px 7px; border-radius:4px; white-space:nowrap; display:inline-block; margin-top:2px;">${escapeHtml(dish.subCategory || dish.category)}</span>
      </td>
      <td>
        <span style="font-size:0.78rem; font-weight:700; background:#e0f2fe; color:#0369a1; padding:3px 8px; border-radius:6px; display:inline-block; white-space:nowrap;">
          🥄 ${escapeHtml(dish.quantity || "1 Portion")}
        </span>
      </td>
      <td>
        <div style="display:flex; flex-wrap:wrap; gap:2px; max-width:240px;">${recBadges}</div>
      </td>
      <td><strong style="font-size:0.95rem; color:#0f172a; font-variant-numeric:tabular-nums;">₹${dish.price}</strong></td>
      <td>
        <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;">
          <input type="checkbox" ${dish.inStock ? "checked" : ""} onchange="toggleDishStock('${dish.id}', this.checked)" />
          <span style="font-size:0.8rem; font-weight:700; color:${dish.inStock ? '#065f46' : '#991b1b'};">
            ${dish.inStock ? "🟢 In Stock" : "🔴 Sold Out"}
          </span>
        </label>
        <label class="admin-only-el" style="display:flex; align-items:center; gap:5px; cursor:pointer; margin-top:5px;" title="Show under Add Extra / Sides in customer popup">
          <input type="checkbox" ${dish.isAddon ? "checked" : ""} onchange="toggleDishAddon('${dish.id}', this.checked)" style="accent-color:#d97706;" />
          <span style="font-size:0.72rem; font-weight:700; color:${dish.isAddon ? '#b45309' : '#64748b'};">
            ✨ Add-On
          </span>
        </label>
      </td>
      <td>
        <div style="display:flex; gap:6px;" class="admin-only-el">
          <button class="btn-tbl-action" onclick="openEditDishModal('${dish.id}')">✏️ Edit</button>
          <button class="btn-tbl-action" style="color:#ef4444;" onclick="deleteDish('${dish.id}')" title="Delete Dish">🗑️</button>
        </div>
        <span class="staff-only-el" style="display:none; font-size:0.72rem; color:#64748b;">Stock Only</span>
      </td>
    </tr>
  `;
  }).join("");
}

function isPiecesIngredientUnit(unit) {
  return /^(pcs|pc|pieces)$/i.test(String(unit || "").trim());
}

function syncRecipeQtyInputStep(selectEl, inputEl, ingsList) {
  if (!selectEl || !inputEl) return;
  const ing = (ingsList || []).find((i) => i.id === selectEl.value);
  const isPcs = isPiecesIngredientUnit(ing?.unit);
  inputEl.step = isPcs ? "1" : "0.01";
  inputEl.min = isPcs ? "1" : "0.01";
  if (isPcs && inputEl.value !== "") {
    const n = Number(inputEl.value);
    if (Number.isFinite(n) && n > 0) inputEl.value = String(Math.max(1, Math.round(n)));
  }
}

window.addDishModalRecipeRow = function (containerId, selectedIngId = "", qty = "") {
  const container = document.getElementById(containerId);
  if (!container) return;
  const ings = state.inventoryIngredients || [];
  const row = document.createElement("div");
  row.className = "dish-modal-recipe-row";
  row.style.cssText = "display:flex; gap:6px; align-items:center;";
  const options = ings.map((i) => `<option value="${esc(i.id)}" ${i.id === selectedIngId ? "selected" : ""}>${esc(i.name)} (${esc(i.unit)})</option>`).join("");
  row.innerHTML = `
    <select class="dm-ing-select" style="flex:2; padding:6px 8px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.78rem;">${options}</select>
    <input type="number" step="1" min="1" class="dm-qty-input" value="${qty}" placeholder="Qty (e.g. 2)" style="flex:1; padding:6px 8px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.78rem;" />
    <button type="button" onclick="this.parentElement.remove()" style="padding:5px 8px; border:1px solid #fca5a5; background:#fef2f2; color:#991b1b; border-radius:6px; cursor:pointer; font-size:0.75rem;">✕</button>
  `;
  const selEl = row.querySelector(".dm-ing-select");
  const inpEl = row.querySelector(".dm-qty-input");
  syncRecipeQtyInputStep(selEl, inpEl, ings);
  selEl.addEventListener("change", () => syncRecipeQtyInputStep(selEl, inpEl, ings));
  inpEl.addEventListener("blur", () => syncRecipeQtyInputStep(selEl, inpEl, ings));
  container.appendChild(row);
};

function collectDishModalRecipeItems(containerId) {
  const items = [];
  const ings = state.inventoryIngredients || [];
  document.querySelectorAll(`#${containerId} .dish-modal-recipe-row`).forEach((row) => {
    const ingredientId = row.querySelector(".dm-ing-select")?.value;
    let quantity = Number(row.querySelector(".dm-qty-input")?.value);
    const ing = ings.find((i) => i.id === ingredientId);
    if (isPiecesIngredientUnit(ing?.unit) && Number.isFinite(quantity) && quantity > 0) {
      quantity = Math.max(1, Math.round(quantity));
    }
    if (ingredientId && Number.isFinite(quantity) && quantity > 0) {
      items.push({ ingredientId, quantity });
    }
  });
  return items;
}

window.openCreateDishModal = function () {
  const cEl = document.getElementById("newDishCuisine");
  if (cEl) {
    const hasOpt = state.menuCuisine && state.menuCuisine !== "ALL" && Array.from(cEl.options).some((o) => o.value === state.menuCuisine);
    cEl.value = hasOpt ? state.menuCuisine : "Maharashtrian";
  }
  populateDishSubCatOptions("newDishCuisine", "newDishSubCategory");
  const box = document.getElementById("newDishRecipeRows");
  if (box) box.innerHTML = "";
  document.getElementById("createDishModal")?.classList.remove("hidden");
};

window.closeCreateDishModal = function () {
  document.getElementById("createDishModal")?.classList.add("hidden");
};

window.openEditDishModal = function (dishId) {
  const dish = state.menu.find((m) => m.id === dishId);
  if (!dish) return;

  document.getElementById("editDishId").value = dish.id;
  document.getElementById("editDishName").value = dish.name || "";
  document.getElementById("editDishMarathi").value = dish.marathi || "";
  document.getElementById("editDishCategory").value = dish.category || "Thalis";
  const editC = document.getElementById("editDishCuisine");
  if (editC) editC.value = dish.cuisine || "Maharashtrian";
  populateDishSubCatOptions("editDishCuisine", "editDishSubCategory", dish.subCategory || "");
  const priceInputEl = document.getElementById("editDishPrice");
  const stockSelectEl = document.getElementById("editDishInStock");
  const origWasZero = Number(dish.price || 0) <= 0;
  priceInputEl.value = dish.price || 0;
  stockSelectEl.value = (dish.inStock !== false && !origWasZero) ? "true" : "false";
  priceInputEl.oninput = function () {
    const val = Number(priceInputEl.value || 0);
    if (val <= 0) {
      stockSelectEl.value = "false";
    } else if (origWasZero) {
      stockSelectEl.value = "true";
    }
  };
  document.getElementById("editDishQuantity").value = dish.quantity || "1 Thali (Serves 1)";
  document.getElementById("editDishDescription").value = dish.description || "";
  document.getElementById("editDishVeg").value = dish.isVeg ? "true" : "false";
  document.getElementById("editDishBadge").value = dish.badge || "";
  const isAddonEl = document.getElementById("editDishIsAddon");
  if (isAddonEl) isAddonEl.checked = Boolean(dish.isAddon);
  const imgUrlEl = document.getElementById("editDishImageUrl");
  if (imgUrlEl) imgUrlEl.value = dish.imageUrl || "";
  const fileEl = document.getElementById("editDishPhotoFile");
  if (fileEl) fileEl.value = "";

  const recBox = document.getElementById("editDishRecipeRows");
  if (recBox) {
    recBox.innerHTML = "";
    const existingRec = (state.dishRecipes && state.dishRecipes[dish.id]) || [];
    for (const r of existingRec) {
      addDishModalRecipeRow("editDishRecipeRows", r.ingredientId, r.quantity);
    }
  }

  document.getElementById("editDishModal")?.classList.remove("hidden");
};

async function uploadDishPhotoIfSelected(fileInputId, itemId = "") {
  const fileEl = document.getElementById(fileInputId);
  const file = fileEl && fileEl.files && fileEl.files[0];
  if (!file) return null;
  const fd = new FormData();
  fd.append("photo", file);
  if (itemId) fd.append("itemId", itemId);
  const res = await fetch("/api/menu/upload-photo", { method: "POST", body: fd });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || "Photo upload failed");
  }
  return data.imageUrl;
}

window.closeEditDishModal = function () {
  document.getElementById("editDishModal")?.classList.add("hidden");
};

window.handleEditDishSubmit = async function (e) {
  e.preventDefault();
  const dishId = document.getElementById("editDishId").value;
  const name = document.getElementById("editDishName").value.trim();
  const marathi = document.getElementById("editDishMarathi").value.trim();
  const category = document.getElementById("editDishCategory").value;
  const cuisine = document.getElementById("editDishCuisine")?.value || "Maharashtrian";
  const subCategory = document.getElementById("editDishSubCategory")?.value || "";
  const price = Number(document.getElementById("editDishPrice").value);
  const quantity = document.getElementById("editDishQuantity").value.trim();
  const description = document.getElementById("editDishDescription").value.trim();
  const isVeg = document.getElementById("editDishVeg").value === "true";
  const badge = document.getElementById("editDishBadge").value.trim();
  const isAddon = Boolean(document.getElementById("editDishIsAddon")?.checked);
  const origDish = state.menu.find((m) => m.id === dishId);
  const origPrice = Number(origDish?.price || 0);
  const rawInStock = document.getElementById("editDishInStock").value === "true";
  const inStock = price <= 0 ? false : (origPrice <= 0 && price > 0 ? true : rawInStock);
  let imageUrl = document.getElementById("editDishImageUrl")?.value.trim() || "";

  try {
    const uploadedUrl = await uploadDishPhotoIfSelected("editDishPhotoFile", dishId);
    if (uploadedUrl) imageUrl = uploadedUrl;
    const recipeItems = collectDishModalRecipeItems("editDishRecipeRows");

    const res = await fetch(`/api/menu/${dishId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, marathi, category, cuisine, subCategory, price, quantity, description, isVeg, badge, inStock, isAddon, imageUrl, recipeItems })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closeEditDishModal();
      await fetchBootstrap();
      renderMenuControl();
      alert(`✅ Dish '${name}' updated successfully!`);
    } else {
      alert(`⚠️ Could not update dish: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error updating dish: " + err.message);
  }
};

window.handleCreateDishSubmit = async function (e) {
  e.preventDefault();
  const name = document.getElementById("newDishName").value.trim();
  const marathi = document.getElementById("newDishMarathi").value.trim();
  const category = document.getElementById("newDishCategory").value;
  const cuisine = document.getElementById("newDishCuisine")?.value || "Maharashtrian";
  const subCategory = document.getElementById("newDishSubCategory")?.value || "";
  const price = Number(document.getElementById("newDishPrice").value);
  const quantity = document.getElementById("newDishQuantity") ? document.getElementById("newDishQuantity").value.trim() : "1 Portion";
  const isVeg = document.getElementById("newDishVeg").value === "true";
  const badge = document.getElementById("newDishBadge").value.trim();
  const isAddon = Boolean(document.getElementById("newDishIsAddon")?.checked);
  const description = document.getElementById("newDishDesc").value.trim();
  let imageUrl = document.getElementById("newDishImageUrl")?.value.trim() || "";

  try {
    const uploadedUrl = await uploadDishPhotoIfSelected("newDishPhotoFile", "");
    if (uploadedUrl) imageUrl = uploadedUrl;
    const recipeItems = collectDishModalRecipeItems("newDishRecipeRows");

    const res = await fetch("/api/menu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, marathi, category, cuisine, subCategory, price, quantity, isVeg, badge, isAddon, description, imageUrl, recipeItems })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closeCreateDishModal();
      await fetchBootstrap();
      renderMenuControl();
      alert(`✅ Dish '${name}' added to menu!`);
    } else {
      alert(`⚠️ Could not add dish: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error adding dish: " + err.message);
  }
};

window.deleteDish = async function (dishId) {
  if (!(await appConfirm(`Are you sure you want to delete dish ${dishId} from the menu?`, { title: "🗑️ Delete Dish?", okText: "Delete Dish" }))) return;

  try {
    const res = await fetch(`/api/menu/${dishId}`, { method: "DELETE" });
    const data = await res.json();
    if (res.ok && data.ok) {
      await fetchBootstrap();
      renderMenuControl();
      alert(`✅ Dish ${dishId} deleted from menu.`);
    } else {
      alert(`⚠️ Could not delete dish: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error deleting dish: " + err.message);
  }
};

window.exportMenuExcel = function () {
  const token = sessionStorage.getItem("gc_owner_token") || "";
  window.location.href = `/api/menu/export-excel?token=${encodeURIComponent(token)}`;
};

window.toggleDishStock = async function (dishId, inStock) {
  try {
    const res = await fetch(`/api/menu/${dishId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ inStock })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert("⚠️ " + (data.error || "Could not update dish stock."));
    }
    await fetchBootstrap(true);
    renderMenuControl();
  } catch (err) {
    alert("Error updating dish stock: " + err.message);
  }
};

window.toggleDishAddon = async function (dishId, isAddon) {
  try {
    const res = await fetch(`/api/menu/${dishId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isAddon })
    });
    if (res.ok) {
      await fetchBootstrap(true);
      renderMenuControl();
    }
  } catch (err) {
    alert("Error updating dish add-on setting: " + err.message);
  }
};

window.toggleDishAddonsMaster = async function () {
  const next = state.config?.enableDishAddons === false;
  try {
    const res = await fetch("/api/menu/addons-config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enableDishAddons: next })
    });
    if (res.ok) {
      await fetchBootstrap(true);
      renderMenuControl();
    }
  } catch (err) {
    alert("Error updating Add-Ons setting: " + err.message);
  }
};

window.promptEditDishPrice = async function (dishId, currentPrice) {
  const newPrice = prompt(`Enter new selling price for item ${dishId} (Current: ₹${currentPrice}):`, currentPrice);
  if (!newPrice || isNaN(Number(newPrice))) return;

  try {
    const res = await fetch(`/api/menu/${dishId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ price: Number(newPrice) })
    });
    if (res.ok) {
      await fetchBootstrap();
      renderMenuControl();
    }
  } catch (err) {
    alert("Error updating price: " + err.message);
  }
};

window.updateItemPrice = async function (dishId, inputElementId) {
  const input = document.getElementById(inputElementId);
  const price = Number(input?.value);
  if (!price || isNaN(price)) {
    alert("Please enter a valid price!");
    return;
  }

  try {
    const res = await fetch(`/api/menu/${dishId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ price })
    });
    if (res.ok) {
      alert(`✅ Updated daily price for ${dishId} to ₹${price}! WhatsApp bot & customer cart updated.`);
      await fetchBootstrap();
    }
  } catch (err) {
    alert("Error saving daily price: " + err.message);
  }
};

// ================= 8. MODULE 5: CUSTOMER CRM (FULL CRUD) =================

state.customerSegment = "ALL";

window.setCustomerSegment = function (segment) {
  state.customerSegment = segment;
  document.querySelectorAll("#custSegmentPills .filter-pill").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-cust-filter") === segment);
  });
  renderCustomersTable();
};

async function loadCustomers() {
  try {
    const res = await fetch("/api/customers");
    const data = await res.json();
    if (res.ok && data.ok) {
      state.customers = data.customers || [];

      // Calculate Customer KPI Chips
      const totalCust = state.customers.length;
      const vipCust = state.customers.filter((c) => (c.tag && c.tag.includes("VIP")) || (c.totalOrders >= 3)).length;
      const repeatCust = state.customers.filter((c) => (c.totalOrders || 0) >= 2).length;
      const totalLtv = state.customers.reduce((sum, c) => sum + (c.totalSpend || 0), 0);

      const kpiTotal = document.getElementById("custKpiTotal");
      if (kpiTotal) kpiTotal.textContent = totalCust;
      const kpiVip = document.getElementById("custKpiVip");
      if (kpiVip) kpiVip.textContent = `${vipCust} VIPs`;
      const kpiLtv = document.getElementById("custKpiLtv");
      if (kpiLtv) kpiLtv.textContent = `₹${totalLtv.toLocaleString("en-IN")}`;
      if (!state.waStats) {
        loadChatThreads(true);
      } else {
        const custSent = document.getElementById("custKpiWaSent");
        const custToday = document.getElementById("custKpiWaToday");
        if (custSent) custSent.textContent = Number(state.waStats.totalSent || 0).toLocaleString("en-IN");
        if (custToday) custToday.textContent = `Today: ${Number(state.waStats.todaySent || 0).toLocaleString("en-IN")} sent`;
      }

      const countAll = document.getElementById("custCountAll");
      if (countAll) countAll.textContent = totalCust;
      const countVip = document.getElementById("custCountVip");
      if (countVip) countVip.textContent = vipCust;
      const countRepeat = document.getElementById("custCountRepeat");
      if (countRepeat) countRepeat.textContent = repeatCust;

      renderCustomersTable();
    }
  } catch (err) {
    console.error("Failed to load customers:", err);
  }
}

function renderCustomersTable() {
  const tbody = document.getElementById("customersTableBody");
  if (!tbody) return;

  let filtered = state.customers;

  // Segment Filtering
  if (state.customerSegment === "VIP") {
    filtered = filtered.filter((c) => (c.tag && c.tag.includes("VIP")) || (c.totalOrders >= 3));
  } else if (state.customerSegment === "REPEAT") {
    filtered = filtered.filter((c) => (c.totalOrders || 0) >= 2);
  } else if (state.customerSegment === "POWAI") {
    filtered = filtered.filter((c) => {
      const text = `${c.address} ${c.landmark} ${c.areaName}`.toLowerCase();
      return text.includes("powai") || text.includes("chandivali") || text.includes("nahar") || text.includes("hiranandani");
    });
  } else if (state.customerSegment === "EXTENDED") {
    filtered = filtered.filter((c) => {
      const text = `${c.address} ${c.landmark} ${c.areaName}`.toLowerCase();
      return text.includes("thane") || text.includes("vikhroli") || text.includes("andheri") || text.includes("ghatkopar") || text.includes("dadar") || text.includes("bandra");
    });
  }

  // Search Query Filtering
  if (state.customerSearchQuery) {
    const q = state.customerSearchQuery;
    filtered = filtered.filter((c) =>
      c.name.toLowerCase().includes(q) ||
      c.phone.includes(q) ||
      (c.address && c.address.toLowerCase().includes(q)) ||
      (c.landmark && c.landmark.toLowerCase().includes(q))
    );
  }

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:32px; color:#64748b;">No customers found in this segment.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((c) => {
    let tagClass = "regular";
    if (c.tag?.includes("VIP")) tagClass = "vip";
    else if (c.tag?.includes("Lead")) tagClass = "lead";

    return `
      <tr>
        <td>
          <span style="font-weight:700; color:#0f172a; display:block;">${escapeHtml(c.name)}</span>
          <span style="font-size:0.75rem; color:#047857; font-weight:700;">📞 ${escapeHtml(c.phone)}</span>
        </td>
        <td>
          <span style="font-size:0.85rem; font-weight:800; color:#0f172a;">${c.totalOrders || 0}</span>
          <span style="font-size:0.75rem; color:#64748b;">orders</span>
        </td>
        <td class="admin-only-el">
          <strong style="color:#064e3b; font-size:0.95rem; font-variant-numeric:tabular-nums;">${
            c.totalSpend !== null && c.totalSpend !== undefined ? `₹${Number(c.totalSpend).toLocaleString("en-IN")}` : "—"
          }</strong>
        </td>
        <td>
          <span style="font-size:0.82rem; color:#334155; display:block; font-weight:500;">${escapeHtml(c.address || "No address saved")}</span>
          ${c.landmark ? `<span style="font-size:0.72rem; color:#64748b;">Near: ${escapeHtml(c.landmark)}</span>` : ""}
        </td>
        <td>
          <span class="cust-tag-badge ${tagClass}">${escapeHtml(c.tag || "Regular")}</span>
        </td>
        <td>
          <div style="display:flex; gap:6px;">
            <button class="btn-tbl-action" onclick="messageCustomerWhatsApp('${c.phone}')" title="Message on WhatsApp">💬 Chat</button>
            <button class="btn-tbl-action" onclick="openEditCustomerModal('${c.phone}')" title="Edit Profile">✏️</button>
            <button class="btn-tbl-action admin-only-el" style="color:#ef4444;" onclick="deleteCustomer('${c.phone}')" title="Delete Customer">🗑️</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

window.filterCustomersTable = function (query) {
  state.customerSearchQuery = (query || "").trim().toLowerCase();
  renderCustomersTable();
};

window.openCreateCustomerModal = function () {
  document.getElementById("createCustomerModal")?.classList.remove("hidden");
  setTimeout(() => document.getElementById("newCustName")?.focus(), 40);
};

window.closeCreateCustomerModal = function () {
  document.getElementById("createCustomerModal")?.classList.add("hidden");
};

window.openEditCustomerModal = function (phone) {
  const cust = state.customers.find((c) => c.phone === phone);
  if (!cust) return;

  document.getElementById("editCustPhoneKey").value = cust.phone;
  document.getElementById("editCustName").value = cust.name || "";
  document.getElementById("editCustPhone").value = cust.phone || "";
  document.getElementById("editCustAddress").value = cust.address || "";
  document.getElementById("editCustLandmark").value = cust.landmark || "";
  document.getElementById("editCustTag").value = cust.tag || "Regular";

  document.getElementById("editCustomerModal")?.classList.remove("hidden");
};

window.closeEditCustomerModal = function () {
  document.getElementById("editCustomerModal")?.classList.add("hidden");
};

window.handleEditCustomerSubmit = async function (e) {
  e.preventDefault();
  const phone = document.getElementById("editCustPhoneKey").value;
  const name = document.getElementById("editCustName").value.trim();
  const address = document.getElementById("editCustAddress").value.trim();
  const landmark = document.getElementById("editCustLandmark").value.trim();
  const tag = document.getElementById("editCustTag").value;

  try {
    const res = await fetch(`/api/customers/${phone}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, address, landmark, tag })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closeEditCustomerModal();
      await loadCustomers();
      alert(`✅ Customer profile '${name}' updated!`);
    } else {
      alert(`⚠️ Could not update customer: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error updating customer: " + err.message);
  }
};

window.handleCreateCustomerSubmit = async function (e) {
  e.preventDefault();
  const name = document.getElementById("newCustName").value.trim();
  const phone = document.getElementById("newCustPhone").value.trim();
  const address = document.getElementById("newCustAddress").value.trim();
  const landmark = document.getElementById("newCustLandmark").value.trim();
  const tag = document.getElementById("newCustTag").value;

  try {
    const res = await fetch("/api/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, phone, address, landmark, tag })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closeCreateCustomerModal();
      await loadCustomers();
      alert(`✅ Customer '${name}' saved!`);
    } else {
      alert(`⚠️ Could not save customer: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error creating customer: " + err.message);
  }
};

window.deleteCustomer = async function (phone) {
  if (!(await appConfirm(`Are you sure you want to delete customer ${phone}?`, { title: "🗑️ Delete Customer?", okText: "Delete" }))) return;

  try {
    const res = await fetch(`/api/customers/${phone}`, { method: "DELETE" });
    if (res.ok) {
      await loadCustomers();
      alert("✅ Customer deleted.");
    }
  } catch (err) {
    alert("Error deleting customer: " + err.message);
  }
};

window.messageCustomerWhatsApp = function (phone) {
  switchTab("chat");
  const thread = state.chatThreads.find((t) => t.phone === phone || t.phone.endsWith(phone.slice(-10)));
  if (thread) {
    selectChatThread(thread.phone);
  } else {
    openNewChatModal();
    document.getElementById("newChatPhone").value = phone;
  }
};

// ================= 9. MODULE 6: DELIVERY ZONES & SLABS (FULL CRUD) =================

async function loadDeliveryZones() {
  try {
    const res = await fetch("/api/delivery-areas");
    const data = await res.json();
    if (res.ok && data.ok) {
      state.deliveryAreas = data.areas || [];
      const freeThresh = data.freeThreshold !== undefined ? data.freeThreshold : 499;
      const freeEnabled = data.freeDeliveryEnabled !== false;
      const freeMaxKm = data.freeDeliveryMaxKm || 6;
      const packCharge = data.packingCharge !== undefined ? data.packingCharge : 20;
      const packEnabled = data.packingChargeEnabled !== false;
      const gstEnabled = !!data.gstEnabled;
      const gstRate = data.gstRate !== undefined ? data.gstRate : 5;
      const gstType = data.gstType || "EXCLUSIVE";
      const gstNumber = data.gstNumber || "27AABCG4821M1Z5";

      const freeToggle = document.getElementById("policyFreeDeliveryToggle");
      if (freeToggle) freeToggle.checked = freeEnabled;
      const freeInput = document.getElementById("globalFreeThreshold");
      if (freeInput) freeInput.value = freeThresh;
      const freeMaxKmInput = document.getElementById("policyFreeMaxKm");
      if (freeMaxKmInput) freeMaxKmInput.value = freeMaxKm;

      const packToggle = document.getElementById("policyPackingToggle");
      if (packToggle) packToggle.checked = packEnabled;
      const packInput = document.getElementById("globalPackingCharge");
      if (packInput) packInput.value = packCharge;

      const gstToggle = document.getElementById("policyGstToggle");
      if (gstToggle) gstToggle.checked = gstEnabled;
      const gstRateInput = document.getElementById("policyGstRate");
      if (gstRateInput) gstRateInput.value = gstRate;
      const gstTypeInput = document.getElementById("policyGstType");
      if (gstTypeInput) gstTypeInput.value = gstType;
      const gstNumInput = document.getElementById("policyGstNumber");
      if (gstNumInput) gstNumInput.value = gstNumber;

      const upiIdInput = document.getElementById("cfgMerchantUpiId");
      if (upiIdInput) upiIdInput.value = data.merchantUpiId || state.config?.merchantUpiId || "paytmqr6vnxny@ptys";
      const upiPayeeInput = document.getElementById("cfgMerchantPayeeName");
      if (upiPayeeInput) upiPayeeInput.value = data.merchantPayeeName || state.config?.merchantPayeeName || "Gaav Curry Chandivali";
      const payModeSelect = document.getElementById("cfgPaymentMode");
      if (payModeSelect) payModeSelect.value = data.paymentMode || state.config?.paymentMode || "AUTO";
      const cfEnabledEl = document.getElementById("cfgCashfreeEnabled");
      if (cfEnabledEl) cfEnabledEl.checked = state.config?.cashfreeEnabled !== false;
      const cfAppIdEl = document.getElementById("cfgCashfreeAppId");
      if (cfAppIdEl) cfAppIdEl.value = state.config?.cashfreeAppId || "";
      const cfEnvEl = document.getElementById("cfgCashfreeEnv");
      if (cfEnvEl) cfEnvEl.value = state.config?.cashfreeEnv || "production";
      const cfSecEl = document.getElementById("cfgCashfreeSecretKey");
      if (cfSecEl) {
        cfSecEl.value = "";
        cfSecEl.placeholder = state.config?.hasCashfreeSecret
          ? "•••••••• (Saved! Leave blank to keep existing key)"
          : "Cashfree Secret Key";
      }
      const cfBadge = document.getElementById("cashfreeAdminStatusBadge");
      if (cfBadge) {
        const active = !!state.config?.cashfreeActive;
        const envLabel = (state.config?.cashfreeEnv || "production").toUpperCase();
        cfBadge.textContent = active ? `✅ Active (${envLabel})` : "⚠️ Not Configured";
        cfBadge.style.background = active ? "#dcfce7" : "#fef3c7";
        cfBadge.style.color = active ? "#166534" : "#92400e";
      }
      const cfWhEl = document.getElementById("cashfreeWebhookUrlText");
      if (cfWhEl) {
        cfWhEl.textContent = `${window.location.origin}/api/webhooks/cashfree`;
      }

      const rzpKeyEl = document.getElementById("cfgRazorpayKeyId");
      if (rzpKeyEl) rzpKeyEl.value = state.config?.razorpayKeyId || "";
      const rzpSecEl = document.getElementById("cfgRazorpayKeySecret");
      if (rzpSecEl) {
        rzpSecEl.value = "";
        rzpSecEl.placeholder = state.config?.hasRazorpaySecret
          ? "•••••••• (Saved! Leave blank to keep)"
          : "Razorpay Key Secret";
      }
      const rzpWhEl = document.getElementById("cfgRazorpayWebhookSecret");
      if (rzpWhEl) {
        rzpWhEl.value = "";
        rzpWhEl.placeholder = state.config?.hasRazorpayWebhookSecret
          ? "•••••••• (Saved! Leave blank to keep)"
          : "Razorpay Webhook Secret (optional)";
      }

      const kpiCount = document.getElementById("zonesKpiCount");
      if (kpiCount) kpiCount.textContent = `${state.deliveryAreas.length} Areas`;
      const kpiFree = document.getElementById("zonesKpiFree");
      if (kpiFree) kpiFree.textContent = freeEnabled ? `₹${freeThresh}` : "Disabled";
      const kpiFreeSub = document.getElementById("zonesKpiFreeSub");
      if (kpiFreeSub) kpiFreeSub.textContent = freeEnabled ? `Zero delivery on cart ≥ ₹${freeThresh}` : "Standard distance fee on all orders";

      const kpiPack = document.getElementById("zonesKpiPack");
      if (kpiPack) kpiPack.textContent = packEnabled ? `₹${packCharge}` : "FREE (₹0)";
      const kpiPackSub = document.getElementById("zonesKpiPackSub");
      if (kpiPackSub) kpiPackSub.textContent = packEnabled ? "Food-grade tamper-proof boxes" : "Packing fee waived";

      const kpiGst = document.getElementById("zonesKpiGst");
      if (kpiGst) kpiGst.textContent = gstEnabled ? `${gstRate}% (${gstType === "EXCLUSIVE" ? "Excl." : "Incl."})` : "Disabled";
      const kpiGstSub = document.getElementById("zonesKpiGstSub");
      if (kpiGstSub) kpiGstSub.textContent = gstEnabled ? `GSTIN: ${gstNumber}` : "Exempt / Zero Tax";

      if (typeof window.handlePolicyToggleChange === "function") {
        window.handlePolicyToggleChange();
      }
      renderDeliveryZonesTable();
      setTimeout(() => {
        init40kmDeliveryMap();
      }, 80);
    }
  } catch (err) {
    console.error("Failed to load delivery zones:", err);
  }
}

window.handlePolicyToggleChange = function () {
  const freeEnabled = document.getElementById("policyFreeDeliveryToggle")?.checked ?? true;
  const freeSettings = document.getElementById("policyFreeDeliverySettings");
  const freeDisabledMsg = document.getElementById("policyFreeDisabledMsg");
  if (freeSettings) freeSettings.style.opacity = freeEnabled ? "1" : "0.4";
  if (freeSettings) freeSettings.style.pointerEvents = freeEnabled ? "auto" : "none";
  if (freeDisabledMsg) freeDisabledMsg.style.display = freeEnabled ? "none" : "block";

  const packEnabled = document.getElementById("policyPackingToggle")?.checked ?? true;
  const packSettings = document.getElementById("policyPackingSettings");
  const packDisabledMsg = document.getElementById("policyPackingDisabledMsg");
  if (packSettings) packSettings.style.opacity = packEnabled ? "1" : "0.4";
  if (packSettings) packSettings.style.pointerEvents = packEnabled ? "auto" : "none";
  if (packDisabledMsg) packDisabledMsg.style.display = packEnabled ? "none" : "block";

  const gstEnabled = document.getElementById("policyGstToggle")?.checked ?? false;
  const gstSettings = document.getElementById("policyGstSettings");
  const gstDisabledMsg = document.getElementById("policyGstDisabledMsg");
  if (gstSettings) gstSettings.style.display = gstEnabled ? "flex" : "none";
  if (gstDisabledMsg) gstDisabledMsg.style.display = gstEnabled ? "none" : "block";

  window.updatePolicyBillPreview();
};

window.updatePolicyBillPreview = function () {
  const sampleSubtotal = 400; // Sample cart of ₹400
  const sampleKm = 2.5; // Powai is 2.5 km (base charge ₹35)

  const freeEnabled = document.getElementById("policyFreeDeliveryToggle")?.checked ?? true;
  const rawFreeThresh = document.getElementById("globalFreeThreshold")?.value;
  const freeThreshold = (rawFreeThresh !== undefined && rawFreeThresh !== "" && Number.isFinite(Number(rawFreeThresh))) ? Number(rawFreeThresh) : 499;
  const rawFreeMaxKm = document.getElementById("policyFreeMaxKm")?.value;
  const freeMaxKm = (rawFreeMaxKm !== undefined && rawFreeMaxKm !== "" && Number.isFinite(Number(rawFreeMaxKm))) ? Number(rawFreeMaxKm) : 6;

  const isFreeDelivery = freeEnabled && sampleKm <= freeMaxKm && sampleSubtotal >= freeThreshold;
  const deliveryFee = isFreeDelivery ? 0 : 35;

  const packEnabled = document.getElementById("policyPackingToggle")?.checked ?? true;
  const packCharge = packEnabled ? (Number(document.getElementById("globalPackingCharge")?.value) || 0) : 0;

  const gstEnabled = document.getElementById("policyGstToggle")?.checked ?? false;
  const rawGstRate = document.getElementById("policyGstRate")?.value;
  const gstRate = (rawGstRate !== undefined && rawGstRate !== "" && Number.isFinite(Number(rawGstRate))) ? Number(rawGstRate) : 5;
  const gstType = document.getElementById("policyGstType")?.value || "EXCLUSIVE";

  const taxableAmount = sampleSubtotal + packCharge;
  let gstAmount = 0;
  if (gstEnabled && gstRate > 0) {
    if (gstType === "EXCLUSIVE") {
      gstAmount = Math.round((taxableAmount * gstRate) / 100);
    } else {
      gstAmount = Math.round(taxableAmount - (taxableAmount / (1 + gstRate / 100)));
    }
  }

  const grandTotal = sampleSubtotal + deliveryFee + packCharge + (gstType === "EXCLUSIVE" ? gstAmount : 0);

  const delValEl = document.getElementById("previewDeliveryVal");
  if (delValEl) {
    delValEl.textContent = isFreeDelivery ? "FREE (₹0)" : `₹${deliveryFee}`;
    delValEl.style.color = isFreeDelivery ? "#059669" : "#0f172a";
  }

  const packValEl = document.getElementById("previewPackingVal");
  if (packValEl) {
    packValEl.textContent = packCharge > 0 ? `₹${packCharge}` : "FREE / Waived (₹0)";
    packValEl.style.color = packCharge === 0 ? "#059669" : "#0f172a";
  }

  const gstValEl = document.getElementById("previewGstVal");
  if (gstValEl) {
    if (!gstEnabled) {
      gstValEl.textContent = "Disabled (₹0)";
      gstValEl.style.color = "#64748b";
    } else {
      gstValEl.textContent = `₹${gstAmount} (${gstRate}% ${gstType === "INCLUSIVE" ? "incl." : "added"})`;
      gstValEl.style.color = "#0284c7";
    }
  }

  const grandTotalEl = document.getElementById("previewGrandTotalVal");
  if (grandTotalEl) grandTotalEl.textContent = `₹${grandTotal}`;
};

// ================= INTERACTIVE 40 KM MAP PICKER & GEOFENCE ELIGIBILITY ENGINE =================

const KITCHEN_HUB_COORDS = { lat: 19.1149, lng: 72.8935 };
// 10 km road distance corresponds to ~7.58 km aerial radius (with 1.32x Mumbai road winding factor)
const GEOFENCE_AERIAL_RADIUS_METERS = 7575;

let zonesLeafletMap = null;
let zonesCustomerMarker = null;
let zonesRouteLine = null;

let orderModalLeafletMap = null;
let orderModalCustomerMarker = null;
let orderModalRouteLine = null;
let orderLocDebounceTimer = null;

function init40kmDeliveryMap() {
  const mapEl = document.getElementById("deliveryGeofenceMap");
  if (!mapEl || typeof L === "undefined") return;

  if (zonesLeafletMap) {
    zonesLeafletMap.invalidateSize();
    return;
  }

  zonesLeafletMap = L.map("deliveryGeofenceMap", {
    center: [KITCHEN_HUB_COORDS.lat, KITCHEN_HUB_COORDS.lng],
    zoom: 12
  });

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: "© OpenStreetMap"
  }).addTo(zonesLeafletMap);

  // 10 km Delivery Geofence Circle
  L.circle([KITCHEN_HUB_COORDS.lat, KITCHEN_HUB_COORDS.lng], {
    radius: GEOFENCE_AERIAL_RADIUS_METERS,
    color: "#16a34a",
    weight: 2,
    fillColor: "#22c55e",
    fillOpacity: 0.12,
    dashArray: "6, 6"
  })
    .addTo(zonesLeafletMap)
    .bindPopup("<strong>🟢 10 km Eligible Delivery Zone</strong><br/>Orders inside this boundary are eligible for delivery.");

  // Kitchen Hub Marker
  const kitchenIcon = L.divIcon({
    className: "custom-kitchen-pin",
    html: `<div style="background:#064e3b; color:#fff; border:2px solid #fff; border-radius:999px; width:30px; height:30px; display:flex; align-items:center; justify-content:center; font-size:15px; box-shadow:0 2px 6px rgba(0,0,0,0.35);" title="Gaav Curry Chandivali Kitchen">🍛</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15]
  });

  L.marker([KITCHEN_HUB_COORDS.lat, KITCHEN_HUB_COORDS.lng], { icon: kitchenIcon })
    .addTo(zonesLeafletMap)
    .bindPopup("<strong>🍛 Gaav Curry Kitchen Hub</strong><br/>Chandivali, Powai, Mumbai - 400072");

  // Draggable Customer Pin
  zonesCustomerMarker = L.marker([19.1176, 72.9060], { draggable: true })
    .addTo(zonesLeafletMap)
    .bindPopup("📍 Customer Delivery Pin (Drag or click map)");

  zonesRouteLine = L.polyline(
    [
      [KITCHEN_HUB_COORDS.lat, KITCHEN_HUB_COORDS.lng],
      [19.1176, 72.9060]
    ],
    { color: "#16a34a", weight: 3, dashArray: "5, 6" }
  ).addTo(zonesLeafletMap);

  // Click anywhere on map to drop pin & check 40 km eligibility
  zonesLeafletMap.on("click", (e) => {
    const { lat, lng } = e.latlng;
    const inputEl = document.getElementById("borzoTestAddress");
    if (inputEl) inputEl.value = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    window.testBorzoFareEstimate({ lat, lng });
  });

  zonesCustomerMarker.on("dragend", () => {
    const pos = zonesCustomerMarker.getLatLng();
    const inputEl = document.getElementById("borzoTestAddress");
    if (inputEl) inputEl.value = `${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`;
    window.testBorzoFareEstimate({ lat: pos.lat, lng: pos.lng });
  });
}

function updateZonesMapVisual(lat, lng, eligible, popupHtml) {
  init40kmDeliveryMap();
  const coordBadge = document.getElementById("mapLiveCoordBadge");
  if (coordBadge && lat && lng) {
    coordBadge.textContent = `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`;
  }
  if (!zonesLeafletMap || !lat || !lng) return;

  const targetLatLng = [Number(lat), Number(lng)];
  if (zonesCustomerMarker) {
    zonesCustomerMarker.setLatLng(targetLatLng);
    if (popupHtml) {
      zonesCustomerMarker.bindPopup(popupHtml).openPopup();
    }
  }
  if (zonesRouteLine) {
    zonesRouteLine.setLatLngs([[KITCHEN_HUB_COORDS.lat, KITCHEN_HUB_COORDS.lng], targetLatLng]);
    zonesRouteLine.setStyle({
      color: eligible ? "#16a34a" : "#dc2626",
      weight: 3
    });
  }
  zonesLeafletMap.panTo(targetLatLng);
}

window.quickTestMapLocation = function (label, lat, lng) {
  const inputEl = document.getElementById("borzoTestAddress");
  if (inputEl) inputEl.value = `${label} (${lat}, ${lng})`;
  window.testBorzoFareEstimate({ lat, lng, label });
};

window.useLiveGpsFor40kmMap = function (mode = "zones") {
  if (!navigator.geolocation) {
    alert("⚠️ Geolocation is not supported by your browser. Please click on the map or paste a Google Maps link.");
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      if (mode === "order") {
        const addrEl = document.getElementById("newOrderCustAddress");
        const latEl = document.getElementById("newOrderCustLat");
        const lngEl = document.getElementById("newOrderCustLng");
        if (addrEl && !addrEl.value.trim()) {
          addrEl.value = `Live GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
        }
        if (latEl) latEl.value = lat;
        if (lngEl) lngEl.value = lng;
        window.checkOrderModalLocationEligibility({ lat, lng });
      } else {
        const inputEl = document.getElementById("borzoTestAddress");
        if (inputEl) inputEl.value = `Live GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
        window.testBorzoFareEstimate({ lat, lng });
      }
    },
    (err) => {
      alert("⚠️ Could not fetch live GPS (" + err.message + "). You can click directly on the map or paste a Google Maps link instead!");
    },
    { enableHighAccuracy: true, timeout: 8000 }
  );
};

window.testBorzoFareEstimate = async function (customCoords = null) {
  const addressInput = document.getElementById("borzoTestAddress")?.value.trim() || "";
  const resultDiv = document.getElementById("borzoEstimateResult");
  if (!resultDiv) return;

  if (!addressInput && !customCoords) {
    alert("Please enter a Google Maps link, coordinates, address, or click a point on the map.");
    return;
  }

  resultDiv.style.display = "block";
  resultDiv.style.background = "#f0f9ff";
  resultDiv.style.borderColor = "#bae6fd";
  resultDiv.style.color = "#0369a1";
  resultDiv.innerHTML = "⏳ Checking 10 km delivery radius & distance from Chandivali Kitchen...";

  try {
    const payload = {
      locationInput: customCoords?.label || addressInput || "Powai, Mumbai",
      lat: customCoords?.lat,
      lng: customCoords?.lng,
      subtotal: 400
    };

    const res = await fetch("/api/location/check-eligibility", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();

    if (res.ok && data.ok) {
      const pct = Math.min(100, Math.round((data.distanceKm / data.maxRadiusKm) * 100));
      const barColor = data.eligible ? (data.distanceKm > 8 ? "#eab308" : "#16a34a") : "#dc2626";

      updateZonesMapVisual(
        data.latitude,
        data.longitude,
        data.eligible,
        `<strong>${data.eligible ? "✅ Eligible" : "❌ Outside 10 km"}</strong><br/>${escapeHtml(data.locality)} (${data.distanceKm} km)`
      );

      if (data.eligible) {
        resultDiv.style.background = "#f0fdf4";
        resultDiv.style.borderColor = "#4ade80";
        resultDiv.style.color = "#065f46";
        resultDiv.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
            <strong style="font-size:0.9rem; color:#15803d;">✅ ELIGIBLE FOR DELIVERY (Within 10 km Radius)</strong>
            <span style="background:#16a34a; color:#fff; font-size:0.72rem; font-weight:800; padding:2px 8px; border-radius:999px;">${data.distanceKm} km / ${data.maxRadiusKm} km</span>
          </div>
          <div style="width:100%; height:7px; background:#dcfce7; border-radius:999px; overflow:hidden; margin-bottom:8px;">
            <div style="width:${pct}%; height:100%; background:${barColor}; border-radius:999px;"></div>
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; font-size:0.78rem; color:#1e293b;">
            <div>📍 <strong>Area:</strong> ${escapeHtml(data.locality)}</div>
            <div>🛵 <strong>Delivery Fee:</strong> <strong style="color:#15803d;">${data.isFreeDelivery ? "FREE (₹0)" : "₹" + data.deliveryCharge}</strong> (${escapeHtml(data.slab)})</div>
            <div>🧭 <strong>Pin Coords:</strong> <span style="font-family:monospace;">${Number(data.latitude).toFixed(4)}, ${Number(data.longitude).toFixed(4)}</span></div>
            <div>🟢 <strong>Radius Buffer:</strong> ${data.remainingRadiusKm} km inside limit</div>
          </div>
        `;
      } else {
        resultDiv.style.background = "#fef2f2";
        resultDiv.style.borderColor = "#f87171";
        resultDiv.style.color = "#991b1b";
        resultDiv.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
            <strong style="font-size:0.9rem; color:#b91c1c;">❌ NOT ELIGIBLE — OUTSIDE 10 KM DELIVERY RADIUS</strong>
            <span style="background:#dc2626; color:#fff; font-size:0.72rem; font-weight:800; padding:2px 8px; border-radius:999px;">${data.distanceKm} km (> ${data.maxRadiusKm} km)</span>
          </div>
          <div style="width:100%; height:7px; background:#fee2e2; border-radius:999px; overflow:hidden; margin-bottom:8px;">
            <div style="width:100%; height:100%; background:#dc2626; border-radius:999px;"></div>
          </div>
          <div style="font-size:0.78rem; color:#7f1d1d; line-height:1.4;">
            📍 <strong>Detected Location:</strong> ${escapeHtml(data.locality)} (<strong>${data.distanceKm} km</strong> from Chandivali Kitchen)<br/>
            🚫 <strong>Reason:</strong> Exceeds maximum 10 km delivery boundary by <strong>${data.exceededByKm} km</strong>. Orders to this location are automatically blocked.
          </div>
        `;
      }
    } else {
      resultDiv.innerHTML = `⚠️ Could not verify location eligibility.`;
    }
  } catch (err) {
    resultDiv.innerHTML = `⚠️ Location check error: ${err.message}`;
  }
};

// ================= ORDER MODAL 40 KM MAP PICKER & ELIGIBILITY CHECKER =================

window.toggleOrderModalMapPicker = function () {
  const wrap = document.getElementById("orderModalMapWrap");
  if (!wrap) return;
  wrap.classList.toggle("hidden");

  if (!wrap.classList.contains("hidden")) {
    setTimeout(() => {
      initOrderModalGeofenceMap();
    }, 60);
  }
};

function initOrderModalGeofenceMap() {
  const mapEl = document.getElementById("orderModalGeofenceMap");
  if (!mapEl || typeof L === "undefined") return;

  if (orderModalLeafletMap) {
    orderModalLeafletMap.invalidateSize();
    return;
  }

  orderModalLeafletMap = L.map("orderModalGeofenceMap", {
    center: [KITCHEN_HUB_COORDS.lat, KITCHEN_HUB_COORDS.lng],
    zoom: 10
  });

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: "© OpenStreetMap"
  }).addTo(orderModalLeafletMap);

  L.circle([KITCHEN_HUB_COORDS.lat, KITCHEN_HUB_COORDS.lng], {
    radius: GEOFENCE_AERIAL_RADIUS_METERS,
    color: "#16a34a",
    weight: 2,
    fillColor: "#22c55e",
    fillOpacity: 0.12,
    dashArray: "5, 5"
  }).addTo(orderModalLeafletMap);

  orderModalCustomerMarker = L.marker([19.1176, 72.9060], { draggable: true }).addTo(orderModalLeafletMap);
  orderModalRouteLine = L.polyline(
    [
      [KITCHEN_HUB_COORDS.lat, KITCHEN_HUB_COORDS.lng],
      [19.1176, 72.9060]
    ],
    { color: "#16a34a", weight: 3, dashArray: "4, 6" }
  ).addTo(orderModalLeafletMap);

  orderModalLeafletMap.on("click", (e) => {
    const { lat, lng } = e.latlng;
    applyOrderModalPin(lat, lng);
  });

  orderModalCustomerMarker.on("dragend", () => {
    const pos = orderModalCustomerMarker.getLatLng();
    applyOrderModalPin(pos.lat, pos.lng);
  });
}

function applyOrderModalPin(lat, lng) {
  const latEl = document.getElementById("newOrderCustLat");
  const lngEl = document.getElementById("newOrderCustLng");
  const addrEl = document.getElementById("newOrderCustAddress");
  const coordLabel = document.getElementById("orderModalCoordLabel");

  if (latEl) latEl.value = lat;
  if (lngEl) lngEl.value = lng;
  if (coordLabel) coordLabel.textContent = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  if (addrEl && (!addrEl.value.trim() || addrEl.value.startsWith("Map Pin (") || addrEl.value.startsWith("Live GPS ("))) {
    addrEl.value = `Map Pin (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
  }

  window.checkOrderModalLocationEligibility({ lat, lng });
}

window.scheduleOrderModalLocationCheck = function () {
  // If user manually edits address text and it doesn't match previous pin, clear hidden lat/lng so text/link is evaluated
  const addrVal = document.getElementById("newOrderCustAddress")?.value.trim() || "";
  if (!addrVal.startsWith("Map Pin (") && !addrVal.startsWith("Live GPS (")) {
    const latEl = document.getElementById("newOrderCustLat");
    const lngEl = document.getElementById("newOrderCustLng");
    if (latEl) latEl.value = "";
    if (lngEl) lngEl.value = "";
  }
  clearTimeout(orderLocDebounceTimer);
  orderLocDebounceTimer = setTimeout(() => {
    window.checkOrderModalLocationEligibility();
  }, 350);
};

window.checkOrderModalLocationEligibility = async function (customCoords = null) {
  const addrVal = document.getElementById("newOrderCustAddress")?.value.trim() || "";
  const latVal = customCoords?.lat ?? document.getElementById("newOrderCustLat")?.value;
  const lngVal = customCoords?.lng ?? document.getElementById("newOrderCustLng")?.value;
  const banner = document.getElementById("newOrderEligibilityBanner");
  const submitBtn = document.getElementById("newOrderSubmitBtn");

  if (!addrVal && !latVal) return null;

  try {
    const res = await fetch("/api/location/check-eligibility", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        locationInput: addrVal,
        lat: latVal !== "" && latVal !== undefined ? Number(latVal) : undefined,
        lng: lngVal !== "" && lngVal !== undefined ? Number(lngVal) : undefined,
        subtotal: 400
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) return null;

    if (orderModalLeafletMap && data.latitude && data.longitude) {
      const pos = [Number(data.latitude), Number(data.longitude)];
      if (orderModalCustomerMarker) orderModalCustomerMarker.setLatLng(pos);
      if (orderModalRouteLine) {
        orderModalRouteLine.setLatLngs([[KITCHEN_HUB_COORDS.lat, KITCHEN_HUB_COORDS.lng], pos]);
        orderModalRouteLine.setStyle({ color: data.eligible ? "#16a34a" : "#dc2626" });
      }
      orderModalLeafletMap.panTo(pos);
    }

    if (banner) {
      if (data.eligible) {
        banner.style.background = "#f0fdf4";
        banner.style.borderColor = "#4ade80";
        banner.style.color = "#166534";
        banner.innerHTML = `✅ <strong>Eligible (Within 10 km):</strong> ${escapeHtml(data.locality)} • <strong>${data.distanceKm} km</strong> from Chandivali • Delivery Fee: <strong>${data.isFreeDelivery ? "FREE" : "₹" + data.deliveryCharge}</strong>`;
      } else {
        banner.style.background = "#fef2f2";
        banner.style.borderColor = "#f87171";
        banner.style.color = "#991b1b";
        banner.innerHTML = `❌ <strong>Not Eligible (Outside 10 km):</strong> ${escapeHtml(data.locality)} is <strong>${data.distanceKm} km</strong> away (Exceeds 10 km limit by ${data.exceededByKm} km). Order blocked.`;
      }
    }

    if (submitBtn) {
      submitBtn.disabled = !data.eligible;
      submitBtn.style.opacity = data.eligible ? "1" : "0.45";
      submitBtn.style.cursor = data.eligible ? "pointer" : "not-allowed";
    }

    return data;
  } catch (err) {
    console.error("Order modal 40km check failed:", err);
    return null;
  }
};

function renderDeliveryZonesTable() {
  const tbody = document.getElementById("deliveryZonesTableBody");
  if (!tbody) return;

  tbody.innerHTML = state.deliveryAreas.map((area) => `
    <tr>
      <td>
        <strong style="color:#0f172a; font-size:0.9rem;">📍 ${escapeHtml(area.name)}</strong>
        <span style="font-size:0.75rem; color:#64748b; display:block;">ID: ${area.id}</span>
      </td>
      <td><strong>${area.distanceKm} km</strong> from Chandivali</td>
      <td><span style="background:#f1f5f9; padding:2px 8px; border-radius:4px; font-weight:600;">${escapeHtml(area.slab)}</span></td>
      <td><strong style="color:#064e3b; font-size:0.95rem;">₹${area.charge}</strong></td>
      <td>
        <button class="btn-tbl-action admin-only-el" style="color:#ef4444;" onclick="deleteDeliveryZone('${area.id}')">🗑️ Delete</button>
      </td>
    </tr>
  `).join("");
}

window.openCreateZoneModal = function () {
  document.getElementById("createZoneModal")?.classList.remove("hidden");
};

window.closeCreateZoneModal = function () {
  document.getElementById("createZoneModal")?.classList.add("hidden");
};

window.handleCreateZoneSubmit = async function (e) {
  e.preventDefault();
  const name = document.getElementById("newZoneName").value.trim();
  const distanceKm = Number(document.getElementById("newZoneDistance").value);
  const charge = Number(document.getElementById("newZoneCharge").value);
  const slab = document.getElementById("newZoneSlab").value;

  try {
    const res = await fetch("/api/delivery-areas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, distanceKm, charge, slab })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closeCreateZoneModal();
      await loadDeliveryZones();
      alert(`✅ Delivery zone '${name}' added!`);
    } else {
      alert(`⚠️ Could not add delivery area: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error adding zone: " + err.message);
  }
};

window.deleteDeliveryZone = async function (id) {
  if (!(await appConfirm(`Are you sure you want to delete delivery zone ${id}?`, { title: "🗑️ Delete Zone?", okText: "Delete" }))) return;

  try {
    const res = await fetch(`/api/delivery-areas/${id}`, { method: "DELETE" });
    if (res.ok) {
      await loadDeliveryZones();
      alert("✅ Delivery zone deleted.");
    }
  } catch (err) {
    alert("Error deleting zone: " + err.message);
  }
};

window.focusZoneEditTarget = function (cardId, inputId) {
  const card = cardId ? document.getElementById(cardId) : null;
  if (card) {
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    const prevTransition = card.style.transition;
    const prevShadow = card.style.boxShadow;
    card.style.transition = "box-shadow 0.25s ease";
    card.style.boxShadow = "0 0 0 3px rgba(22, 163, 74, 0.38)";
    setTimeout(() => {
      card.style.boxShadow = prevShadow || "";
      card.style.transition = prevTransition || "";
    }, 1600);
  }
  if (inputId) {
    setTimeout(() => {
      const inp = document.getElementById(inputId);
      if (inp && inp.offsetParent !== null) {
        inp.focus();
        if (typeof inp.select === "function") inp.select();
      } else if (card) {
        const toggle = card.querySelector('input[type="checkbox"]');
        if (toggle) toggle.focus();
      }
    }, 300);
  }
};

window.copyCashfreeWebhookUrl = function () {
  const url = document.getElementById("cashfreeWebhookUrlText")?.textContent || `${window.location.origin}/api/webhooks/cashfree`;
  navigator.clipboard?.writeText(url).then(() => {
    const fb = document.getElementById("cashfreeTestFeedback");
    if (fb) {
      fb.style.display = "block";
      fb.style.color = "#065f46";
      fb.textContent = "✅ Webhook URL copied: " + url;
    }
  }).catch(() => {});
};

window.testCashfreeConnection = async function () {
  const fb = document.getElementById("cashfreeTestFeedback");
  if (fb) {
    fb.style.display = "block";
    fb.style.color = "#4338ca";
    fb.textContent = "🧪 Testing Cashfree credentials...";
  }
  try {
    const res = await fetch("/api/admin/cashfree-test", { method: "POST" });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      if (fb) {
        fb.style.color = "#b91c1c";
        fb.textContent = "❌ " + (data.error || "Cashfree test failed.");
      }
      return;
    }
    if (fb) {
      fb.style.color = "#065f46";
      fb.textContent = "✅ " + (data.message || "Cashfree connection verified!");
    }
  } catch (err) {
    if (fb) {
      fb.style.color = "#b91c1c";
      fb.textContent = "❌ Error: " + err.message;
    }
  }
};

window.saveBillingAndTaxSettings = async function () {
  const freeDeliveryEnabled = document.getElementById("policyFreeDeliveryToggle")?.checked ?? true;
  const freeDeliveryThreshold = Number(document.getElementById("globalFreeThreshold")?.value) || 499;
  const freeDeliveryMaxKm = Number(document.getElementById("policyFreeMaxKm")?.value) || 6;

  const packingChargeEnabled = document.getElementById("policyPackingToggle")?.checked ?? true;
  const packingCharge = Number(document.getElementById("globalPackingCharge")?.value) || 0;

  const gstEnabled = document.getElementById("policyGstToggle")?.checked ?? false;
  const gstRate = Number(document.getElementById("policyGstRate")?.value) || 5;
  const gstType = document.getElementById("policyGstType")?.value || "EXCLUSIVE";
  const gstNumber = document.getElementById("policyGstNumber")?.value.trim() || "27AABCG4821M1Z5";

  const merchantUpiId = document.getElementById("cfgMerchantUpiId")?.value.trim();
  const merchantPayeeName = document.getElementById("cfgMerchantPayeeName")?.value.trim();
  const paymentMode = document.getElementById("cfgPaymentMode")?.value;

  const updateBody = {
    freeDeliveryEnabled,
    freeDeliveryThreshold,
    freeDeliveryMaxKm,
    packingChargeEnabled,
    packingCharge,
    gstEnabled,
    gstRate,
    gstType,
    gstNumber
  };
  if (state.authRole === "ADMIN") {
    if (merchantUpiId) updateBody.merchantUpiId = merchantUpiId;
    if (merchantPayeeName) updateBody.merchantPayeeName = merchantPayeeName;
    if (paymentMode) updateBody.paymentMode = paymentMode;
    updateBody.cashfreeEnabled = document.getElementById("cfgCashfreeEnabled")?.checked ?? true;
    const cfAppId = document.getElementById("cfgCashfreeAppId")?.value.trim();
    if (cfAppId !== undefined) updateBody.cashfreeAppId = cfAppId;
    const cfEnv = document.getElementById("cfgCashfreeEnv")?.value;
    if (cfEnv) updateBody.cashfreeEnv = cfEnv;
    const cfSecret = document.getElementById("cfgCashfreeSecretKey")?.value.trim();
    if (cfSecret) updateBody.cashfreeSecretKey = cfSecret;
    const rzpKeyId = document.getElementById("cfgRazorpayKeyId")?.value.trim();
    if (rzpKeyId !== undefined) updateBody.razorpayKeyId = rzpKeyId;
    const rzpSecret = document.getElementById("cfgRazorpayKeySecret")?.value.trim();
    if (rzpSecret) updateBody.razorpayKeySecret = rzpSecret;
    const rzpWebhookSecret = document.getElementById("cfgRazorpayWebhookSecret")?.value.trim();
    if (rzpWebhookSecret) updateBody.razorpayWebhookSecret = rzpWebhookSecret;
  }

  try {
    const res = await fetch("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updateBody)
    });
    if (res.ok) {
      alert("✅ Billing, Tax & Delivery Policy updated successfully!");
      await fetchBootstrap();
      await loadDeliveryZones();
    } else {
      const err = await res.json();
      alert("⚠️ Failed to update policy: " + (err.error || "Server error"));
    }
  } catch (err) {
    alert("Error saving settings: " + err.message);
  }
};
window.saveGlobalDeliverySettings = window.saveBillingAndTaxSettings;

// ================= 10. MODULE 7: COUPONS & OFFERS (FULL CRUD) =================

const PRESET_FREE_DISH_OPTIONS = {
  ANY_1_DISH: "Any 1 Dish Free (Complimentary Menu)",
  ANY_1_STARTER: "Any 1 Starter / Snack Free (From Menu)",
  ANY_1_BEVERAGE: "Any 1 Beverage / Solkadhi Free (From Menu)",
  ANY_1_THALI: "Any 1 Veg / Special Thali Free (From Menu)"
};

function formatCouponDiscountDisplay(c) {
  const val = Number(c.discountValue) || 0;
  const freeLabel = c.freeItem ? `🎁 FREE ${escapeHtml(c.freeItem)}` : "";
  if (c.discountType === "FREE_ITEM" || val <= 0) {
    return freeLabel || `🎁 FREE Any 1 Dish (Complimentary Menu)`;
  }
  if (c.discountType === "PERCENT") {
    return `${val}% OFF${freeLabel ? ` + ${freeLabel}` : ""}`;
  }
  return `₹${val} FLAT OFF${freeLabel ? ` + ${freeLabel}` : ""}`;
}

async function loadCoupons() {
  try {
    const res = await fetch("/api/coupons");
    const data = await res.json();
    if (res.ok && data.ok) {
      state.coupons = data.coupons || [];

      // Update KPI
      const activeCoupons = state.coupons.filter((c) => c.active !== false).length;
      const kpiActive = document.getElementById("couponsKpiActive");
      if (kpiActive) kpiActive.textContent = `${activeCoupons} Live`;

      renderCouponsVouchers();
      renderCouponsTable();
    }
  } catch (err) {
    console.error("Failed to load coupons:", err);
  }
}

function renderCouponsVouchers() {
  const container = document.getElementById("couponsVoucherGrid");
  if (!container) return;

  if (state.coupons.length === 0) {
    container.innerHTML = `<div style="grid-column:1/-1; padding:20px; text-align:center; color:#64748b; background:#ffffff; border-radius:8px;">No vouchers configured yet. Click '+ Create Coupon' above.</div>`;
    return;
  }

  container.innerHTML = state.coupons.map((c) => {
    const discountStr = formatCouponDiscountDisplay(c);
    const isActive = c.active !== false;

    return `
      <div class="voucher-card" style="${isActive ? '' : 'opacity:0.6; background:#f8fafc;'}">
        <div>
          <div class="voucher-header">
            <span class="voucher-code-badge">🏷️ ${escapeHtml(c.code)}</span>
            <span style="font-size:0.72rem; font-weight:700; color:${isActive ? '#059669' : '#dc2626'}; background:${isActive ? '#dcfce7' : '#fee2e2'}; padding:2px 8px; border-radius:4px;">
              ${isActive ? '🟢 Active' : '🔴 Inactive'}
            </span>
          </div>
          <div class="voucher-discount-val">${discountStr}</div>
          <div class="voucher-desc">${escapeHtml(c.description || "Valid on all online & WhatsApp food deliveries.")}</div>
        </div>
        <div class="voucher-footer">
          <span>Min Cart: <strong>₹${c.minOrder || 0}</strong></span>
          <div style="display:flex; gap:6px;">
            <button class="btn-tbl-action admin-only-el" onclick="openEditCouponModal('${escapeHtml(c.code)}')">✏️ Edit</button>
            <button class="btn-tbl-action" onclick="navigator.clipboard?.writeText('${escapeHtml(c.code)}'); alert('Copied coupon: ${escapeHtml(c.code)}');">📋 Copy</button>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

function renderCouponsTable() {
  const tbody = document.getElementById("couponsTableBody");
  if (!tbody) return;

  tbody.innerHTML = state.coupons.map((c) => {
    const discountStr = formatCouponDiscountDisplay(c);

    return `
      <tr>
        <td><strong style="font-size:1rem; letter-spacing:0.05em; color:#064e3b;">🏷️ ${escapeHtml(c.code)}</strong></td>
        <td>
          <strong style="color:#0f172a;">${discountStr}</strong>
        </td>
        <td><strong>₹${c.minOrder || 0}</strong></td>
        <td style="font-size:0.8rem; color:#475569;">${escapeHtml(c.description || "Storewide launch voucher")}</td>
        <td>
          <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;">
            <input type="checkbox" ${c.active !== false ? "checked" : ""} onchange="toggleCoupon('${escapeHtml(c.code)}', this.checked)" />
            <span style="font-size:0.8rem; font-weight:700; color:${c.active !== false ? '#065f46' : '#991b1b'};">
              ${c.active !== false ? "🟢 Active" : "🔴 Off"}
            </span>
          </label>
        </td>
        <td>
          <div style="display:flex; gap:6px; align-items:center;" class="admin-only-el">
            <button class="btn-tbl-action admin-only-el" onclick="openEditCouponModal('${escapeHtml(c.code)}')">✏️ Edit</button>
            <button class="btn-tbl-action" style="color:#ef4444;" onclick="deleteCoupon('${escapeHtml(c.code)}')">🗑️ Delete</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

function populateCouponFreeDishDropdown(selectedDishId = "", selectedFreeItemName = "") {
  const selectEl = document.getElementById("newCouponFreeDishSelect");
  const customWrap = document.getElementById("couponCustomFreeDishWrap");
  const customInput = document.getElementById("newCouponFreeItemCustom");
  if (!selectEl) return;

  // Group live menu items by category
  const menuList = Array.isArray(state.menu) ? state.menu : [];
  const grouped = {};
  menuList.forEach((dish) => {
    const cat = dish.category || "Menu Items";
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(dish);
  });

  let html = `
    <option value="">-- No Free Dish (Money Discount Only) --</option>
    <optgroup label="🎁 Any Dish / Category Complimentary Options">
      <option value="ANY_1_DISH">🎁 Any 1 Dish Free (Customer Choice from Menu)</option>
      <option value="ANY_1_STARTER">🎁 Any 1 Starter / Snack Free (From Menu)</option>
      <option value="ANY_1_BEVERAGE">🎁 Any 1 Beverage / Solkadhi Free (From Menu)</option>
      <option value="ANY_1_THALI">🎁 Any 1 Veg / Special Thali Free (From Menu)</option>
      <option value="CUSTOM">✏️ Custom Complimentary Dish / Offer Name...</option>
    </optgroup>
  `;

  Object.keys(grouped).forEach((cat) => {
    html += `<optgroup label="🍽️ Complimentary Menu — ${escapeHtml(cat)}">`;
    grouped[cat].forEach((dish) => {
      const vegDot = dish.isVeg !== false ? "🟢" : "🔴";
      html += `<option value="MENU:${escapeHtml(dish.id)}" data-dish-name="${escapeHtml(dish.name)}">${vegDot} ${escapeHtml(dish.name)} (₹${dish.price} Free)</option>`;
    });
    html += `</optgroup>`;
  });

  selectEl.innerHTML = html;

  // Determine which option should be selected
  let matchedValue = "";
  const cleanName = String(selectedFreeItemName || "").trim();

  if (selectedDishId && PRESET_FREE_DISH_OPTIONS[selectedDishId]) {
    matchedValue = selectedDishId;
  } else if (selectedDishId && menuList.some((m) => m.id === selectedDishId)) {
    matchedValue = `MENU:${selectedDishId}`;
  } else if (cleanName) {
    // Try matching preset name
    const presetKey = Object.keys(PRESET_FREE_DISH_OPTIONS).find(
      (k) => PRESET_FREE_DISH_OPTIONS[k].toLowerCase() === cleanName.toLowerCase()
    );
    if (presetKey) {
      matchedValue = presetKey;
    } else {
      // Try matching menu dish name
      const menuMatch = menuList.find(
        (m) => m.name.toLowerCase() === cleanName.toLowerCase() || cleanName.toLowerCase().includes(m.name.toLowerCase())
      );
      if (menuMatch) {
        matchedValue = `MENU:${menuMatch.id}`;
      } else {
        matchedValue = "CUSTOM";
      }
    }
  }

  selectEl.value = matchedValue;
  if (customWrap && customInput) {
    if (matchedValue === "CUSTOM") {
      customWrap.classList.remove("hidden");
      customInput.value = cleanName;
    } else {
      customWrap.classList.add("hidden");
      customInput.value = "";
    }
  }
}

function getSelectedComplimentaryDishInfo() {
  const selectEl = document.getElementById("newCouponFreeDishSelect");
  const customInput = document.getElementById("newCouponFreeItemCustom");
  if (!selectEl) return { freeItem: "", freeDishId: "" };

  const val = selectEl.value;
  if (!val) return { freeItem: "", freeDishId: "" };

  if (PRESET_FREE_DISH_OPTIONS[val]) {
    return { freeItem: PRESET_FREE_DISH_OPTIONS[val], freeDishId: val };
  }
  if (val === "CUSTOM") {
    const customName = (customInput?.value || "").trim() || "Any 1 Dish Free (Complimentary Menu)";
    return { freeItem: customName, freeDishId: "CUSTOM" };
  }
  if (val.startsWith("MENU:")) {
    const dishId = val.replace("MENU:", "");
    const dish = (state.menu || []).find((m) => m.id === dishId);
    return {
      freeItem: dish ? dish.name : dishId,
      freeDishId: dishId
    };
  }
  return { freeItem: "", freeDishId: "" };
}

window.onCouponTypeOrValueChange = function () {
  const typeEl = document.getElementById("newCouponType");
  const valEl = document.getElementById("newCouponValue");
  const selectEl = document.getElementById("newCouponFreeDishSelect");
  const badgeEl = document.getElementById("couponFreeDishBadge");
  const hintEl = document.getElementById("couponFreeDishHint");
  const sectionEl = document.getElementById("couponFreeDishSection");
  if (!typeEl || !valEl || !selectEl) return;

  const type = typeEl.value;
  const rawVal = valEl.value.trim();
  const numVal = Number(rawVal) || 0;
  const hasNoMoneyValue = type === "FREE_ITEM" || rawVal === "" || numVal <= 0;

  if (type === "FREE_ITEM") {
    valEl.value = "";
    valEl.placeholder = "0 (No money value — Complimentary Dish active)";
  } else {
    valEl.placeholder = type === "PERCENT" ? "e.g. 10 (or leave 0/empty for Free Dish)" : "e.g. 50 (or leave 0/empty for Free Dish)";
  }

  if (hasNoMoneyValue) {
    // Automatically ensure a complimentary dish option is selected if none chosen yet
    if (!selectEl.value) {
      selectEl.value = "ANY_1_DISH";
    }
    if (badgeEl) {
      badgeEl.textContent = "🟢 Active: Complimentary Free Dish (No Money Value)";
      badgeEl.style.background = "#16a34a";
      badgeEl.style.color = "#ffffff";
    }
    if (sectionEl) {
      sectionEl.style.background = "#ecfdf5";
      sectionEl.style.borderColor = "#10b981";
    }
    const { freeItem } = getSelectedComplimentaryDishInfo();
    if (hintEl) {
      hintEl.textContent = `🎁 No money discount entered — Coupon will give FREE: ${freeItem || "Any 1 Dish Free (Complimentary Menu)"}`;
    }
  } else {
    if (badgeEl) {
      badgeEl.textContent = selectEl.value ? "🎁 Bonus Free Dish Included" : "Optional (Leave Value 0 for Free Dish)";
      badgeEl.style.background = "#dcfce7";
      badgeEl.style.color = "#15803d";
    }
    if (sectionEl) {
      sectionEl.style.background = "#f0fdf4";
      sectionEl.style.borderColor = "#bbf7d0";
    }
    if (hintEl) {
      hintEl.textContent = "💡 Tip: Clear Discount Value (or set to 0) to make this a pure Free / Complimentary Dish coupon!";
    }
  }
};

window.onCouponFreeDishSelectChange = function () {
  const selectEl = document.getElementById("newCouponFreeDishSelect");
  const customWrap = document.getElementById("couponCustomFreeDishWrap");
  const typeEl = document.getElementById("newCouponType");
  const valEl = document.getElementById("newCouponValue");
  const descEl = document.getElementById("newCouponDesc");
  const minEl = document.getElementById("newCouponMinOrder");

  if (!selectEl) return;
  if (customWrap) {
    if (selectEl.value === "CUSTOM") {
      customWrap.classList.remove("hidden");
      document.getElementById("newCouponFreeItemCustom")?.focus();
    } else {
      customWrap.classList.add("hidden");
    }
  }

  // If user selected a complimentary dish and money value is empty/0, set type to FREE_ITEM
  const numVal = Number(valEl?.value) || 0;
  if (selectEl.value && numVal <= 0 && typeEl) {
    typeEl.value = "FREE_ITEM";
  }

  // Auto-update description if empty or auto-generated
  const { freeItem } = getSelectedComplimentaryDishInfo();
  const minOrder = Number(minEl?.value) || 250;
  if (freeItem && descEl && (!descEl.value.trim() || descEl.dataset.autoFilled === "true")) {
    descEl.value = `Free ${freeItem} on orders above ₹${minOrder}`;
    descEl.dataset.autoFilled = "true";
  }

  window.onCouponTypeOrValueChange();
};

window.onCouponCustomFreeDishInput = function () {
  window.onCouponTypeOrValueChange();
};

window.onCouponMinOrderChange = function () {
  const descEl = document.getElementById("newCouponDesc");
  const minEl = document.getElementById("newCouponMinOrder");
  if (descEl && descEl.dataset.autoFilled === "true") {
    const { freeItem } = getSelectedComplimentaryDishInfo();
    const minOrder = Number(minEl?.value) || 250;
    if (freeItem) {
      descEl.value = `Free ${freeItem} on orders above ₹${minOrder}`;
    }
  }
};

window.openCreateCouponModal = function () {
  const origEl = document.getElementById("editCouponOriginalCode");
  const titleEl = document.getElementById("couponModalTitle");
  const submitBtn = document.getElementById("couponModalSubmitBtn");
  const codeEl = document.getElementById("newCouponCode");
  const typeEl = document.getElementById("newCouponType");
  const valEl = document.getElementById("newCouponValue");
  const minEl = document.getElementById("newCouponMinOrder");
  const descEl = document.getElementById("newCouponDesc");

  if (origEl) origEl.value = "";
  if (titleEl) titleEl.textContent = "🏷️ Create New Promo Coupon";
  if (submitBtn) submitBtn.textContent = "💾 Create Coupon";
  if (codeEl) codeEl.value = "";
  if (typeEl) typeEl.value = "FLAT";
  if (valEl) valEl.value = "";
  if (minEl) minEl.value = "300";
  if (descEl) {
    descEl.value = "";
    descEl.dataset.autoFilled = "true";
  }
  const maxCustEl = document.getElementById("newCouponMaxPerCust");
  if (maxCustEl) maxCustEl.value = "0";
  const firstOnlyEl = document.getElementById("newCouponFirstOnly");
  if (firstOnlyEl) firstOnlyEl.checked = false;
  const expEl = document.getElementById("newCouponExpiresAt");
  if (expEl) expEl.value = "";

  populateCouponFreeDishDropdown("", "");
  window.onCouponTypeOrValueChange();
  document.getElementById("createCouponModal")?.classList.remove("hidden");
};

window.openEditCouponModal = function (code) {
  const coupon = (state.coupons || []).find((c) => c.code.toUpperCase() === String(code).toUpperCase());
  if (!coupon) return;

  const origEl = document.getElementById("editCouponOriginalCode");
  const titleEl = document.getElementById("couponModalTitle");
  const submitBtn = document.getElementById("couponModalSubmitBtn");
  const codeEl = document.getElementById("newCouponCode");
  const typeEl = document.getElementById("newCouponType");
  const valEl = document.getElementById("newCouponValue");
  const minEl = document.getElementById("newCouponMinOrder");
  const descEl = document.getElementById("newCouponDesc");

  if (origEl) origEl.value = coupon.code;
  if (titleEl) titleEl.textContent = `✏️ Edit Promo Coupon: ${coupon.code}`;
  if (submitBtn) submitBtn.textContent = "💾 Update Coupon";
  if (codeEl) codeEl.value = coupon.code || "";

  const isFreeItemCoupon = coupon.discountType === "FREE_ITEM" || (!coupon.discountValue || Number(coupon.discountValue) <= 0);
  if (typeEl) typeEl.value = isFreeItemCoupon ? "FREE_ITEM" : (coupon.discountType || "FLAT");
  if (valEl) valEl.value = isFreeItemCoupon ? "" : (coupon.discountValue || "");
  if (minEl) minEl.value = coupon.minOrder !== undefined ? coupon.minOrder : 0;
  if (descEl) {
    descEl.value = coupon.description || "";
    descEl.dataset.autoFilled = "false";
  }
  const maxCustEl = document.getElementById("newCouponMaxPerCust");
  if (maxCustEl) maxCustEl.value = coupon.maxUsesPerCustomer || 0;
  const firstOnlyEl = document.getElementById("newCouponFirstOnly");
  if (firstOnlyEl) firstOnlyEl.checked = Boolean(coupon.firstOrderOnly || coupon.code === "FIRSTFREE");
  const expEl = document.getElementById("newCouponExpiresAt");
  if (expEl) expEl.value = coupon.expiresAt ? String(coupon.expiresAt).slice(0, 10) : "";

  populateCouponFreeDishDropdown(coupon.freeDishId || "", coupon.freeItem || (isFreeItemCoupon ? "Any 1 Dish Free (Complimentary Menu)" : ""));
  window.onCouponTypeOrValueChange();
  document.getElementById("createCouponModal")?.classList.remove("hidden");
};

window.closeCreateCouponModal = function () {
  document.getElementById("createCouponModal")?.classList.add("hidden");
};

window.handleCreateCouponSubmit = async function (e) {
  e.preventDefault();
  const originalCode = document.getElementById("editCouponOriginalCode")?.value.trim() || "";
  const code = document.getElementById("newCouponCode").value.trim().toUpperCase();
  let discountType = document.getElementById("newCouponType").value;
  const rawVal = document.getElementById("newCouponValue").value.trim();
  let discountValue = rawVal === "" ? 0 : Number(rawVal);
  const minOrder = Number(document.getElementById("newCouponMinOrder").value) || 0;
  let description = document.getElementById("newCouponDesc").value.trim();

  let { freeItem, freeDishId } = getSelectedComplimentaryDishInfo();

  // If no money value is provided (0 or empty) or type is FREE_ITEM, make it a Free/Complimentary Dish coupon
  if (discountType === "FREE_ITEM" || discountValue <= 0) {
    discountType = "FREE_ITEM";
    discountValue = 0;
    if (!freeItem) {
      freeItem = "Any 1 Dish Free (Complimentary Menu)";
      freeDishId = "ANY_1_DISH";
    }
  }

  if (!description) {
    if (discountType === "FREE_ITEM") {
      description = `Free ${freeItem} on orders above ₹${minOrder}`;
    } else if (discountType === "PERCENT") {
      description = `${discountValue}% OFF on orders above ₹${minOrder}${freeItem ? ` + Free ${freeItem}` : ""}`;
    } else {
      description = `Flat ₹${discountValue} OFF on orders above ₹${minOrder}${freeItem ? ` + Free ${freeItem}` : ""}`;
    }
  }

  try {
    const isEdit = !!originalCode;
    const url = isEdit ? `/api/coupons/${encodeURIComponent(originalCode)}` : "/api/coupons";
    const method = isEdit ? "PATCH" : "POST";

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        originalCode,
        discountType,
        discountValue,
        freeItem,
        freeDishId,
        minOrder,
        description,
        maxUsesPerCustomer: Number(document.getElementById("newCouponMaxPerCust")?.value) || 0,
        firstOrderOnly: Boolean(document.getElementById("newCouponFirstOnly")?.checked),
        expiresAt: document.getElementById("newCouponExpiresAt")?.value || null
      })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closeCreateCouponModal();
      await loadCoupons();
      alert(isEdit ? `✅ Coupon '${code}' updated!` : `✅ Coupon '${code}' created!`);
    } else {
      alert(`⚠️ Could not save coupon: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error saving coupon: " + err.message);
  }
};

window.toggleCoupon = async function (code, active) {
  try {
    await fetch(`/api/coupons/${encodeURIComponent(code)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active })
    });
    await loadCoupons();
  } catch (err) {
    console.error("Failed to toggle coupon:", err);
  }
};

window.deleteCoupon = async function (code) {
  if (!(await appConfirm(`Are you sure you want to delete coupon ${code}?`, { title: "🗑️ Delete Coupon?", okText: "Delete" }))) return;

  try {
    const res = await fetch(`/api/coupons/${encodeURIComponent(code)}`, { method: "DELETE" });
    if (res.ok) {
      await loadCoupons();
      alert("✅ Coupon deleted.");
    }
  } catch (err) {
    alert("Error deleting coupon: " + err.message);
  }
};

// ================= 11. MODULE 8: AUTOMATION RULES & WORKFLOWS ENGINE =================

const AUTOMATION_RULES_META = [
  {
    key: "autoBorzoDispatch",
    title: "Auto-Dispatch Borzo Rider on Confirmation",
    desc: "When payment succeeds or chef accepts the order, automatically trigger the live Borzo Business API without manual clicks.",
    icon: "🛵"
  },
  {
    key: "autoWhatsAppReceipt",
    title: "Instant WhatsApp Bill & Order Confirmation",
    desc: "Instantly sends a formatted bill with order summary, delivery slot, and payment status to customer's WhatsApp.",
    icon: "📲"
  },
  {
    key: "autoTrackingWhatsApp",
    title: "Auto-Send Live GPS Tracking & Doorstep OTP",
    desc: "As soon as Borzo courier is assigned, sends live GPS map tracking link and the 4-digit verification OTP to customer and owner.",
    icon: "📍"
  },
  {
    key: "autoPostDeliveryReview",
    title: "Automated Post-Delivery 1–5 Star Rating Prompt",
    desc: "Triggers automated WhatsApp survey 30 mins after delivery to collect Google review feedback and ratings.",
    icon: "⭐"
  },
  {
    key: "autoKitchenRushPause",
    title: "Smart Kitchen Rush Auto-Pause",
    desc: "If 8 or more orders are cooking simultaneously, automatically pauses live orders for 30 minutes to protect food quality.",
    icon: "⏳"
  },
  {
    key: "autoAbandonedCartReminder",
    title: "Abandoned Cart WhatsApp Recovery",
    desc: "Sends a polite automated follow-up with ₹30 discount if customer opened WhatsApp menu but did not complete checkout in 15 mins.",
    icon: "🛒"
  },
  {
    key: "autoLoyaltyNudge",
    title: "Customer Loyalty & Re-Order Engine",
    desc: "Sends personalized weekend lunch reminder to repeat customers who haven't ordered in the past 7 days.",
    icon: "🎂"
  },
  {
    key: "autoThermalKotPrint",
    title: "Automatic 80mm Thermal KOT Printing",
    desc: "Immediately queues order to thermal printer when customer places an order.",
    icon: "🖨️"
  },
  {
    key: "autoFishPriceMorningAlert",
    title: "Daily Morning Fish Price Sync (9:00 AM)",
    desc: "Sends a WhatsApp prompt to owner every morning to confirm today's Surmai & Pomfret rate, syncing the bot immediately.",
    icon: "🐟"
  },
  {
    key: "lowWalletAlert",
    title: "Low Borzo Courier Balance WhatsApp Alert",
    desc: "Proactively alerts the owner's WhatsApp when Borzo delivery wallet balance falls below ₹300.",
    icon: "⚠️"
  }
];

async function loadAutomations() {
  try {
    const res = await fetch("/api/automations");
    const data = await res.json();
    if (res.ok && data.ok) {
      state.automations = data.automations || {};
      const delayInput = document.getElementById("autoBorzoPrepDelayInput");
      if (delayInput && state.automations.borzoPrepDelayMins !== undefined) {
        delayInput.value = state.automations.borzoPrepDelayMins;
      }
      const wakeupInput = document.getElementById("autoPreOrderWakeupInput");
      if (wakeupInput && state.automations.preOrderWakeupLeadMins !== undefined) {
        wakeupInput.value = state.automations.preOrderWakeupLeadMins;
      }
      renderAutomationsGrid();
    }
  } catch (err) {
    console.error("Failed to load automations:", err);
  }
}

function renderAutomationsGrid() {
  const container = document.getElementById("automationsGrid");
  if (!container) return;

  container.innerHTML = AUTOMATION_RULES_META.map((rule) => {
    const isEnabled = state.automations[rule.key] !== false;
    return `
      <div class="automation-card">
        <div>
          <div class="automation-header">
            <div class="automation-title-group">
              <span class="automation-icon">${rule.icon}</span>
              <h4 class="automation-title">${escapeHtml(rule.title)}</h4>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" id="auto_${rule.key}" ${isEnabled ? "checked" : ""} />
              <span class="toggle-slider"></span>
            </label>
          </div>
          <p class="automation-desc">${escapeHtml(rule.desc)}</p>
        </div>
        <div class="automation-footer">
          <span style="font-size:0.75rem; color:#047857; font-weight:700;">🟢 Active Rule</span>
          <button class="btn-test-rule" onclick="testAutomation('${rule.key}')">⚡ Test Run</button>
        </div>
      </div>
    `;
  }).join("");
}

window.saveAutomationsConfig = async function () {
  const updated = {};
  AUTOMATION_RULES_META.forEach((rule) => {
    const el = document.getElementById(`auto_${rule.key}`);
    if (el) updated[rule.key] = el.checked;
  });
  const delayInput = document.getElementById("autoBorzoPrepDelayInput");
  if (delayInput) updated.borzoPrepDelayMins = Number(delayInput.value) || 15;
  const wakeupInput = document.getElementById("autoPreOrderWakeupInput");
  if (wakeupInput) updated.preOrderWakeupLeadMins = Number(wakeupInput.value) || 60;

  try {
    const res = await fetch("/api/automations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updated)
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      state.automations = data.automations;
      alert("✅ Automation rules updated and saved!");
    }
  } catch (err) {
    alert("Error saving automations: " + err.message);
  }
};

window.testAutomation = async function (ruleKey) {
  try {
    const res = await fetch(`/api/automations/test/${ruleKey}`, { method: "POST" });
    const data = await res.json();
    if (res.ok && data.ok) {
      alert(`⚡ [Automation Test Fired]\n\n${data.message}`);
      await fetchBootstrap();
    }
  } catch (err) {
    alert("Error testing rule: " + err.message);
  }
};

// ================= 12. MODULE 9: SCHEDULE & PRE-ORDERS =================

function renderScheduleView() {
  const grid = document.getElementById("slotsTimelineGrid");
  if (!grid) return;

  const preOrders = state.orders.filter((o) => o.orderType === "PRE_ORDER");
  const preOrderKpi = document.getElementById("schedulePreOrderKpi");
  if (preOrderKpi) preOrderKpi.textContent = `${preOrders.length} Orders`;

  const slotMap = {};
  state.orders.forEach((order) => {
    const slot = order.deliverySlot || "Deliver Now";
    if (!slotMap[slot]) slotMap[slot] = [];
    slotMap[slot].push(order);
  });

  const slots = Object.keys(slotMap);
  if (slots.length === 0) {
    grid.innerHTML = `<div style="grid-column: 1/-1; text-align:center; padding: 48px; color:#64748b;">No active schedule slots.</div>`;
    return;
  }

  grid.innerHTML = slots.map((slot) => {
    const ordersInSlot = slotMap[slot];
    return `
      <div class="slot-card">
        <div class="slot-card-header">
          <span class="slot-time-bold">🕒 ${escapeHtml(slot)}</span>
          <span class="slot-order-count">${ordersInSlot.length} orders</span>
        </div>
        <div class="slot-orders-list">
          ${ordersInSlot.map((o) => `
            <div class="slot-order-item">
              <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                <strong style="font-size:0.85rem; color:#0f172a;">#${o.orderId} • ${escapeHtml(o.customer.name)}</strong>
                <span style="font-size:0.82rem; font-weight:700; color:#047857;">₹${o.total}</span>
              </div>
              <div style="font-size:0.75rem; color:#64748b;">
                📍 ${escapeHtml(o.customer.areaName || o.customer.address)}
              </div>
              <div style="font-size:0.75rem; color:#0f172a; margin-top:2px;">
                ${(o.items || []).map((i) => `${i.qty}x ${i.name}`).join(", ")}
              </div>
              ${o.prepStartAt || o.borzoScheduledAt ? `
                <div style="font-size:0.72rem; color:#5b21b6; font-weight:700; margin-top:4px; background:#f5f3ff; padding:4px 8px; border-radius:6px;">
                  ${o.prepStartAt ? `⏰ Prep Wakeup: ${formatTime(o.prepStartAt)}` : ""}
                  ${o.borzoScheduledAt ? ` • 🛵 Auto-Dispatch: ${formatTime(o.borzoScheduledAt)}` : ""}
                </div>
              ` : ""}
              <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px;">
                <span class="status-badge ${o.status === 'Delivered' ? 'delivered' : o.status === 'Scheduled' ? 'scheduled' : 'prep'}">${o.status}</span>
                <button class="btn-tbl-action" onclick="openOrderDetailModal('${o.orderId}')">View Order</button>
              </div>
            </div>
          `).join("")}
        </div>
      </div>
    `;
  }).join("");
}

// ================= 13. MODALS: ORDER DETAILS & EDIT =================

window.openOrderDetailModal = function (orderId) {
  const order = state.orders.find((o) => o.orderId === orderId);
  if (!order) return;

  const channel = typeof getOrderChannel === "function" ? getOrderChannel(order) : (order.orderType || "DELIVERY");
  const isDineIn = channel === "DINE_IN";
  const isTakeaway = channel === "TAKEAWAY";
  const isPickupOrDineIn = isDineIn || isTakeaway;

  document.getElementById("modalOrderTitle").textContent = `Order #${order.orderId} Details`;
  document.getElementById("modalOrderSubtitle").textContent = `Placed on ${formatDateTime(order.createdAt)} • Slot: ${order.deliverySlot}`;

  const body = document.getElementById("modalOrderDetailBody");
  const footer = document.getElementById("modalOrderDetailFooter");

  body.innerHTML = `
    <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:14px; margin-bottom:16px;">
      <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
        <strong style="font-size:0.95rem; color:#0f172a;">👤 Customer: ${escapeHtml(order.customer.name)}</strong>
        <span style="font-size:0.85rem; font-weight:700; color:#047857;">📞 ${escapeHtml(order.customer.phone)}</span>
      </div>
      <div style="font-size:0.85rem; color:#334155; margin-bottom:4px;">
        ${isDineIn ? "🍽️ <strong>Dine-In:</strong>" : isTakeaway ? "🛍️ <strong>Takeaway:</strong>" : "📍 <strong>Delivery Address:</strong>"} ${escapeHtml(order.customer.address)}
      </div>
      <div style="font-size:0.8rem; color:#64748b;">
        ${isPickupOrDineIn ? `Channel: ${escapeHtml(order.customer.areaName || (isDineIn ? "Dine-In" : "Takeaway"))}` : `Landmark: ${escapeHtml(order.customer.landmark || "Not specified")} • Area: ${escapeHtml(order.customer.areaName || order.customer.areaId)}`}
      </div>
      ${order.kitchenNotes ? `<div style="font-size:0.8rem; color:#d97706; margin-top:6px; font-weight:600;">⚠️ Kitchen Notes: ${escapeHtml(order.kitchenNotes)}</div>` : ""}
    </div>

    <div style="margin-bottom:16px;">
      <h4 style="font-size:0.9rem; font-weight:700; margin-bottom:8px; text-transform:uppercase; color:#64748b;">Items Ordered</h4>
      <table style="width:100%; border-collapse:collapse; font-size:0.85rem;">
        <thead>
          <tr style="border-bottom:1px solid #e2e8f0; text-align:left; color:#64748b;">
            <th style="padding:6px 0;">QTY</th>
            <th style="padding:6px 0;">ITEM DESCRIPTION</th>
            <th style="padding:6px 0; text-align:right;">RATE</th>
            <th style="padding:6px 0; text-align:right;">AMOUNT</th>
          </tr>
        </thead>
        <tbody>
          ${(order.items || []).map((i) => `
            <tr style="border-bottom:1px solid #f1f5f9;">
              <td style="padding:8px 0; font-weight:700;">${i.qty} x</td>
              <td style="padding:8px 0;">${escapeHtml(i.name)}</td>
              <td style="padding:8px 0; text-align:right;">₹${i.price}</td>
              <td style="padding:8px 0; text-align:right; font-weight:700;">₹${i.lineTotal || (i.price * i.qty)}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>

    <div style="background:#f1f5f9; border-radius:8px; padding:12px 16px; margin-bottom:16px;">
      <div style="display:flex; justify-content:space-between; margin-bottom:4px; font-size:0.85rem;">
        <span>Items Subtotal:</span>
        <strong>₹${order.subtotal}</strong>
      </div>
      ${(!isPickupOrDineIn || (order.deliveryCharge || 0) > 0) ? `
      <div style="display:flex; justify-content:space-between; margin-bottom:4px; font-size:0.85rem;">
        <span>Delivery Fee (${escapeHtml(order.customer.areaName || "")}):</span>
        <strong>${order.deliveryCharge === 0 ? "FREE" : `₹${order.deliveryCharge}`}</strong>
      </div>` : ""}
      ${(!isDineIn || (order.packingCharge || 0) > 0) ? `
      <div style="display:flex; justify-content:space-between; margin-bottom:4px; font-size:0.85rem;">
        <span>Hygiene Packaging:</span>
        <strong>${(order.packingCharge !== undefined && order.packingCharge > 0) ? `₹${order.packingCharge}` : "FREE / Waived (₹0)"}</strong>
      </div>` : ""}
      ${Number(order.couponDiscount) > 0 ? `
      <div style="display:flex; justify-content:space-between; margin-bottom:4px; font-size:0.85rem; color:#059669;">
        <span>Discount${order.couponApplied ? ` (${escapeHtml(order.couponApplied)})` : ""}:</span>
        <strong>-₹${order.couponDiscount}</strong>
      </div>` : ""}
      ${(order.gstEnabled && order.gstAmount > 0) ? `
      <div style="display:flex; justify-content:space-between; margin-bottom:4px; font-size:0.85rem; color:#0369a1;">
        <span>GST (${order.gstRate || 5}% ${order.gstType === "INCLUSIVE" ? "incl." : "added"} • GSTIN: ${escapeHtml(order.gstNumber || "27AABCG4821M1Z5")}):</span>
        <strong>₹${order.gstAmount}</strong>
      </div>` : ""}
      <div style="display:flex; justify-content:space-between; padding-top:6px; border-top:1px solid #cbd5e1; font-size:1rem; color:#0f172a;">
        <strong>Grand Total (${order.payment.method}):</strong>
        <strong style="color:#064e3b; font-size:1.15rem;">₹${order.total}</strong>
      </div>
    </div>

    ${isPickupOrDineIn ? `
    <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 16px;">
      <strong style="font-size:0.9rem; color:#0f172a;">${isDineIn ? "🍽️ Dine-In Service" : "🛍️ Takeaway / Counter Pickup"}</strong>
      <span style="font-size:0.8rem; color:#64748b; display:block;">${escapeHtml(order.customer.areaName || (isDineIn ? "Table Order" : "Self Pickup"))} • No delivery rider required</span>
    </div>
    ` : `
    <div style="background:${order.partner?.ok === false || ["PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED"].includes(order.partner?.bookingStatus) ? "#fef2f2" : "#ecfdf5"}; border:1px solid ${order.partner?.ok === false || ["PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED"].includes(order.partner?.bookingStatus) ? "#fecaca" : "#a7f3d0"}; border-radius:8px; padding:12px 16px;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
        <div>
          <strong style="font-size:0.9rem; color:${order.partner?.ok === false || ["PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED"].includes(order.partner?.bookingStatus) ? "#991b1b" : "#065f46"};">🛵 Delivery Partner: ${escapeHtml(order.partner?.name || "Borzo Motorbike Fleet")}</strong>
          <span style="font-size:0.8rem; color:${order.partner?.ok === false || ["PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED"].includes(order.partner?.bookingStatus) ? "#b91c1c" : "#047857"}; display:block;">Bike: ${escapeHtml(order.partner?.bike || "2-Wheeler")}${order.partner?.phone ? ` • Rider Phone: ${escapeHtml(order.partner.phone)}` : ""}${order.otp ? ` • Borzo OTP: <strong>${escapeHtml(order.otp)}</strong>` : ""}</span>
        </div>
        ${order.partner?.trackingUrl && order.partner?.ok !== false ? `
          <a href="${order.partner.trackingUrl}" target="_blank" style="background:#047857; color:#fff; text-decoration:none; padding:6px 12px; border-radius:6px; font-size:0.8rem; font-weight:700;">
            📍 Live Map
          </a>
        ` : (order.partner?.ok === false || ["PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED"].includes(order.partner?.bookingStatus)) && !["Delivered", "Cancelled", "Rejected"].includes(order.status) ? `
          <button class="btn-tbl-action" style="background:#dc2626; color:#fff; font-weight:800; padding:6px 12px;" onclick="closeOrderDetailModal(); bookBorzoNow('${order.orderId}')">
            🚀 Retry Borzo Booking
          </button>
        ` : ""}
      </div>
    </div>
    `}
  `;

  const needsPayVerify =
    (order.status === "Payment Verification Pending" ||
      order.status === "Payment Pending" ||
      order.payment?.status === "AWAITING_OWNER_VERIFY" ||
      order.payment?.status === "PENDING_UPI_QR" ||
      order.pendingAddon?.status === "AWAITING_OWNER_VERIFY") &&
    order.status !== "Cancelled" &&
    order.status !== "Rejected";

  const isModalBorzoFailed = Boolean(
    order.partner &&
      (order.partner.ok === false ||
        ["PENDING_WALLET_TOPUP", "FAILED_MANUAL_NEEDED", "PENDING_DISPATCH", "SCHEDULED"].includes(order.partner.bookingStatus))
  );
  const canModalSendTracking =
    !["Delivered", "Cancelled", "Rejected", "Payment Pending", "Payment Verification Pending"].includes(order.status) &&
    !isModalBorzoFailed &&
    Boolean(order.partner?.trackingUrl);

  footer.innerHTML = `
    <button class="btn-cancel" onclick="closeOrderDetailModal()">Close</button>
    ${needsPayVerify ? `
      <button class="btn-tbl-action" style="background:#059669; color:#fff; font-weight:800;" onclick="closeOrderDetailModal(); verifyOrderPayment('${order.orderId}', 'APPROVE')">✅ Verify Paid</button>
      <button class="btn-tbl-action" style="background:#dc2626; color:#fff; font-weight:700;" onclick="closeOrderDetailModal(); verifyOrderPayment('${order.orderId}', 'REJECT')">❌ Not Paid</button>
    ` : ""}
    <button class="btn-tbl-action" onclick="openOrderEditModal('${order.orderId}')">✏️ Edit Order</button>
    <button class="btn-tbl-action kot" onclick="openKotModal('${order.orderId}')">🖨️ Print KOT</button>
    <button class="btn-tbl-action" style="background:#0284c7; color:#fff;" onclick="openOrderInvoice('${order.orderId}')">🧾 Customer Invoice</button>
    ${canModalSendTracking ? `
      <button class="btn-send-whatsapp" onclick="sendLiveTrackingWhatsApp('${order.orderId}')">📲 Send WhatsApp Tracking</button>
    ` : ""}
  `;

  document.getElementById("orderDetailModal")?.classList.remove("hidden");
};

window.closeOrderDetailModal = function () {
  document.getElementById("orderDetailModal")?.classList.add("hidden");
};

window.openOrderEditModal = function (orderId) {
  closeOrderDetailModal();
  const order = state.orders.find((o) => o.orderId === orderId);
  if (!order) return;

  document.getElementById("editOrderId").value = order.orderId;
  document.getElementById("editOrderSubtitle").textContent = `Editing Order #${order.orderId}`;
  document.getElementById("editCustomerName").value = order.customer.name;
  document.getElementById("editCustomerPhone").value = order.customer.phone;
  document.getElementById("editCustomerAddress").value = order.customer.address;
  document.getElementById("editCustomerLandmark").value = order.customer.landmark || "";
  document.getElementById("editDeliverySlot").value = order.deliverySlot;
  document.getElementById("editOrderStatus").value = order.status;
  const paySel = document.getElementById("editPaymentStatus");
  if (paySel) {
    const st = order.payment?.status || "PENDING_UPI_QR";
    paySel.value = [...paySel.options].some((o) => o.value === st) ? st : "PENDING_UPI_QR";
  }
  document.getElementById("editKitchenNotes").value = order.kitchenNotes || "";

  document.getElementById("orderEditModal")?.classList.remove("hidden");
};

window.closeOrderEditModal = function () {
  document.getElementById("orderEditModal")?.classList.add("hidden");
};

window.handleOrderEditSubmit = async function (e) {
  e.preventDefault();
  const orderId = document.getElementById("editOrderId").value;
  const payload = {
    name: document.getElementById("editCustomerName").value.trim(),
    phone: document.getElementById("editCustomerPhone").value.trim(),
    address: document.getElementById("editCustomerAddress").value.trim(),
    landmark: document.getElementById("editCustomerLandmark").value.trim(),
    deliverySlot: document.getElementById("editDeliverySlot").value.trim(),
    status: document.getElementById("editOrderStatus").value,
    paymentStatus: document.getElementById("editPaymentStatus").value,
    kitchenNotes: document.getElementById("editKitchenNotes").value.trim()
  };

  try {
    const res = await fetch(`/api/orders/${orderId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closeOrderEditModal();
      await fetchBootstrap();
      renderOrdersTable();
      alert(`✅ Order #${orderId} details saved!`);
    } else {
      alert(`⚠️ Could not update order: ${data.error || "Unknown error"}`);
    }
  } catch (err) {
    alert("Error saving order: " + err.message);
  }
};

// ================= 14. 80MM THERMAL KOT PRINT MODAL =================

window.openKotModal = function (orderId) {
  const order = state.orders.find((o) => o.orderId === orderId);
  if (!order) return;

  const kotArea = document.getElementById("kotPrintableArea");
  if (!kotArea) return;

  const sub = Number(order.subtotal) || 0;
  const disc = Number(order.couponDiscount) || 0;
  const deliv = Number(order.deliveryCharge) || 0;
  const pack = Number(order.packingCharge) || 0;
  const gst = Number(order.gstAmount) || 0;
  const halfGst = Math.round((gst / 2) * 100) / 100;
  const payStat = order.payment?.status === "PAID" ? "PAID" : (order.payment?.method || "COUNTER");

  kotArea.innerHTML = `
    <div class="kot-header-center">
      <img src="/gaavcurry-logo.png" alt="Gaav Curry" style="height:42px; width:auto; margin:0 auto 4px; display:block; object-fit:contain;" />
      <div style="font-weight:900; font-size:13px; letter-spacing:0.4px;">PARAMPARA FOODS</div>
      <h4 style="margin:2px 0;">GAAV CURRY • CHAV MAHARASHTRACHI</h4>
      <div style="font-size:10.5px;">Shop No 2, Chandivali Farm Rd, Powai, Mumbai - 400072</div>
      <div style="font-size:10.5px;">Tel: +91 7834001234</div>
      <div style="font-size:10.5px; font-weight:700; margin-top:2px;">GSTIN: ${escapeHtml(order.gstNumber || "27ABBFP6763D1Z6")}</div>
      <div style="font-size:10.5px; font-weight:700;">FSSAI: 11522013000289</div>
      <div style="font-weight:900; font-size:15px; margin:6px 0 2px; border-top:1px dashed #334155; padding-top:4px;">BILL / KOT #${escapeHtml(order.orderId)}</div>
      <div style="font-size:11px;">${escapeHtml(order.deliverySlot || order.orderType)} | ${formatDateTime(order.createdAt)}</div>
    </div>

    <div style="font-size:11.5px; line-height:1.4; margin-bottom:4px;">
      <div><strong>Customer:</strong> ${escapeHtml(order.customer?.name || "Guest")} (${escapeHtml(order.customer?.phone || "")})</div>
      <div><strong>Address:</strong> ${escapeHtml(order.customer?.address || "")}</div>
      ${order.kitchenNotes ? `<div style="font-weight:bold; margin-top:3px;">⚠️ NOTE: ${escapeHtml(order.kitchenNotes)}</div>` : ""}
    </div>

    <table class="kot-items-table" style="width:100%; border-collapse:collapse; font-size:11.5px;">
      <thead>
        <tr style="border-top:1px dashed #334155; border-bottom:1px dashed #334155;">
          <th style="text-align:left; padding:4px 0;">ITEM</th>
          <th style="text-align:center; padding:4px 4px;">QTY</th>
          <th style="text-align:right; padding:4px 4px;">RATE</th>
          <th style="text-align:right; padding:4px 0;">AMT</th>
        </tr>
      </thead>
      <tbody>
        ${(order.items || []).map((i) => {
          const rate = Number(i.price) || 0;
          const amt = Number(i.lineTotal ?? rate * (Number(i.qty) || 1));
          return `
            <tr>
              <td style="padding:3px 0; font-weight:700;">${escapeHtml(i.name)}</td>
              <td style="text-align:center; padding:3px 4px; font-weight:800;">${i.qty}</td>
              <td style="text-align:right; padding:3px 4px;">₹${rate}</td>
              <td style="text-align:right; padding:3px 0; font-weight:800;">₹${amt}</td>
            </tr>
          `;
        }).join("")}
      </tbody>
    </table>

    <div style="border-top:1px dashed #334155; margin-top:4px; padding-top:5px; font-size:11.5px; line-height:1.5;">
      <div style="display:flex; justify-content:space-between;"><span>Items Subtotal</span><span>₹${sub}</span></div>
      ${disc > 0 ? `<div style="display:flex; justify-content:space-between;"><span>Discount${order.couponApplied ? ` (${escapeHtml(order.couponApplied)})` : ""}</span><span>-₹${disc}</span></div>` : ""}
      ${deliv > 0 ? `<div style="display:flex; justify-content:space-between;"><span>Delivery Charge</span><span>+₹${deliv}</span></div>` : ""}
      ${pack > 0 ? `<div style="display:flex; justify-content:space-between;"><span>Packing Charge</span><span>+₹${pack}</span></div>` : ""}
      ${gst > 0 ? `<div style="display:flex; justify-content:space-between;"><span>CGST (2.5%) + SGST (2.5%)</span><span>+₹${gst} (${halfGst}+${halfGst})</span></div>` : ""}
      <div style="display:flex; justify-content:space-between; font-size:14px; font-weight:900; border-top:1px dashed #334155; border-bottom:1px dashed #334155; padding:4px 0; margin-top:4px;">
        <span>GRAND TOTAL (${escapeHtml(payStat)})</span>
        <span>₹${order.total}</span>
      </div>
    </div>

    <div class="kot-footer-center" style="margin-top:6px;">
      ${order.otp ? `<div style="font-size:14px; margin-bottom:3px;">DELIVERY OTP: <strong>${escapeHtml(order.otp)}</strong></div>` : ""}
      <div style="font-size:10.5px;">*** THANK YOU! VISIT AGAIN ***</div>
    </div>
  `;

  document.getElementById("kotModal")?.classList.remove("hidden");
};

window.closeKotModal = function () {
  document.getElementById("kotModal")?.classList.add("hidden");
};

// ================= 15. NOTIFICATIONS DRAWER =================

window.toggleNotifDrawer = function () {
  const drawer = document.getElementById("notifDrawer");
  if (!drawer) return;
  drawer.classList.toggle("hidden");
  if (!drawer.classList.contains("hidden")) {
    renderNotifList();
  }
};

window.closeNotifDrawer = function (e) {
  if (e) e.stopPropagation();
  document.getElementById("notifDrawer")?.classList.add("hidden");
};

window.openNotifQuickAction = function (actionType, targetValue) {
  closeNotifDrawer();
  if (actionType === "ORDER") {
    acknowledgeOrderBell(targetValue);
    switchTab("orders");
    setTimeout(() => {
      openOrderDetailModal(targetValue);
    }, 80);
  } else if (actionType === "CHAT") {
    switchTab("chat");
    if (targetValue) {
      setTimeout(() => {
        loadActiveChatThread(targetValue);
      }, 120);
    }
  } else if (actionType === "MENU") {
    switchTab("menu");
  }
};

function renderNotifList() {
  const container = document.getElementById("notifListContainer");
  if (!container) return;

  if (state.ownerNotifications.length === 0) {
    container.innerHTML = `<div style="text-align:center; padding:32px 16px; color:#64748b;">No new alerts in Admin Panel.</div>`;
    return;
  }

  container.innerHTML = state.ownerNotifications.map((notif) => {
    const t = String(notif.type || "");
    const isUrgent = ["BORZO_API_FAILED", "PORTER_API_FAILED", "LOW_BORZO_WALLET", "RUSH_AUTO_PAUSE"].includes(t);
    const isAction = ["VERIFY_UPI_PAYMENT", "PREORDER_WAKEUP", "TALK_TO_OWNER"].includes(t);
    const isSummary = ["DAILY_CLOSING_REPORT", "MORNING_FISH_SYNC"].includes(t);

    let borderStyle = "border-left: 4px solid #10b981; background: #ffffff;";
    if (isUrgent) borderStyle = "border-left: 4px solid #dc2626; background: #fef2f2;";
    else if (isAction) borderStyle = "border-left: 4px solid #d97706; background: #fffbeb;";
    else if (isSummary) borderStyle = "border-left: 4px solid #0284c7; background: #f0f9ff;";

    let actionBtnHtml = "";
    if (notif.orderId) {
      const safeId = escapeHtml(notif.orderId);
      const label =
        t === "VERIFY_UPI_PAYMENT"
          ? `✅ Review & Verify #${safeId} →`
          : t === "BORZO_API_FAILED"
          ? `🛵 Open #${safeId} & Retry Borzo →`
          : `📦 Open Order #${safeId} →`;
      actionBtnHtml = `<button class="btn-tbl-action" style="margin-top:7px; font-weight:700; background:#0f172a; color:#fff; padding:4px 10px;" onclick="openNotifQuickAction('ORDER', '${safeId}')">${label}</button>`;
    } else if (t === "TALK_TO_OWNER") {
      const extractedPhone = notif.phone || (String(notif.title || "").match(/\+?(\d{10,13})/) || [])[1] || "";
      const phoneDigits = String(extractedPhone).replace(/\D/g, "");
      actionBtnHtml = `<button class="btn-tbl-action" style="margin-top:7px; font-weight:700; background:#047857; color:#fff; padding:4px 10px;" onclick="openNotifQuickAction('CHAT', '${escapeHtml(phoneDigits)}')">💬 Open WhatsApp CRM →</button>`;
    } else if (t === "MORNING_FISH_SYNC") {
      actionBtnHtml = `<button class="btn-tbl-action" style="margin-top:7px; font-weight:700; background:#0284c7; color:#fff; padding:4px 10px;" onclick="openNotifQuickAction('MENU', '')">🐟 Update Fish & APS Menu →</button>`;
    }

    return `
      <div class="notif-card" style="${borderStyle}">
        <span class="notif-card-title">${escapeHtml(notif.title || "Alert")}</span>
        <p class="notif-card-msg" style="white-space:pre-line;">${escapeHtml(notif.message || "")}</p>
        ${actionBtnHtml}
        <span class="notif-card-time" style="display:block; margin-top:6px;">${formatDateTime(notif.createdAt)}</span>
      </div>
    `;
  }).join("");
}

window.clearAllNotifications = async function () {
  try {
    const res = await fetch("/api/notifications/clear", { method: "POST" });
    if (res.ok) {
      state.ownerNotifications = [];
      updateBadges();
      renderNotifList();
    }
  } catch (err) {
    console.error("Failed to clear notifications:", err);
  }
};

// ================= 16. UTILITY FUNCTIONS =================

function formatTime(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function formatDateTime(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function getInitials(name) {
  const clean = String(name || "").replace(/[\u200B-\u200F\uFEFF]/g, "").trim();
  if (!clean) return "GC";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const a = Array.from(parts[0])[0] || "";
    const b = Array.from(parts[1])[0] || "";
    return (a + b).toUpperCase() || "GC";
  }
  return Array.from(clean).slice(0, 2).join("").toUpperCase() || "GC";
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
function esc(str) {
  return escapeHtml(str);
}

window.closeModal = function (id) {
  document.getElementById(id)?.classList.add("hidden");
};

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    ["inventoryIngredientModal", "inventoryAdjustModal", "inventoryRecipeModal", "dineInQrModal"].forEach((id) => {
      document.getElementById(id)?.classList.add("hidden");
    });
  }
});

// ================= 17. KITCHEN DISPLAY SYSTEM (KDS) PREP BOARD & META BROADCASTS =================

state.kdsMode = false;

window.toggleKdsMode = function () {
  state.kdsMode = !state.kdsMode;
  const btn = document.getElementById("btnToggleKdsView");
  const kdsBox = document.getElementById("kdsBoardContainer");
  const tblWrap = document.getElementById("ordersTableWrapper");
  if (btn) {
    btn.textContent = state.kdsMode ? "📋 Switch to Table View" : "👨‍🍳 KDS Prep Board";
    btn.style.background = state.kdsMode ? "#059669" : "#0f172a";
  }
  if (kdsBox) kdsBox.classList.toggle("hidden", !state.kdsMode);
  if (tblWrap) tblWrap.classList.toggle("hidden", state.kdsMode);
  if (state.kdsMode) renderKdsBoard();
};

function renderKdsBoard() {
  const box = document.getElementById("kdsBoardContainer");
  if (!box) return;
  const active = (state.orders || []).filter(
    (o) => !["Payment Pending", "Payment Verification Pending", "Scheduled", "Delivered", "Cancelled", "Rejected"].includes(o.status)
  );
  if (active.length === 0) {
    box.innerHTML = `<div style="grid-column:1/-1; background:#fff; border:1px solid #e2e8f0; border-radius:14px; padding:32px; text-align:center; color:#64748b; font-weight:700;">👨‍🍳 Kitchen KDS Queue is Clear! Waiting for new live orders...</div>`;
    return;
  }

  box.innerHTML = active.map((o) => {
    const minsElapsed = Math.max(0, Math.floor((Date.now() - new Date(o.createdAt || 0).getTime()) / 60000));
    const isUrgent = minsElapsed >= 22 && o.status === "Preparing";
    const borderCol = isUrgent ? "#dc2626" : o.status === "Payment Verification Pending" ? "#d97706" : "#059669";
    const itemsHtml = (o.items || []).map(
      (i) => `<div style="font-size:0.94rem; font-weight:800; color:#0f172a; padding:4px 0; border-bottom:1px dashed #e2e8f0;">${i.qty} × ${escapeHtml(i.name)}</div>`
    ).join("");

    return `
      <div style="background:#fff; border:2px solid ${borderCol}; border-radius:14px; padding:14px; display:flex; flex-direction:column; justify-content:space-between; box-shadow:0 4px 12px rgba(15,23,42,0.05);">
        <div>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <strong style="font-size:1.05rem; color:#0f172a;">#${escapeHtml(o.orderId)}</strong>
            <span style="font-size:0.74rem; font-weight:800; padding:3px 9px; border-radius:999px; background:${isUrgent ? '#fee2e2' : '#f1f5f9'}; color:${isUrgent ? '#991b1b' : '#334155'};">⏱️ ${minsElapsed}m ago</span>
          </div>
          <div style="font-size:0.78rem; font-weight:700; color:#047857; margin-bottom:8px;">
            🕒 ${escapeHtml(o.deliverySlot || "Now")} • ${escapeHtml(o.status)}
          </div>
          <div style="margin-bottom:8px;">${itemsHtml}</div>
          ${o.kitchenNotes ? `<div style="background:#fef2f2; border:1px solid #fecaca; color:#991b1b; padding:6px 9px; border-radius:8px; font-size:0.8rem; font-weight:800; margin-bottom:8px;">🌶️ CHEF NOTE: ${escapeHtml(o.kitchenNotes)}</div>` : ""}
          ${o.payment?.proofUrl && o.payment.proofUrl.startsWith("/") ? `<a href="${escapeHtml(o.payment.proofUrl)}" target="_blank" style="font-size:0.76rem; color:#7c3aed; font-weight:800; display:inline-block; margin-bottom:8px;">📷 View UPI Screenshot ↗</a>` : ""}
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:6px;">
          ${o.status === "Order Received"
            ? `<button class="btn-tbl-action" style="flex:1; background:#0284c7; color:#fff; font-weight:800; padding:8px;" onclick="acknowledgeOrderBell('${o.orderId}'); quickUpdateStatus('${o.orderId}', 'Preparing')">👨‍🍳 Start Cooking</button>`
            : o.status === "Preparing"
            ? (o.orderType === "DINE_IN"
              ? `<button class="btn-tbl-action" style="flex:1; background:#059669; color:#fff; font-weight:800; padding:8px;" onclick="quickUpdateStatus('${o.orderId}', 'Delivered')">✅ Served</button>`
              : `<button class="btn-tbl-action" style="flex:1; background:#059669; color:#fff; font-weight:800; padding:8px;" onclick="quickUpdateStatus('${o.orderId}', 'Partner Picked Up')">${o.orderType === "TAKEAWAY" ? "🛍️ Ready for Pickup" : "🛵 Handed to Rider"}</button>`)
            : `<button class="btn-tbl-action" style="flex:1; background:#065f46; color:#fff; font-weight:800; padding:8px;" onclick="quickUpdateStatus('${o.orderId}', 'Delivered')">✅ Mark Delivered</button>`
          }
          <button class="btn-tbl-action kot" style="padding:8px 10px;" onclick="openKotModal('${o.orderId}')">🖨️ KOT</button>
        </div>
      </div>
    `;
  }).join("");
}

window.openBroadcastTemplateModal = function () {
  document.getElementById("broadcastTemplateModal")?.classList.remove("hidden");
};

window.closeBroadcastTemplateModal = function () {
  document.getElementById("broadcastTemplateModal")?.classList.add("hidden");
};

window.submitBroadcastTemplate = async function (e) {
  e.preventDefault();
  const templateName = document.getElementById("bcTemplateName")?.value.trim() || "";
  const languageCode = document.getElementById("bcTemplateLang")?.value.trim() || "en";
  const segment = document.getElementById("bcSegmentSelect")?.value || "VIP";
  const customPhones = document.getElementById("bcCustomPhones")?.value.trim() || "";
  const rawParams = document.getElementById("bcBodyParams")?.value.trim() || "";
  const bodyParams = rawParams ? rawParams.split(",").map((s) => s.trim()).filter(Boolean) : [];

  const btn = document.getElementById("btnSubmitBroadcast");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ Sending Broadcast...";
  }
  try {
    const res = await fetch("/api/marketing/broadcast-template", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ templateName, languageCode, segment, customPhones, bodyParams })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closeBroadcastTemplateModal();
      showDashboardToast(
        "📢 Broadcast Sent!",
        `Template '${data.templateName}' sent to ${data.sentCount}/${data.targetedCount} customer(s).`,
        "📢",
        6500
      );
    } else {
      alert("⚠️ " + (data.error || "Broadcast failed."));
    }
  } catch (err) {
    alert("Broadcast error: " + err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "🚀 Send Broadcast";
    }
  }
};

// ================= WHATSAPP CLOUD API SETUP =================
function renderWhatsappSetupStatus() {
  const wa = state.integrationReadiness?.whatsapp || {};
  const isConfigured = !!wa.isConfigured;

  const pulseEl = document.getElementById("sidebarWhatsappPulseValue");
  if (pulseEl) {
    pulseEl.textContent = isConfigured ? "Live 24/7" : "Not Set Up";
    pulseEl.className = `pulse-stat-value ${isConfigured ? "text-blue" : "text-amber"}`;
  }

  const footerEl = document.getElementById("sidebarWhatsappFooterStatus");
  if (footerEl) {
    footerEl.textContent = isConfigured ? "WhatsApp Meta API Connected" : "WhatsApp API is not set up";
  }

  const chatBanner = document.getElementById("waNotSetupBanner");
  if (chatBanner) {
    chatBanner.style.display = isConfigured ? "none" : "flex";
  }

  const waWarnBanner = document.getElementById("whatsappNotConnectedBanner");
  if (waWarnBanner) {
    const showWaWarn = state.authRole === "ADMIN" && !isConfigured;
    waWarnBanner.classList.toggle("hidden", !showWaWarn);
  }

  const fleetPill = document.getElementById("fleetWhatsappStatusPill");
  if (fleetPill) {
    fleetPill.textContent = isConfigured ? "Live 24/7" : "Not Connected";
    fleetPill.className = `telemetry-status-pill ${isConfigured ? "online" : "offline"}`;
  }

  const setupBanner = document.getElementById("waSetupStatusBanner");
  const setupTitle = document.getElementById("waSetupStatusTitle");
  const setupSub = document.getElementById("waSetupStatusSub");
  const setupBadge = document.getElementById("waSetupStatusBadge");
  if (setupBanner && setupTitle && setupSub && setupBadge) {
    if (isConfigured) {
      setupBanner.style.background = "#ecfdf5";
      setupBanner.style.borderColor = "#a7f3d0";
      setupBanner.style.color = "#065f46";
      setupTitle.textContent = "✅ WhatsApp Cloud API Connected";
      setupSub.textContent = `Live automation active${state.config?.botWhatsappNumber ? ` on ${state.config.botWhatsappNumber}` : ""}.`;
      setupBadge.style.background = "#d1fae5";
      setupBadge.style.color = "#065f46";
      setupBadge.textContent = "CONNECTED";
    } else {
      setupBanner.style.background = "#fef2f2";
      setupBanner.style.borderColor = "#fecaca";
      setupBanner.style.color = "#991b1b";
      setupTitle.textContent = "⚠️ WhatsApp API is not set up";
      setupSub.textContent = "Add your Phone Number ID, Access Token, and other Meta credentials below to activate live WhatsApp automation.";
      setupBadge.style.background = "#fee2e2";
      setupBadge.style.color = "#991b1b";
      setupBadge.textContent = "NOT CONFIGURED";
    }
  }
}

function showWaSetupFeedback(msg, isError = false) {
  const el = document.getElementById("waSetupFeedback");
  if (!el) return;
  el.style.display = "block";
  el.style.background = isError ? "#fef2f2" : "#ecfdf5";
  el.style.border = isError ? "1px solid #fecaca" : "1px solid #a7f3d0";
  el.style.color = isError ? "#991b1b" : "#065f46";
  el.textContent = msg;
}

window.toggleInputVisibility = function (inputId, btn) {
  const inp = document.getElementById(inputId);
  if (!inp) return;
  const isPass = inp.type === "password";
  inp.type = isPass ? "text" : "password";
  if (btn) btn.textContent = isPass ? "🙈" : "👁️";
};

window.copyWhatsappCallbackUrl = async function () {
  const el = document.getElementById("waSetupCallbackUrl");
  if (!el || !el.value) return;
  try {
    await navigator.clipboard.writeText(el.value);
    showWaSetupFeedback("📋 Webhook Callback URL copied to clipboard!");
  } catch {
    el.select();
    document.execCommand("copy");
    showWaSetupFeedback("📋 Webhook Callback URL copied!");
  }
};

window.loadWhatsappConfig = async function () {
  try {
    const res = await fetch("/api/admin/whatsapp-config");
    const data = await res.json();
    if (!res.ok || !data.ok) return;

    state.integrationReadiness = state.integrationReadiness || {};
    state.integrationReadiness.whatsapp = {
      ...(state.integrationReadiness.whatsapp || {}),
      isConfigured: data.isConfigured,
      statusLabel: data.statusLabel
    };
    renderWhatsappSetupStatus();

    const cfg = data.config || {};
    const cbEl = document.getElementById("waSetupCallbackUrl");
    if (cbEl) cbEl.value = data.webhookCallbackUrl || `${window.location.origin}/api/webhooks/whatsapp`;

    document.getElementById("waInputBotNumber").value = cfg.botWhatsappNumber || "";
    document.getElementById("waInputPhoneId").value = cfg.phoneNumberId || "";
    document.getElementById("waInputWabaId").value = cfg.wabaId || "";
    document.getElementById("waInputAppId").value = cfg.appId || "";
    document.getElementById("waInputVerifyToken").value = cfg.verifyToken || "";
    document.getElementById("waInputApiVersion").value = cfg.apiVersion || "v21.0";
    const tokEl = document.getElementById("waInputAccessToken");
    if (tokEl) {
      tokEl.value = "";
      tokEl.placeholder = cfg.hasAccessToken
        ? "•••••••• (Saved! Leave blank to keep existing token)"
        : "Paste Meta WhatsApp Access Token (EAA...)";
    }
    const secEl = document.getElementById("waInputAppSecret");
    if (secEl) {
      secEl.value = "";
      secEl.placeholder = cfg.hasAppSecret
        ? "•••••••• (Saved! Leave blank to keep)"
        : "Paste Meta App Secret (optional)";
    }

    const tokenHint = document.getElementById("waAccessTokenHint");
    if (tokenHint) {
      tokenHint.textContent = cfg.hasAccessToken
        ? `Saved token: ${cfg.accessTokenMasked} (leave blank to keep)`
        : "No access token saved yet.";
    }
    const secHint = document.getElementById("waAppSecretHint");
    if (secHint) {
      secHint.textContent = cfg.hasAppSecret
        ? `Saved secret: ${cfg.appSecretMasked} (leave blank to keep)`
        : "No app secret saved yet.";
    }
  } catch (err) {
    console.error("Failed to load WhatsApp config:", err);
  }
};

window.saveWhatsappConfig = async function (e) {
  if (e) e.preventDefault();
  try {
    const payload = {
      botWhatsappNumber: document.getElementById("waInputBotNumber").value.trim(),
      phoneNumberId: document.getElementById("waInputPhoneId").value.trim(),
      wabaId: document.getElementById("waInputWabaId").value.trim(),
      appId: document.getElementById("waInputAppId").value.trim(),
      appSecret: document.getElementById("waInputAppSecret").value.trim(),
      verifyToken: document.getElementById("waInputVerifyToken").value.trim(),
      accessToken: document.getElementById("waInputAccessToken").value.trim(),
      apiVersion: document.getElementById("waInputApiVersion").value.trim() || "v21.0"
    };

    const res = await fetch("/api/admin/whatsapp-config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      showWaSetupFeedback("⚠️ " + (data.error || "Failed to save WhatsApp config."), true);
      return;
    }

    state.integrationReadiness = data.integrationReadiness || state.integrationReadiness;
    state.config = state.config || {};
    state.config.botWhatsappNumber = payload.botWhatsappNumber;
    renderWhatsappSetupStatus();
    await loadWhatsappConfig();
    showWaSetupFeedback(
      data.isConfigured
        ? "✅ WhatsApp Cloud API saved & activated!"
        : "⚠️ Saved, but Access Token and Phone Number ID are both required to activate."
    );
  } catch (err) {
    showWaSetupFeedback("⚠️ Error: " + err.message, true);
  }
};

window.testWhatsappConnection = async function () {
  showWaSetupFeedback("🧪 Testing Meta Graph API connection...");
  try {
    const res = await fetch("/api/admin/whatsapp-config/test", { method: "POST" });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      showWaSetupFeedback("❌ " + (data.error || "Connection test failed."), true);
      return;
    }
    const info = data.phoneInfo || {};
    showWaSetupFeedback(`✅ Connected to Meta! Number: ${info.display_phone_number || "OK"} • Verified Name: ${info.verified_name || "Test"}`);
  } catch (err) {
    showWaSetupFeedback("❌ Test failed: " + err.message, true);
  }
};

window.clearWhatsappConfig = async function () {
  if (!(await appConfirm("Clear all WhatsApp API tokens, IDs, and bot number? Automation will switch to 'WhatsApp API is not set up'.", { title: "⚠️ Clear WhatsApp Config?", okText: "Clear Config" }))) return;
  try {
    const res = await fetch("/api/admin/whatsapp-config", { method: "DELETE" });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      showWaSetupFeedback("⚠️ " + (data.error || "Failed to clear WhatsApp config."), true);
      return;
    }
    state.integrationReadiness = data.integrationReadiness || state.integrationReadiness;
    state.config = state.config || {};
    state.config.botWhatsappNumber = "";
    renderWhatsappSetupStatus();
    await loadWhatsappConfig();
    showWaSetupFeedback("🗑️ All WhatsApp API credentials cleared. Status: WhatsApp API is not set up.");
  } catch (err) {
    showWaSetupFeedback("⚠️ Error: " + err.message, true);
  }
};

// ================= CAPACITOR ANDROID NATIVE BRIDGE (NO-OP ON DESKTOP/WEB) =================
(function initCapacitorAndroidBridge() {
  try {
    const cap = window.Capacitor;
    if (!cap || typeof cap.isNativePlatform !== "function" || !cap.isNativePlatform()) return;
    document.body.classList.add("is-android-app");

    const plugins = cap.Plugins || {};
    if (plugins.StatusBar) {
      plugins.StatusBar.setBackgroundColor({ color: "#064e3b" }).catch(() => {});
      plugins.StatusBar.setStyle({ style: "DARK" }).catch(() => {});
    }

    if (plugins.App && typeof plugins.App.addListener === "function") {
      plugins.App.addListener("backButton", () => {
        const openModals = Array.from(document.querySelectorAll(".modal-overlay:not(.hidden), #kotModal:not(.hidden), #orderDetailModal:not(.hidden), #notifDrawer:not(.hidden)"));
        if (openModals.length > 0) {
          openModals.forEach((m) => m.classList.add("hidden"));
          return;
        }
        const sidebar = document.getElementById("adminSidebar");
        if (sidebar && (sidebar.classList.contains("open") || sidebar.classList.contains("mobile-open"))) {
          if (typeof window.toggleAdminSidebar === "function") window.toggleAdminSidebar();
          return;
        }
        const chatMain = document.querySelector(".chat-workspace-main");
        if (state.activeTab === "chat" && chatMain && chatMain.classList.contains("mobile-thread-open") && typeof window.closeMobileChat === "function") {
          window.closeMobileChat();
          return;
        }
        const homeTab = state.authRole === "STAFF" ? "orders" : "analytics";
        if (state.activeTab !== homeTab && typeof window.switchTab === "function") {
          window.switchTab(homeTab);
          return;
        }
        plugins.App.exitApp();
      });
    }
  } catch (_) {}
})();

// ================= MOBILE PULL-TO-REFRESH & MICRO-HAPTICS (NO-OP ON DESKTOP) =================
(function initMobileSmoothUX() {
  if (typeof window === "undefined") return;
  document.addEventListener("click", (e) => {
    if (window.innerWidth > 768) return;
    if (e.target.closest(".mobile-nav-btn, .btn-action-primary, .btn-top-pause")) {
      try { if (navigator.vibrate) navigator.vibrate(8); } catch (_) {}
    }
  }, { passive: true });

  let startY = 0;
  let pulling = false;
  let refreshing = false;

  window.addEventListener("touchstart", (e) => {
    if (window.innerWidth > 768 || refreshing) return;
    const scroller = document.querySelector(".admin-main-viewport");
    const atTop = window.scrollY <= 2 && (!scroller || scroller.scrollTop <= 2);
    if (atTop && e.touches && e.touches.length === 1) {
      startY = e.touches[0].clientY;
      pulling = true;
    } else {
      pulling = false;
    }
  }, { passive: true });

  window.addEventListener("touchmove", (e) => {
    if (!pulling || refreshing || window.innerWidth > 768) return;
    const dy = (e.touches?.[0]?.clientY || 0) - startY;
    const pill = document.getElementById("mobilePullRefreshPill");
    if (pill && dy > 55) {
      pill.textContent = dy > 85 ? "🔄 Release to refresh" : "⬇️ Pull to refresh";
      pill.classList.add("visible");
    }
  }, { passive: true });

  window.addEventListener("touchend", async (e) => {
    if (!pulling || refreshing || window.innerWidth > 768) return;
    pulling = false;
    const endY = e.changedTouches?.[0]?.clientY || 0;
    const pill = document.getElementById("mobilePullRefreshPill");
    if (endY - startY > 85 && typeof window.fetchBootstrap === "function") {
      refreshing = true;
      if (pill) {
        pill.textContent = "🔄 Refreshing live data...";
        pill.classList.add("visible");
      }
      try { if (navigator.vibrate) navigator.vibrate(12); } catch (_) {}
      try {
        await window.fetchBootstrap();
      } catch (_) {}
      setTimeout(() => {
        pill?.classList.remove("visible");
        refreshing = false;
      }, 450);
    } else {
      pill?.classList.remove("visible");
    }
  }, { passive: true });
})();

window.deleteActiveChat = async function () {
  const phone = state.activeChatPhone;
  if (!phone) return;
  const label = state.activeChatThread?.name || state.activeChatThread?.customerName || `+${phone}`;
  if (!(await appConfirm(`Delete WhatsApp chat with ${label}? (Orders aur customer record safe rahenge.)`, { title: "🗑️ Delete Chat?", okText: "Delete Chat" }))) return;
  try {
    const res = await fetch(`/api/chats/${encodeURIComponent(phone)}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      alert("⚠️ " + (data.error || "Failed to delete chat."));
      return;
    }
    state.activeChatPhone = null;
    state.activeChatThread = null;
    const nameEl = document.getElementById("activeChatName");
    if (nameEl) nameEl.textContent = "Select a Customer to Chat";
    const phoneEl = document.getElementById("activeChatPhone");
    if (phoneEl) phoneEl.textContent = "Direct two-way Meta WhatsApp Cloud API messaging";
    const actionsEl = document.getElementById("activeChatActions");
    if (actionsEl) actionsEl.innerHTML = "";
    const msgArea = document.getElementById("chatMessagesArea");
    if (msgArea) {
      msgArea.innerHTML = `
        <div class="chat-placeholder">
          <span class="placeholder-icon">💬</span>
          <strong>Select a customer thread from the left</strong>
          <p>You can read incoming WhatsApp messages, reply in real-time, and send live Borzo tracking links directly to their WhatsApp!</p>
        </div>
      `;
    }
    if (typeof window.closeMobileChat === "function") window.closeMobileChat();
    if (typeof loadChatThreads === "function") await loadChatThreads();
  } catch (err) {
    alert("⚠️ Error deleting chat: " + err.message);
  }
};

// ================= KITCHEN RAW STOCK & DISH CONSUMPTION =================
let invState = {
  summary: {},
  ingredients: [],
  dishBreakdown: [],
  recipes: [],
  movements: [],
  activeSubTab: "stock"
};

function formatStockQty(amount, unit) {
  const num = Number(amount) || 0;
  if (unit === "g") {
    if (num >= 1000) return `${(num / 1000).toFixed(2)} kg (${Math.round(num).toLocaleString()} g)`;
    return `${Math.round(num)} g`;
  }
  if (unit === "ml") {
    if (num >= 1000) return `${(num / 1000).toFixed(2)} L (${Math.round(num).toLocaleString()} ml)`;
    return `${Math.round(num)} ml`;
  }
  return `${Math.round(num)} ${unit || "pcs"}`;
}

function formatCompactQty(amount, unit) {
  const num = Number(amount) || 0;
  if (unit === "g") {
    return num >= 1000 ? `${(num / 1000).toFixed(2)} kg` : `${Math.round(num)} g`;
  }
  if (unit === "ml") {
    return num >= 1000 ? `${(num / 1000).toFixed(2)} L` : `${Math.round(num)} ml`;
  }
  return `${Math.round(num)} ${unit || "pcs"}`;
}

window.switchInventorySubTab = function (subTab) {
  invState.activeSubTab = subTab;
  document.querySelectorAll("#invSubTabsBar .filter-pill").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-invtab") === subTab);
  });
  document.getElementById("invPanelStock").style.display = subTab === "stock" ? "block" : "none";
  document.getElementById("invPanelBreakdown").style.display = subTab === "breakdown" ? "block" : "none";
  document.getElementById("invPanelRecipes").style.display = subTab === "recipes" ? "block" : "none";
  document.getElementById("invPanelMovements").style.display = subTab === "movements" ? "block" : "none";
};

window.loadInventoryView = async function () {
  const period = document.getElementById("invPeriodSelect")?.value || "today";
  const ingredientId = document.getElementById("invBreakdownIngFilter")?.value || "";
  try {
    const res = await fetch(`/api/inventory?period=${encodeURIComponent(period)}&ingredientId=${encodeURIComponent(ingredientId)}`);
    const data = await res.json();
    if (!res.ok || !data.ok) return;

    invState.summary = data.summary || {};
    invState.ingredients = data.ingredients || [];
    invState.dishBreakdown = data.dishBreakdown || [];
    invState.recipes = data.recipes || [];
    invState.movements = data.movements || [];

    const s = invState.summary;
    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setTxt("invKpiChickenUsed", formatCompactQty(s.chickenUsedToday, "g"));
    setTxt("invKpiChickenLeft", `Remaining: ${formatCompactQty(s.chickenRemaining, "g")}`);
    setTxt("invKpiPaneerUsed", formatCompactQty(s.paneerUsedToday, "g"));
    setTxt("invKpiPaneerLeft", `Remaining: ${formatCompactQty(s.paneerRemaining, "g")}`);
    setTxt("invKpiMuttonUsed", formatCompactQty(s.muttonUsedToday, "g"));
    setTxt("invKpiMuttonLeft", `Remaining: ${formatCompactQty(s.muttonRemaining, "g")}`);

    const alertTotal = (s.lowStockCount || 0) + (s.outOfStockCount || 0);
    setTxt("invKpiAlerts", String(alertTotal));
    setTxt("invKpiTotalItems", `${s.totalIngredients || 0} total ingredients`);

    const badge = document.getElementById("sidebarInventoryLowBadge");
    if (badge) {
      badge.textContent = String(alertTotal);
      badge.style.display = alertTotal > 0 ? "inline-block" : "none";
    }

    // Populate ingredient filter dropdown in Breakdown sub-tab
    const filterSel = document.getElementById("invBreakdownIngFilter");
    if (filterSel) {
      const prev = filterSel.value;
      filterSel.innerHTML = `<option value="">All Raw Materials (Chicken, Paneer, Mutton...)</option>` +
        invState.ingredients.map((i) => `<option value="${esc(i.id)}">${esc(i.name)} (${esc(i.unit)})</option>`).join("");
      filterSel.value = prev;
    }

    renderInventoryStockTable();
    renderInventoryBreakdownTable();
    renderInventoryRecipesTable();
    renderInventoryMovementsTable();
  } catch (err) {
    console.error("Inventory load error:", err);
  }
};

window.renderInventoryStockTable = function () {
  const tbody = document.getElementById("invStockTableBody");
  if (!tbody) return;
  const q = (document.getElementById("invSearchInput")?.value || "").trim().toLowerCase();
  const cat = document.getElementById("invCategoryFilter")?.value || "ALL";

  const rows = invState.ingredients.filter((i) => {
    if (cat !== "ALL" && i.category !== cat) return false;
    if (q && !i.name.toLowerCase().includes(q) && !i.category.toLowerCase().includes(q)) return false;
    return true;
  });

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:24px; color:#64748b;">No ingredients match your filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((i) => {
    const statusBadge = i.isOutOfStock
      ? `<span class="status-badge" style="background:#fee2e2; color:#991b1b;">OUT OF STOCK</span>`
      : i.isLowStock
        ? `<span class="status-badge" style="background:#fef3c7; color:#92400e;">LOW STOCK</span>`
        : `<span class="status-badge" style="background:#dcfce7; color:#166534;">OK</span>`;

    return `
      <tr>
        <td>
          <strong>${esc(i.name)}</strong>
          <div style="font-size:0.72rem; color:#64748b;">Used in ${i.dishCount} dish(es) &bull; Alert below ${formatCompactQty(i.lowStockThreshold, i.unit)}</div>
        </td>
        <td>${esc(i.category)}</td>
        <td><strong>${formatStockQty(i.currentStock, i.unit)}</strong></td>
        <td>${formatCompactQty(i.usedToday, i.unit)}</td>
        <td>${formatCompactQty(i.usedPeriod, i.unit)}</td>
        <td>${statusBadge}</td>
        <td class="admin-only-el" style="white-space:nowrap;">
          <button type="button" class="btn-outline" style="padding:4px 8px; font-size:0.75rem; border-color:#16a34a; color:#166534;" onclick="openAdjustStockModal('${esc(i.id)}', 'RESTOCK')">+ Restock</button>
          <button type="button" class="btn-outline" style="padding:4px 8px; font-size:0.75rem; border-color:#f59e0b; color:#92400e;" onclick="openAdjustStockModal('${esc(i.id)}', 'WASTAGE')">- Wastage</button>
          <button type="button" class="btn-outline" style="padding:4px 8px; font-size:0.75rem;" onclick="openIngredientModal('${esc(i.id)}')">✏️</button>
          <button type="button" class="btn-outline" style="padding:4px 8px; font-size:0.75rem; border-color:#fca5a5; color:#991b1b;" onclick="deleteIngredientById('${esc(i.id)}', '${esc(i.name)}')">🗑️</button>
        </td>
      </tr>
    `;
  }).join("");
};

window.renderInventoryBreakdownTable = function () {
  const tbody = document.getElementById("invBreakdownTableBody");
  if (!tbody) return;
  const rows = invState.dishBreakdown || [];
  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:24px; color:#64748b;">No dish consumption recorded for this period yet. Place a test or live order to see exact dish-wise Chicken/Paneer usage!</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((r) => {
    const perPlate = r.platesSold > 0 ? r.totalConsumed / r.platesSold : 0;
    return `
      <tr>
        <td><strong>${esc(r.dishName)}</strong></td>
        <td><strong>${r.platesSold}</strong></td>
        <td>${esc(r.ingredientName)}</td>
        <td><strong style="color:#0369a1;">${formatStockQty(r.totalConsumed, r.unit)}</strong></td>
        <td>${formatCompactQty(perPlate, r.unit)} / plate</td>
      </tr>
    `;
  }).join("");
};

window.renderInventoryRecipesTable = function () {
  const tbody = document.getElementById("invRecipesTableBody");
  if (!tbody) return;
  const q = (document.getElementById("invRecipeSearchInput")?.value || "").trim().toLowerCase();
  const rows = (invState.recipes || []).filter((r) => !q || r.dishName.toLowerCase().includes(q) || r.category.toLowerCase().includes(q));

  tbody.innerHTML = rows.map((r) => {
    const ingList = (r.ingredients || []).length > 0
      ? r.ingredients.map((x) => `<span style="display:inline-block; background:#f1f5f9; border:1px solid #cbd5e1; border-radius:6px; padding:2px 8px; margin:2px; font-size:0.76rem; font-weight:600;">${esc(x.ingredientName)}: <strong>${x.quantity} ${esc(x.unit)}</strong></span>`).join(" ")
      : `<span style="color:#94a3b8; font-size:0.78rem;">No recipe mapped</span>`;

    return `
      <tr>
        <td><strong>${esc(r.dishName)}</strong> <span style="font-size:0.74rem; color:#64748b;">(₹${r.price})</span></td>
        <td>${esc(r.category)}</td>
        <td>${ingList}</td>
        <td class="admin-only-el">
          <button type="button" class="btn-outline" style="padding:5px 10px; font-size:0.78rem;" onclick="openEditRecipeModal('${esc(r.dishId)}')">✏️ Edit Recipe</button>
        </td>
      </tr>
    `;
  }).join("");
};

window.renderInventoryMovementsTable = function () {
  const tbody = document.getElementById("invMovementsTableBody");
  if (!tbody) return;
  const rows = invState.movements || [];
  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:24px; color:#64748b;">No stock movements yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((m) => {
    const delta = Number(m.quantity_delta) || 0;
    const ing = invState.ingredients.find((x) => x.id === m.ingredient_id);
    const unit = ing?.unit || "g";
    const deltaColor = delta >= 0 ? "#166534" : "#b91c1c";
    const deltaStr = `${delta >= 0 ? "+" : "-"}${formatCompactQty(Math.abs(delta), unit)}`;
    const t = new Date(m.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
    return `
      <tr>
        <td style="font-size:0.76rem; color:#475569;">${esc(t)}</td>
        <td><span class="status-badge" style="background:#f1f5f9; color:#0f172a;">${esc(m.movement_type)}</span></td>
        <td><strong>${esc(m.ingredient_name)}</strong></td>
        <td><strong style="color:${deltaColor};">${deltaStr}</strong></td>
        <td>${formatCompactQty(m.balance_after, unit)}</td>
        <td style="font-size:0.78rem;">${esc(m.note || "")}</td>
      </tr>
    `;
  }).join("");
};

let pendingDishIngredientTarget = null;

window.openNewIngredientFromDishModal = function (targetContainerId) {
  pendingDishIngredientTarget = targetContainerId || null;
  openIngredientModal("");
};

window.openIngredientModal = function (id = "") {
  if (id) pendingDishIngredientTarget = null;
  const ing = id ? (invState.ingredients || state.inventoryIngredients || []).find((x) => x.id === id) : null;
  document.getElementById("invIngModalTitle").textContent = ing ? "✏️ Edit Ingredient" : "➕ Add Kitchen Ingredient";
  document.getElementById("invIngId").value = ing ? ing.id : "";
  document.getElementById("invIngName").value = ing ? ing.name : "";
  document.getElementById("invIngCategory").value = ing ? ing.category : "Poultry & Meat";
  document.getElementById("invIngUnit").value = ing ? ing.unit : "pcs";
  document.getElementById("invIngStock").value = ing ? ing.currentStock : 0;
  document.getElementById("invIngThreshold").value = ing ? ing.lowStockThreshold : 10;
  document.getElementById("inventoryIngredientModal").classList.remove("hidden");
};

window.submitIngredientModal = async function (e) {
  e.preventDefault();
  const payload = {
    id: document.getElementById("invIngId").value || undefined,
    name: document.getElementById("invIngName").value.trim(),
    category: document.getElementById("invIngCategory").value,
    unit: document.getElementById("invIngUnit").value,
    currentStock: Number(document.getElementById("invIngStock").value) || 0,
    lowStockThreshold: Number(document.getElementById("invIngThreshold").value) || 0
  };
  const res = await fetch("/api/inventory/ingredients", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok || !data.ok) return alert("⚠️ " + (data.error || "Failed to save ingredient"));
  closeModal("inventoryIngredientModal");
  await loadInventoryView();
  state.inventoryIngredients = invState.ingredients || state.inventoryIngredients || [];

  if (pendingDishIngredientTarget) {
    const targetId = pendingDishIngredientTarget;
    pendingDishIngredientTarget = null;
    const created = (state.inventoryIngredients || []).find(
      (x) => (data.ingredient?.id && x.id === data.ingredient.id) || x.name.toLowerCase() === payload.name.toLowerCase()
    );
    document.querySelectorAll(`#${targetId} .dm-ing-select`).forEach((sel) => {
      const prev = sel.value;
      sel.innerHTML = (state.inventoryIngredients || [])
        .map((i) => `<option value="${esc(i.id)}" ${i.id === prev ? "selected" : ""}>${esc(i.name)} (${esc(i.unit)})</option>`)
        .join("");
    });
    if (created) {
      addDishModalRecipeRow(targetId, created.id, 1);
    }
    showDashboardToast("✅ Ingredient Added", `${payload.name} Kitchen Stock mein add ho gaya & Dish mein select kar diya!`, "📦", 4000);
  }
};

window.deleteIngredientById = async function (id, name) {
  if (!(await appConfirm(`Delete ingredient '${name}' and remove it from all dish recipes?`, { title: "🗑️ Delete Ingredient?", okText: "Delete" }))) return;
  const res = await fetch(`/api/inventory/ingredients/${encodeURIComponent(id)}`, { method: "DELETE" });
  const data = await res.json();
  if (!res.ok || !data.ok) return alert("⚠️ " + (data.error || "Failed to delete"));
  await loadInventoryView();
};

window.openAdjustStockModal = function (id, type) {
  const ing = invState.ingredients.find((x) => x.id === id);
  if (!ing) return;
  document.getElementById("invAdjIngId").value = id;
  document.getElementById("invAdjType").value = type;
  document.getElementById("invAdjBaseUnit").value = ing.unit;
  document.getElementById("invAdjModalTitle").textContent = type === "RESTOCK" ? "➕ Restock Kitchen Item" : "➖ Record Wastage / Deduction";
  document.getElementById("invAdjIngLabel").textContent = `${ing.name} (Current: ${formatStockQty(ing.currentStock, ing.unit)})`;
  document.getElementById("invAdjQty").value = "";
  document.getElementById("invAdjNote").value = "";

  const multSel = document.getElementById("invAdjUnitMult");
  if (ing.unit === "g") {
    multSel.innerHTML = `<option value="1000">kg (1000 g)</option><option value="1">g</option>`;
  } else if (ing.unit === "ml") {
    multSel.innerHTML = `<option value="1000">L (1000 ml)</option><option value="1">ml</option>`;
  } else {
    multSel.innerHTML = `<option value="1">${esc(ing.unit)}</option>`;
  }
  multSel.dataset.prevMult = multSel.value || "1";
  updateAdjQtyStep(false);
  document.getElementById("inventoryAdjustModal").classList.remove("hidden");
};

window.updateAdjQtyStep = function (shouldConvert = true) {
  const baseUnit = document.getElementById("invAdjBaseUnit")?.value || "g";
  const multSel = document.getElementById("invAdjUnitMult");
  const mult = Number(multSel?.value || 1);
  const prevMult = Number(multSel?.dataset.prevMult || mult);
  const qtyEl = document.getElementById("invAdjQty");
  const chipsEl = document.getElementById("invAdjQuickChips");

  if (shouldConvert && qtyEl && qtyEl.value !== "" && prevMult !== mult) {
    const curVal = Number(qtyEl.value);
    if (!Number.isNaN(curVal)) {
      qtyEl.value = Math.round(((curVal * prevMult) / mult) * 10000) / 10000;
    }
  }
  if (multSel) multSel.dataset.prevMult = String(mult);

  if (qtyEl) {
    if (mult === 1000) {
      qtyEl.step = "0.1";
      qtyEl.min = "0.1";
      qtyEl.placeholder = "e.g. 0.5 or 1.0 (0.1 = 100" + baseUnit + ")";
    } else if (baseUnit === "g" || baseUnit === "ml") {
      qtyEl.step = "100";
      qtyEl.min = "1";
      qtyEl.placeholder = "e.g. 100, 250, 500";
    } else {
      qtyEl.step = "1";
      qtyEl.min = "1";
      qtyEl.placeholder = "e.g. 5";
    }
  }
  if (chipsEl) {
    let presets = [];
    if (baseUnit === "ml") {
      presets = mult === 1000
        ? [{ label: "+100 ml (0.1L)", v: 0.1 }, { label: "+250 ml", v: 0.25 }, { label: "+500 ml", v: 0.5 }, { label: "+1 L", v: 1 }, { label: "+5 L", v: 5 }]
        : [{ label: "+100 ml", v: 100 }, { label: "+250 ml", v: 250 }, { label: "+500 ml", v: 500 }, { label: "+1000 ml", v: 1000 }];
    } else if (baseUnit === "g") {
      presets = mult === 1000
        ? [{ label: "+100 g (0.1kg)", v: 0.1 }, { label: "+250 g", v: 0.25 }, { label: "+500 g", v: 0.5 }, { label: "+1 kg", v: 1 }, { label: "+5 kg", v: 5 }]
        : [{ label: "+100 g", v: 100 }, { label: "+250 g", v: 250 }, { label: "+500 g", v: 500 }, { label: "+1000 g", v: 1000 }];
    } else {
      presets = [{ label: "+1", v: 1 }, { label: "+5", v: 5 }, { label: "+10", v: 10 }, { label: "+25", v: 25 }];
    }
    chipsEl.innerHTML = presets
      .map((p) => `<button type="button" class="filter-pill" style="padding:4px 10px; font-size:0.75rem;" onclick="addAdjQtyPreset(${p.v})">${p.label}</button>`)
      .join("");
  }
};

window.addAdjQtyPreset = function (val) {
  const qtyEl = document.getElementById("invAdjQty");
  if (!qtyEl) return;
  const cur = Number(qtyEl.value || 0);
  qtyEl.value = Math.round((cur + val) * 1000) / 1000;
};

window.submitAdjustStockModal = async function (e) {
  e.preventDefault();
  const id = document.getElementById("invAdjIngId").value;
  const type = document.getElementById("invAdjType").value;
  const qty = Number(document.getElementById("invAdjQty").value) || 0;
  const mult = Number(document.getElementById("invAdjUnitMult").value) || 1;
  const note = document.getElementById("invAdjNote").value.trim();
  const delta = (type === "RESTOCK" ? 1 : -1) * qty * mult;

  const res = await fetch(`/api/inventory/ingredients/${encodeURIComponent(id)}/adjust`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ delta, movementType: type, note })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) return alert("⚠️ " + (data.error || "Adjustment failed"));
  closeModal("inventoryAdjustModal");
  await loadInventoryView();
};

window.openEditRecipeModal = function (dishId) {
  const recipe = invState.recipes.find((r) => r.dishId === dishId);
  if (!recipe) return;
  document.getElementById("invRecipeDishId").value = dishId;
  document.getElementById("invRecipeModalTitle").textContent = `📋 Edit Recipe: ${recipe.dishName}`;
  const container = document.getElementById("invRecipeRows");
  container.innerHTML = "";
  const items = recipe.ingredients && recipe.ingredients.length > 0 ? recipe.ingredients : [{ ingredientId: invState.ingredients[0]?.id || "", quantity: 100 }];
  for (const item of items) {
    addRecipeRow(item.ingredientId, item.quantity);
  }
  document.getElementById("inventoryRecipeModal").classList.remove("hidden");
};

window.addRecipeRow = function (selectedIngId = "", qty = "") {
  const container = document.getElementById("invRecipeRows");
  const row = document.createElement("div");
  row.className = "inv-recipe-row";
  row.style.cssText = "display:flex; gap:8px; align-items:center;";
  const options = invState.ingredients.map((i) => `<option value="${esc(i.id)}" ${i.id === selectedIngId ? "selected" : ""}>${esc(i.name)} (${esc(i.unit)})</option>`).join("");
  row.innerHTML = `
    <select class="rec-ing-select" style="flex:2; padding:8px; border:1px solid #cbd5e1; border-radius:8px;">${options}</select>
    <input type="number" step="1" min="1" class="rec-qty-input" value="${qty}" placeholder="Qty per plate" style="flex:1; padding:8px; border:1px solid #cbd5e1; border-radius:8px;" />
    <button type="button" onclick="this.parentElement.remove()" style="padding:7px 10px; border:1px solid #fca5a5; background:#fef2f2; color:#991b1b; border-radius:8px; cursor:pointer;">✕</button>
  `;
  const selEl = row.querySelector(".rec-ing-select");
  const inpEl = row.querySelector(".rec-qty-input");
  syncRecipeQtyInputStep(selEl, inpEl, invState.ingredients);
  selEl.addEventListener("change", () => syncRecipeQtyInputStep(selEl, inpEl, invState.ingredients));
  inpEl.addEventListener("blur", () => syncRecipeQtyInputStep(selEl, inpEl, invState.ingredients));
  container.appendChild(row);
};

window.saveDishRecipeModal = async function () {
  const dishId = document.getElementById("invRecipeDishId").value;
  const items = [];
  document.querySelectorAll("#invRecipeRows .inv-recipe-row").forEach((row) => {
    const ingredientId = row.querySelector(".rec-ing-select")?.value;
    let quantity = Number(row.querySelector(".rec-qty-input")?.value);
    const ing = (invState.ingredients || []).find((i) => i.id === ingredientId);
    if (isPiecesIngredientUnit(ing?.unit) && Number.isFinite(quantity) && quantity > 0) {
      quantity = Math.max(1, Math.round(quantity));
    }
    if (ingredientId && Number.isFinite(quantity) && quantity > 0) {
      items.push({ ingredientId, quantity });
    }
  });
  const res = await fetch(`/api/inventory/recipes/${encodeURIComponent(dishId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) return alert("⚠️ " + (data.error || "Failed to save recipe"));
  closeModal("inventoryRecipeModal");
  await loadInventoryView();
};

// ================= MONEY REPORT & FULL ITEM REPORT =================
let repState = {
  money: null,
  items: null,
  activeSubTab: "money"
};

function getReportQueryParams() {
  const tf = document.getElementById("repTimeframeSelect")?.value || "month";
  const from = document.getElementById("repFromDate")?.value || "";
  const to = document.getElementById("repToDate")?.value || "";
  const params = new URLSearchParams();
  params.set("timeframe", tf === "custom" ? "all" : tf);
  if (tf === "custom" && from) params.set("from", from);
  if (tf === "custom" && to) params.set("to", to);
  return params.toString();
}

window.onReportTimeframeChange = function () {
  const tf = document.getElementById("repTimeframeSelect")?.value || "month";
  const showCustom = tf === "custom";
  const f = document.getElementById("repFromDate");
  const t = document.getElementById("repToDate");
  if (f) f.style.display = showCustom ? "inline-block" : "none";
  if (t) t.style.display = showCustom ? "inline-block" : "none";
  if (!showCustom) loadReportsView();
};

window.switchReportSubTab = function (sub) {
  repState.activeSubTab = sub;
  document.querySelectorAll("#repSubTabsBar .filter-pill").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-reptab") === sub);
  });
  const mEl = document.getElementById("repPanelMoney");
  const iEl = document.getElementById("repPanelItems");
  const eEl = document.getElementById("repPanelExpenses");
  if (mEl) mEl.style.display = sub === "money" ? "block" : "none";
  if (iEl) iEl.style.display = sub === "items" ? "block" : "none";
  if (eEl) eEl.style.display = sub === "expenses" ? "block" : "none";
};

window.downloadMoneyReportExcel = function () {
  const tok = encodeURIComponent(sessionStorage.getItem("gc_owner_token") || "");
  window.location.href = `/api/reports/money/export?${getReportQueryParams()}&token=${tok}`;
};

window.downloadItemReportExcel = function () {
  const tok = encodeURIComponent(sessionStorage.getItem("gc_owner_token") || "");
  window.location.href = `/api/reports/items/export?${getReportQueryParams()}&token=${tok}`;
};

window.loadReportsView = async function () {
  const qs = getReportQueryParams();
  const expDateEl = document.getElementById("expDateInput");
  if (expDateEl && !expDateEl.value) {
    expDateEl.value = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  }
  try {
    const [mRes, iRes, eRes] = await Promise.all([
      fetch(`/api/reports/money?${qs}`),
      fetch(`/api/reports/items?${qs}`),
      fetch(`/api/expenses?${qs}`)
    ]);
    const [mData, iData, eData] = await Promise.all([mRes.json(), iRes.json(), eRes.json()]);
    if (mRes.ok && mData.ok) {
      repState.money = mData;
      renderMoneyReportTables();
    }
    if (iRes.ok && iData.ok) {
      repState.items = iData;
      renderFullItemReportTables();
    }
    if (eRes.ok && eData.ok) {
      repState.expenses = eData;
      renderExpensesReportTable();
    }
  } catch (err) {
    console.error("Failed to load reports:", err);
  }
};

function renderExpensesReportTable() {
  const d = repState.expenses || {};
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt("repExpBorzo", `₹${(d.borzoActualSpent || 0).toLocaleString("en-IN")}`);
  setTxt("repExpManual", `₹${(d.manualExpensesTotal || 0).toLocaleString("en-IN")}`);
  setTxt("repExpTotal", `₹${(d.totalAllExpenses || 0).toLocaleString("en-IN")}`);

  const tbody = document.getElementById("repExpensesTableBody");
  if (!tbody) return;
  const rows = [
    ...(d.expenses || []).map((e) => ({ ...e, isAuto: false })),
    ...(d.borzoExpenses || []).map((e) => ({ ...e, isAuto: true }))
  ].sort((a, b) => String(b.dateIst || "").localeCompare(String(a.dateIst || "")));

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:20px; color:#64748b;">No expenses recorded in this period yet. Add kitchen bills above!</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((r) => `
    <tr>
      <td>${escapeHtml(r.dateIst || "")}</td>
      <td><span class="status-pill ${r.isAuto ? "status-picked" : "status-preparing"}">${escapeHtml(r.category)}</span></td>
      <td>${escapeHtml(r.description)}</td>
      <td>${escapeHtml(r.paymentMode || "UPI")}</td>
      <td>₹${Number(r.gstPaid || 0).toLocaleString("en-IN")}</td>
      <td><strong style="color:#b91c1c;">₹${Number(r.amount || 0).toLocaleString("en-IN")}</strong></td>
      <td>
        ${r.isAuto
          ? `<span style="font-size:0.72rem; color:#64748b;">Auto (Borzo)</span>`
          : `<button type="button" class="btn-tbl-action" style="color:#ef4444;" onclick="deleteExpenseEntry('${escapeHtml(r.id)}')">🗑️</button>`}
      </td>
    </tr>
  `).join("");
}

window.submitNewExpense = async function (e) {
  e.preventDefault();
  const payload = {
    dateIst: document.getElementById("expDateInput")?.value || "",
    category: document.getElementById("expCategoryInput")?.value || "Raw Material (Chicken/Mutton/Veg)",
    description: document.getElementById("expDescInput")?.value.trim() || "",
    amount: Number(document.getElementById("expAmountInput")?.value || 0),
    gstPaid: Number(document.getElementById("expGstInput")?.value || 0),
    paymentMode: document.getElementById("expModeInput")?.value || "UPI"
  };
  try {
    const res = await fetch("/api/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      document.getElementById("expDescInput").value = "";
      document.getElementById("expAmountInput").value = "";
      document.getElementById("expGstInput").value = "0";
      await loadReportsView();
    } else {
      alert("⚠️ " + (data.error || "Could not save expense"));
    }
  } catch (err) {
    alert("Error: " + err.message);
  }
};

window.deleteExpenseEntry = async function (id) {
  if (!(await appConfirm("Delete this expense entry?", { title: "🗑️ Delete Expense?", okText: "Delete" }))) return;
  try {
    const res = await fetch(`/api/expenses/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) await loadReportsView();
  } catch (err) {
    alert("Error: " + err.message);
  }
};

function renderMoneyReportTables() {
  const m = repState.money;
  if (!m) return;
  const s = m.summary || {};
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt("repMoneyGross", `₹${(s.grossSales || 0).toLocaleString("en-IN")}`);
  setTxt("repMoneyOrders", `${s.validOrdersCount || 0} valid (${s.cancelledOrdersCount || 0} cancelled)`);
  setTxt("repMoneyPaid", `₹${(s.paidRevenue || 0).toLocaleString("en-IN")}`);
  setTxt("repMoneyPending", `Pending: ₹${(s.pendingRevenue || 0).toLocaleString("en-IN")}`);
  setTxt("repMoneyIngCost", `₹${(s.estimatedIngredientCost || 0).toLocaleString("en-IN")}`);
  setTxt("repMoneyDiscounts", `Discounts: ₹${(s.discountsGiven || 0).toLocaleString("en-IN")}`);
  setTxt("repMoneyProfit", `₹${(s.estimatedGrossProfit || 0).toLocaleString("en-IN")}`);
  setTxt("repMoneyDeliveryNet", `Delivery Net: ₹${(s.deliveryNet || 0).toLocaleString("en-IN")}`);

  const payBody = document.getElementById("repPaymentBody");
  if (payBody) {
    const rows = m.paymentBreakdown || [];
    payBody.innerHTML = rows.length
      ? rows.map((r) => `
          <tr>
            <td><strong>${esc(r.method)}</strong></td>
            <td>${r.orderCount}</td>
            <td style="color:#166534;">₹${r.paidAmount.toLocaleString("en-IN")}</td>
            <td style="color:#b45309;">₹${r.pendingAmount.toLocaleString("en-IN")}</td>
            <td><strong>₹${r.totalAmount.toLocaleString("en-IN")}</strong></td>
          </tr>
        `).join("")
      : `<tr><td colspan="5" style="text-align:center; color:#64748b; padding:16px;">No orders in this period.</td></tr>`;
  }

  const dailyBody = document.getElementById("repDailyBody");
  if (dailyBody) {
    const rows = m.dailyTrend || [];
    dailyBody.innerHTML = rows.length
      ? rows.slice(-14).reverse().map((r) => `
          <tr>
            <td><strong>${esc(r.date)}</strong></td>
            <td>${r.orders}</td>
            <td>₹${r.grossSales.toLocaleString("en-IN")}</td>
            <td>₹${r.ingredientCost.toLocaleString("en-IN")}</td>
            <td style="color:${r.estProfit >= 0 ? "#166534" : "#b91c1c"}; font-weight:700;">₹${r.estProfit.toLocaleString("en-IN")}</td>
          </tr>
        `).join("")
      : `<tr><td colspan="5" style="text-align:center; color:#64748b; padding:16px;">No daily trend data.</td></tr>`;
  }

  const ledgerBody = document.getElementById("repOrderLedgerBody");
  if (ledgerBody) {
    const rows = m.orderLedger || [];
    ledgerBody.innerHTML = rows.length
      ? rows.map((o) => `
          <tr>
            <td><strong>#${esc(o.orderId)}</strong></td>
            <td style="font-size:0.78rem;">${esc(o.dateIst)}</td>
            <td>${esc(o.customerName)}<div style="font-size:0.72rem; color:#64748b;">${esc(o.customerPhone)}</div></td>
            <td><span class="status-badge">${esc(o.status)}</span></td>
            <td>${esc(o.paymentMethod)} <span style="font-size:0.72rem; color:${o.paymentStatus === "PAID" ? "#166534" : "#b45309"}; font-weight:700;">(${esc(o.paymentStatus)})</span></td>
            <td>₹${o.subtotal}</td>
            <td>₹${o.discount}</td>
            <td>₹${o.delivery + o.packing}</td>
            <td><strong>₹${o.total}</strong></td>
            <td>₹${o.ingredientCost}</td>
            <td style="color:${o.estProfit >= 0 ? "#166534" : "#b91c1c"}; font-weight:700;">₹${o.estProfit}</td>
          </tr>
        `).join("")
      : `<tr><td colspan="11" style="text-align:center; color:#64748b; padding:20px;">No orders in selected period.</td></tr>`;
  }
}

window.renderFullItemReportTables = function () {
  const it = repState.items;
  if (!it) return;
  const s = it.summary || {};
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt("repItemPlates", String(s.totalPlatesSold || 0));
  setTxt("repItemTopDish", `Top: ${s.topSellingDish || "—"}`);
  setTxt("repItemRevenue", `₹${(s.totalDishRevenue || 0).toLocaleString("en-IN")}`);
  setTxt("repItemActiveDishes", `${s.dishesSoldCount || 0} / ${s.totalDishesCount || 0} dishes sold`);
  setTxt("repItemProfit", `₹${(s.totalDishGrossProfit || 0).toLocaleString("en-IN")}`);
  setTxt("repItemIngCost", `Ing. Cost: ₹${(s.totalDishIngredientCost || 0).toLocaleString("en-IN")}`);
  setTxt("repItemStockVal", `₹${(s.totalStockValuationInr || 0).toLocaleString("en-IN")}`);
  setTxt("repItemConsumedCost", `Consumed Cost: ₹${(s.totalConsumedCostInr || 0).toLocaleString("en-IN")}`);

  const q = (document.getElementById("repItemSearchInput")?.value || "").trim().toLowerCase();
  const hideZero = !!document.getElementById("repHideZeroSales")?.checked;

  const dishesBody = document.getElementById("repDishesBody");
  if (dishesBody) {
    const dishes = (it.dishes || []).filter((d) => {
      if (hideZero && d.platesSold <= 0) return false;
      if (q && !d.dishName.toLowerCase().includes(q) && !d.category.toLowerCase().includes(q) && !d.ingredientsUsedSummary.toLowerCase().includes(q)) return false;
      return true;
    });
    dishesBody.innerHTML = dishes.length
      ? dishes.map((d) => `
          <tr>
            <td><strong>${esc(d.dishName)}</strong></td>
            <td style="font-size:0.78rem;">${esc(d.category)}</td>
            <td>₹${d.price}</td>
            <td><strong>${d.platesSold}</strong></td>
            <td><strong>₹${d.grossRevenue.toLocaleString("en-IN")}</strong></td>
            <td>₹${d.totalIngredientCost.toLocaleString("en-IN")}</td>
            <td style="color:${d.grossProfit >= 0 ? "#166534" : "#b91c1c"}; font-weight:700;">₹${d.grossProfit.toLocaleString("en-IN")}</td>
            <td>${d.marginPct}%</td>
            <td style="font-size:0.76rem; color:#334155;">${esc(d.ingredientsUsedSummary)}</td>
          </tr>
        `).join("")
      : `<tr><td colspan="9" style="text-align:center; color:#64748b; padding:20px;">No dishes match your filter.</td></tr>`;
  }

  const ingBody = document.getElementById("repIngredientsBody");
  if (ingBody) {
    const ings = (it.ingredients || []).filter((i) => !q || i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q));
    ingBody.innerHTML = ings.length
      ? ings.map((i) => `
          <tr>
            <td><strong>${esc(i.name)}</strong></td>
            <td style="font-size:0.78rem;">${esc(i.category)}</td>
            <td><strong>${formatStockQty(i.currentStock, i.unit)}</strong></td>
            <td>₹${i.stockValueInr.toLocaleString("en-IN")}</td>
            <td>${formatCompactQty(i.consumedInPeriod, i.unit)}</td>
            <td>₹${i.consumedCostInr.toLocaleString("en-IN")}</td>
            <td style="color:#166534;">+${formatCompactQty(i.restockedInPeriod, i.unit)}</td>
            <td style="color:#b45309;">${formatCompactQty(i.wastageInPeriod, i.unit)}</td>
            <td><span class="status-badge" style="background:${i.status === "OK" ? "#dcfce7" : i.status === "LOW STOCK" ? "#fef3c7" : "#fee2e2"}; color:${i.status === "OK" ? "#166534" : i.status === "LOW STOCK" ? "#92400e" : "#991b1b"};">${esc(i.status)}</span></td>
          </tr>
        `).join("")
      : `<tr><td colspan="9" style="text-align:center; color:#64748b; padding:20px;">No raw materials match your filter.</td></tr>`;
  }
};

// ================= DINE-IN TABLE QR GENERATOR =================
let dineInBulkTablesCache = [];

function syncOwnerPaymentModeDropdown() {
  const mode = String(state.config?.checkoutPaymentMode || "BOTH").toUpperCase();
  const s1 = document.getElementById("ownerPaymentModeSelect");
  const s2 = document.getElementById("ordersPaymentModeSelect");
  if (s1) s1.value = mode;
  if (s2) s2.value = mode;
}

window.setOwnerCheckoutPaymentMode = async function (mode) {
  try {
    const res = await fetch("/api/admin/payment-mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ checkoutPaymentMode: mode })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) return alert("⚠️ " + (data.error || "Failed to update payment mode"));
    state.config = state.config || {};
    state.config.checkoutPaymentMode = data.checkoutPaymentMode;
    syncOwnerPaymentModeDropdown();
    const labelMap = {
      BOTH: "Both (Cashfree + Manual Payment)",
      CASHFREE: "Cashfree Online Only",
      MANUAL: "Manual Payment Only (Counter / Cash / UPI)"
    };
    showDashboardToast("💳 Payment Mode Updated", labelMap[data.checkoutPaymentMode] || data.checkoutPaymentMode, "💳", 4000);
  } catch (err) {
    alert("⚠️ Payment mode error: " + err.message);
  }
};

window.openDineInQrModal = function () {
  document.getElementById("dineInQrModal").classList.remove("hidden");
  generateDineInQr(document.getElementById("dineInTableInput")?.value || "1");
  loadBulkDineInTables();
};

window.generateDineInQr = async function (tableOverride) {
  const input = document.getElementById("dineInTableInput");
  if (tableOverride !== undefined && input) input.value = tableOverride;
  const tableVal = (input?.value || "1").trim() || "1";
  try {
    const res = await fetch(`/api/admin/dine-in-qr?table=${encodeURIComponent(tableVal)}`);
    const data = await res.json();
    if (!res.ok || !data.ok) return alert("⚠️ " + (data.error || "Failed to generate QR"));
    document.getElementById("dineInQrTitle").textContent = `🍽️ ${data.tableLabel} — Scan to Order`;
    document.getElementById("dineInQrTitle").dataset.tableLabel = data.tableLabel;
    document.getElementById("dineInQrImg").src = data.qrDataUrl;
    document.getElementById("dineInQrUrlInput").value = data.url;
  } catch (err) {
    alert("⚠️ QR error: " + err.message);
  }
};

window.loadBulkDineInTables = async function () {
  try {
    const res = await fetch("/api/admin/dine-in-tables");
    const data = await res.json();
    if (res.ok && data.ok && Array.isArray(data.tables)) {
      dineInBulkTablesCache = data.tables;
      const cntEl = document.getElementById("dineInBulkCountInput");
      if (cntEl) cntEl.value = data.tables.length;
      renderBulkDineInGrid(data.tables);
    }
  } catch (_) {}
};

window.saveBulkDineInTables = async function () {
  const cnt = Math.min(60, Math.max(1, Number(document.getElementById("dineInBulkCountInput")?.value || 10)));
  try {
    const res = await fetch("/api/admin/dine-in-tables", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ count: cnt })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) return alert("⚠️ " + (data.error || "Failed to generate tables"));
    dineInBulkTablesCache = data.tables || [];
    renderBulkDineInGrid(dineInBulkTablesCache);
    showDashboardToast("🪑 Table QRs Ready", `${dineInBulkTablesCache.length} Dine-In Table QRs generated`, "🪑", 3500);
  } catch (err) {
    alert("⚠️ Error: " + err.message);
  }
};

function renderBulkDineInGrid(tables) {
  const grid = document.getElementById("dineInBulkGrid");
  if (!grid) return;
  grid.innerHTML = (tables || []).map((t, idx) => `
    <div style="background:#fff; border:1px solid #cbd5e1; border-radius:10px; padding:10px; text-align:center; display:flex; flex-direction:column; align-items:center; gap:6px;">
      <strong style="font-size:0.84rem; color:#065f46;">🍽️ ${escapeHtml(t.table)}</strong>
      <img src="${t.qrDataUrl}" alt="${escapeHtml(t.table)}" style="width:110px; height:110px; border-radius:6px;" />
      <button type="button" class="btn-outline" style="font-size:0.72rem; padding:4px 8px; width:100%;" onclick="downloadDineInQrPngFromIndex(${idx})">🖼️ PNG</button>
    </div>
  `).join("");
}

window.downloadDineInQrPngFromIndex = function (idx) {
  const t = dineInBulkTablesCache[idx];
  if (!t) return;
  downloadDineInQrPng(t.table, t.qrDataUrl, t.url);
};

window.downloadDineInQrPng = function (tableOverride, imgSrcOverride, urlOverride) {
  const tableLabel = tableOverride || document.getElementById("dineInQrTitle")?.dataset.tableLabel || "Table 1";
  const imgSrc = imgSrcOverride || document.getElementById("dineInQrImg")?.src || "";
  const url = urlOverride || document.getElementById("dineInQrUrlInput")?.value || "";
  if (!imgSrc) return alert("Generate a QR code first.");

  const canvas = document.createElement("canvas");
  canvas.width = 800;
  canvas.height = 1040;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Header band
  ctx.fillStyle = "#065f46";
  ctx.fillRect(0, 0, canvas.width, 190);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 44px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("GAAV CURRY", 400, 88);
  ctx.fillStyle = "#d1fae5";
  ctx.font = "bold 24px sans-serif";
  ctx.fillText("CHAV MAHARASHTRACHI • CHANDIVALI", 400, 138);

  // Table badge
  ctx.fillStyle = "#fef3c7";
  ctx.fillRect(180, 225, 440, 76);
  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = 4;
  ctx.strokeRect(180, 225, 440, 76);
  ctx.fillStyle = "#92400e";
  ctx.font = "bold 40px sans-serif";
  ctx.fillText(`🍽️ ${tableLabel.toUpperCase()}`, 400, 278);

  const qrImg = new Image();
  qrImg.crossOrigin = "anonymous";
  qrImg.onload = () => {
    ctx.strokeStyle = "#065f46";
    ctx.lineWidth = 6;
    ctx.strokeRect(160, 336, 480, 480);
    ctx.drawImage(qrImg, 180, 356, 440, 440);

    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 30px sans-serif";
    ctx.fillText("Scan QR to View Menu & Order", 400, 880);
    ctx.fillStyle = "#475569";
    ctx.font = "22px sans-serif";
    ctx.fillText("Pay Online (Cashfree) or at Counter", 400, 924);
    ctx.fillStyle = "#64748b";
    ctx.font = "18px monospace";
    ctx.fillText(url.slice(0, 62), 400, 985);

    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `GaavCurry-${tableLabel.replace(/[^a-zA-Z0-9_-]/g, "-")}-QR.png`;
    a.click();
  };
  qrImg.src = imgSrc;
};

window.copyDineInQrUrl = async function () {
  const el = document.getElementById("dineInQrUrlInput");
  if (!el || !el.value) return;
  try {
    await navigator.clipboard.writeText(el.value);
    alert("📋 Table QR link copied!");
  } catch {
    el.select();
    document.execCommand("copy");
  }
};

window.printDineInQrCard = function () {
  const title = document.getElementById("dineInQrTitle")?.textContent || "Table 1";
  const imgSrc = document.getElementById("dineInQrImg")?.src || "";
  const url = document.getElementById("dineInQrUrlInput")?.value || "";
  const w = window.open("", "_blank", "width=460,height=620");
  if (!w) return;
  w.document.write(`
    <html><head><title>${title} — Gaav Curry</title></head>
    <body style="font-family:sans-serif; text-align:center; padding:30px;">
      <img src="/gaavcurry-logo.png" style="height:52px; margin-bottom:10px;" />
      <h2 style="margin:4px 0; color:#065f46;">Gaav Curry • Chav Maharashtrachi</h2>
      <div style="font-size:1.35rem; font-weight:800; color:#92400e; background:#fef3c7; display:inline-block; padding:8px 22px; border-radius:999px; margin:12px 0;">${title}</div>
      <div><img src="${imgSrc}" style="width:260px; height:260px; border:3px solid #065f46; border-radius:14px; padding:10px;" /></div>
      <p style="font-size:0.9rem; color:#0f172a; font-weight:700; margin-top:14px;">Scan QR to view menu, order directly &amp; pay Online or at Counter</p>
      <div style="font-size:0.72rem; color:#64748b; word-break:break-all;">${url}</div>
      <script>window.onload = () => { window.print(); };<\/script>
    </body></html>
  `);
  w.document.close();
};

window.exportAllDineInPdf = function () {
  if (!dineInBulkTablesCache || dineInBulkTablesCache.length === 0) {
    return alert("Wait for tables to load or click Generate All first.");
  }
  const cardsHtml = dineInBulkTablesCache.map((t) => `
    <div style="border:2px solid #065f46; border-radius:14px; padding:16px; text-align:center; page-break-inside:avoid; background:#fff;">
      <div style="font-weight:900; font-size:1rem; color:#065f46;">GAAV CURRY • CHAV MAHARASHTRACHI</div>
      <div style="display:inline-block; background:#fef3c7; color:#92400e; font-weight:900; font-size:1.15rem; padding:4px 16px; border-radius:999px; margin:8px 0;">🍽️ ${t.table}</div>
      <div><img src="${t.qrDataUrl}" style="width:190px; height:190px;" /></div>
      <div style="font-size:0.8rem; font-weight:700; color:#334155; margin-top:6px;">Scan to Order &amp; Pay (Online / Counter)</div>
      <div style="font-size:0.62rem; color:#64748b; word-break:break-all; margin-top:4px;">${t.url}</div>
    </div>
  `).join("");

  const w = window.open("", "_blank", "width=900,height=700");
  if (!w) return;
  w.document.write(`
    <html><head><title>Gaav Curry — All Dine-In Table QRs (PDF)</title>
    <style>
      @media print { body { margin: 8mm; } }
      body { font-family: sans-serif; margin: 16px; background: #fff; }
      .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
    </style></head>
    <body>
      <div class="grid">${cardsHtml}</div>
      <script>window.onload = () => { window.print(); };<\/script>
    </body></html>
  `);
  w.document.close();
};

// ================= ⚡ RAPID KEYBOARD POS & GLOBAL SHORTCUTS =================
let posState = {
  cart: [], // { id, name, price, qty }
  lastAddedId: null,
  custHighlightIdx: 0,
  custMatches: [],
  dishHighlightIdx: 0,
  dishMatches: []
};

window.openRapidPosModal = async function (prefillTableLabel = "") {
  const modal = document.getElementById("rapidPosModal");
  if (!modal) return;
  modal.classList.remove("hidden");
  if (prefillTableLabel) {
    const typeEl = document.getElementById("posOrderType");
    if (typeEl) {
      typeEl.value = "DINE_IN";
      onPosOrderTypeChange();
    }
    const tblEl = document.getElementById("posTableNo");
    if (tblEl) tblEl.value = prefillTableLabel;
  } else {
    onPosOrderTypeChange();
  }
  if (!state.customers || state.customers.length === 0) {
    try {
      const r = await fetch("/api/customers");
      const d = await r.json();
      if (d.ok) state.customers = d.customers || [];
    } catch (_) {}
  }
  renderPosDishMatches();
  renderPosCart();
  setTimeout(() => document.getElementById("posCustomerSearch")?.focus(), 40);
};

window.closeRapidPosModal = function () {
  document.getElementById("rapidPosModal")?.classList.add("hidden");
};

window.clearPosCart = function () {
  posState.cart = [];
  posState.lastAddedId = null;
  renderPosCart();
};

window.onPosOrderTypeChange = function () {
  const type = document.getElementById("posOrderType")?.value || "DINE_IN";
  const tbl = document.getElementById("posTableNo");
  const addr = document.getElementById("posCustAddress");
  if (tbl) tbl.style.display = type === "DINE_IN" ? "block" : "none";
  if (addr) addr.style.display = type === "DELIVERY" ? "block" : "none";
  const paySel = document.getElementById("posPayMethod");
  if (paySel) {
    const isDel = type === "DELIVERY";
    Array.from(paySel.options).forEach((opt) => {
      if (opt.value === "CASH_PAID" || opt.value === "COD") {
        opt.hidden = isDel;
        opt.disabled = isDel;
      }
    });
    if (isDel && (paySel.value === "CASH_PAID" || paySel.value === "COD")) {
      paySel.value = "SEND_UPI_LINK";
    }
  }
  renderPosCart();
};

window.posFocusNextAfterPhone = function () {
  const type = document.getElementById("posOrderType")?.value || "DINE_IN";
  if (type === "DINE_IN") document.getElementById("posTableNo")?.focus();
  else if (type === "DELIVERY") document.getElementById("posCustAddress")?.focus();
  else document.getElementById("posDishSearch")?.focus();
};

window.posFocusAfterOrderType = function () {
  const type = document.getElementById("posOrderType")?.value || "DINE_IN";
  if (type === "DINE_IN") document.getElementById("posTableNo")?.focus();
  else if (type === "DELIVERY") document.getElementById("posCustAddress")?.focus();
  else document.getElementById("posDishSearch")?.focus();
};

window.onPosCustomerSearchInput = function (preserveIdx = false) {
  const q = (document.getElementById("posCustomerSearch")?.value || "").trim().toLowerCase();
  const dd = document.getElementById("posCustomerDropdown");
  if (!dd) return;
  if (!q) {
    dd.style.display = "none";
    posState.custMatches = [];
    return;
  }
  const matches = (state.customers || [])
    .filter((c) => (c.name || "").toLowerCase().includes(q) || (c.phone || "").includes(q))
    .slice(0, 6);
  posState.custMatches = matches;
  if (!preserveIdx || posState.custHighlightIdx >= matches.length) {
    posState.custHighlightIdx = 0;
  }

  if (matches.length === 0) {
    dd.innerHTML = `<div style="padding:8px 10px; font-size:0.78rem; color:#0369a1; font-weight:700;">Press Enter to create new customer with "${esc(q)}"</div>`;
    dd.style.display = "block";
    return;
  }

  dd.innerHTML = matches.map((c, idx) => `
    <div onmousedown="event.preventDefault(); selectPosCustomer(${idx})" onclick="selectPosCustomer(${idx})" style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px 10px; cursor:pointer; font-size:0.8rem; border-bottom:1px solid #f1f5f9; background:${idx === posState.custHighlightIdx ? "#e0f2fe" : "#fff"};">
      <div>
        <strong>${esc(c.name)}</strong> <span style="color:#64748b;">(${esc(c.phone)})</span>
        <div style="font-size:0.72rem; color:#64748b;">${esc(c.address || "")}</div>
      </div>
      <span style="background:#0369a1; color:#fff; padding:2px 8px; border-radius:6px; font-size:0.7rem; font-weight:700; white-space:nowrap;">Select ↵</span>
    </div>
  `).join("");
  dd.style.display = "block";
};

window.selectPosCustomer = function (idx) {
  const c = posState.custMatches[idx];
  if (!c) return;
  document.getElementById("posCustName").value = c.name || "";
  document.getElementById("posCustPhone").value = String(c.phone || "").replace(/^91(\d{10})$/, "$1");
  document.getElementById("posCustAddress").value = c.address || "";
  document.getElementById("posCustomerDropdown").style.display = "none";
  document.getElementById("posCustomerSearch").value = `${c.name} (${c.phone})`;
  document.getElementById("posDishSearch")?.focus();
};

window.onPosCustomerSearchKeydown = function (e) {
  const dd = document.getElementById("posCustomerDropdown");
  if (e.key === "ArrowDown" && posState.custMatches.length > 0) {
    e.preventDefault();
    posState.custHighlightIdx = (posState.custHighlightIdx + 1) % posState.custMatches.length;
    onPosCustomerSearchInput(true);
  } else if (e.key === "ArrowUp" && posState.custMatches.length > 0) {
    e.preventDefault();
    posState.custHighlightIdx = (posState.custHighlightIdx - 1 + posState.custMatches.length) % posState.custMatches.length;
    onPosCustomerSearchInput(true);
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (posState.custMatches.length > 0) {
      selectPosCustomer(posState.custHighlightIdx);
    } else {
      const raw = (document.getElementById("posCustomerSearch")?.value || "").trim();
      const digits = raw.replace(/\D/g, "");
      if (digits.length >= 10) {
        document.getElementById("posCustPhone").value = digits.slice(-10);
        document.getElementById("posCustName").focus();
      } else {
        document.getElementById("posCustName").value = raw;
        document.getElementById("posCustPhone").focus();
      }
      if (dd) dd.style.display = "none";
    }
  }
};

function getPosDishInitials(name) {
  return String(name || "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0].toLowerCase())
    .join("");
}

window.renderPosDishMatches = function () {
  const q = (document.getElementById("posDishSearch")?.value || "").trim().toLowerCase();
  const qAlpha = q.replace(/[^a-z0-9]/g, "");
  const box = document.getElementById("posDishMatches");
  if (!box) return;
  const list = (state.menu || [])
    .filter((m) => m.inStock !== false && Number(m.price) > 0)
    .map((m) => {
      const nm = (m.name || "").toLowerCase();
      const cat = (m.category || "").toLowerCase();
      const initials = getPosDishInitials(m.name);
      if (!q) return { m, score: 1, initials };
      let score = -1;
      if (qAlpha && initials === qAlpha) score = 1000;
      else if (qAlpha && initials.startsWith(qAlpha)) score = 600;
      else if (nm.startsWith(q)) score = 400;
      else if (nm.includes(q)) score = 200;
      else if (cat.includes(q)) score = 100;
      return { m, score, initials };
    })
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
  posState.dishMatches = list.map((x) => x.m);
  if (posState.dishHighlightIdx >= list.length) posState.dishHighlightIdx = 0;

  box.innerHTML = list.map(({ m, initials }, idx) => {
    const active = idx === posState.dishHighlightIdx;
    return `
      <div onclick="addDishToPosCart('${esc(m.id)}')" style="display:flex; justify-content:space-between; align-items:center; padding:7px 10px; border-radius:7px; cursor:pointer; border:1px solid ${active ? "#16a34a" : "#e2e8f0"}; background:${active ? "#f0fdf4" : "#fff"};">
        <div>
          <strong style="font-size:0.82rem;">${esc(m.name)}</strong>
          <span style="font-size:0.68rem; font-weight:800; color:#065f46; background:#ecfdf5; padding:1px 5px; border-radius:4px; margin-left:5px;">${esc(initials.toUpperCase())}</span>
          <span style="font-size:0.72rem; color:#64748b; margin-left:5px;">${esc(m.category)}</span>
        </div>
        <strong style="color:#065f46; font-size:0.84rem;">₹${m.price}</strong>
      </div>
    `;
  }).join("") || `<div style="padding:12px; text-align:center; color:#64748b; font-size:0.8rem;">No matching dishes</div>`;
};

window.onPosDishSearchKeydown = function (e) {
  const q = (document.getElementById("posDishSearch")?.value || "").trim();
  if (e.key === "ArrowDown" && posState.dishMatches.length > 0) {
    e.preventDefault();
    posState.dishHighlightIdx = (posState.dishHighlightIdx + 1) % posState.dishMatches.length;
    renderPosDishMatches();
  } else if (e.key === "ArrowUp" && posState.dishMatches.length > 0) {
    e.preventDefault();
    posState.dishHighlightIdx = (posState.dishHighlightIdx - 1 + posState.dishMatches.length) % posState.dishMatches.length;
    renderPosDishMatches();
  } else if (e.key === "Enter") {
    e.preventDefault();
    const picked = posState.dishMatches[posState.dishHighlightIdx];
    if (picked) {
      addDishToPosCart(picked.id);
      document.getElementById("posDishSearch").value = "";
      posState.dishHighlightIdx = 0;
      renderPosDishMatches();
    }
  } else if ((e.key === "+" || e.key === "=") && !q && posState.lastAddedId) {
    e.preventDefault();
    updatePosCartQty(posState.lastAddedId, 1);
  } else if (e.key === "-" && !q && posState.lastAddedId) {
    e.preventDefault();
    updatePosCartQty(posState.lastAddedId, -1);
  } else if (e.key === "Backspace" && !q && posState.cart.length > 0) {
    e.preventDefault();
    const last = posState.cart[posState.cart.length - 1];
    updatePosCartQty(last.id, -1);
  }
};

window.addDishToPosCart = function (dishId) {
  const dish = (state.menu || []).find((m) => m.id === dishId);
  if (!dish) return;
  const existing = posState.cart.find((c) => c.id === dish.id);
  if (existing) existing.qty += 1;
  else posState.cart.push({ id: dish.id, name: dish.name, price: Number(dish.price) || 0, qty: 1 });
  posState.lastAddedId = dish.id;
  renderPosCart();
  document.getElementById("posDishSearch")?.focus();
};

window.updatePosCartQty = function (dishId, delta) {
  const idx = posState.cart.findIndex((c) => c.id === dishId);
  if (idx < 0) return;
  posState.cart[idx].qty += delta;
  if (posState.cart[idx].qty <= 0) posState.cart.splice(idx, 1);
  renderPosCart();
};

function renderPosCart() {
  const listEl = document.getElementById("posCartList");
  if (!listEl) return;
  if (posState.cart.length === 0) {
    listEl.innerHTML = `<div style="padding:20px; text-align:center; color:#94a3b8; font-size:0.8rem;">No items added yet. Type a dish name &amp; press Enter!</div>`;
  } else {
    listEl.innerHTML = posState.cart.map((c) => `
      <div style="display:flex; justify-content:space-between; align-items:center; background:#fff; border:1px solid #e2e8f0; border-radius:7px; padding:6px 8px; font-size:0.8rem;">
        <div style="flex:1; min-width:0;"><strong>${esc(c.name)}</strong> <span style="color:#64748b;">(₹${c.price})</span></div>
        <div style="display:flex; align-items:center; gap:6px;">
          <button type="button" onclick="updatePosCartQty('${esc(c.id)}', -1)" style="width:22px; height:22px; border:1px solid #cbd5e1; border-radius:4px; background:#f8fafc; cursor:pointer; font-weight:800;">-</button>
          <strong>${c.qty}</strong>
          <button type="button" onclick="updatePosCartQty('${esc(c.id)}', 1)" style="width:22px; height:22px; border:1px solid #cbd5e1; border-radius:4px; background:#f8fafc; cursor:pointer; font-weight:800;">+</button>
          <strong style="min-width:48px; text-align:right;">₹${c.price * c.qty}</strong>
        </div>
      </div>
    `).join("");
  }
  const subtotal = posState.cart.reduce((s, c) => s + c.price * c.qty, 0);
  const type = document.getElementById("posOrderType")?.value || "DINE_IN";
  const extra = type === "DINE_IN" ? 0 : (state.config?.packingChargeEnabled ? Number(state.config?.packingCharge || 0) : 0);
  const gstExtra = (state.config?.gstEnabled && state.config?.gstType === "EXCLUSIVE")
    ? Math.round((subtotal + extra) * (Number(state.config?.gstRate || 5) / 100))
    : 0;
  document.getElementById("posBillSubtotal").textContent = `₹${subtotal}`;
  document.getElementById("posBillExtra").textContent = `₹${extra + gstExtra}`;
  document.getElementById("posBillTotal").textContent = `₹${subtotal + extra + gstExtra}`;
}

window.submitRapidPosOrder = async function () {
  if (posState.cart.length === 0) return alert("⚠️ Add at least 1 dish to create a bill.");
  const name = (document.getElementById("posCustName")?.value || "").trim() || "Walk-In Customer";
  const phone = (document.getElementById("posCustPhone")?.value || "").replace(/\D/g, "") || "9876543210";
  const orderType = document.getElementById("posOrderType")?.value || "DINE_IN";
  const tableNo = (document.getElementById("posTableNo")?.value || "1").trim();
  const address = (document.getElementById("posCustAddress")?.value || "").trim();
  const payChoice = document.getElementById("posPayMethod")?.value || "CASH_PAID";
  const kitchenNotes = (document.getElementById("posKitchenNote")?.value || "").trim();

  const btn = document.getElementById("posSubmitBtn");
  if (btn) { btn.disabled = true; btn.textContent = "⏳ Saving Bill..."; }

  try {
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: posState.cart.map((c) => ({ id: c.id, qty: c.qty })),
        orderType,
        tableNo,
        customer: { name, phone, address },
        paymentMethod: payChoice === "UPI_PAID" || payChoice === "SEND_UPI_LINK" ? "UPI" : payChoice === "CASH_PAID" ? "CASH" : "COD",
        paymentModeChoice: payChoice === "SEND_UPI_LINK" ? "SEND_UPI_LINK" : "ALREADY_PAID",
        kitchenNotes
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      alert("⚠️ " + (data.error || "Could not create bill"));
      return;
    }

    clearPosCart();
    document.getElementById("posCustomerSearch").value = "";
    document.getElementById("posCustName").value = "";
    document.getElementById("posCustPhone").value = "";
    document.getElementById("posCustAddress").value = "";
    document.getElementById("posKitchenNote").value = "";
    closeRapidPosModal();
    await fetchBootstrap(true);
    showDashboardToast("✅ Bill Saved!", `Order #${data.order?.orderId || ""} • ₹${data.order?.total || 0}`, "⚡", 4000);
    if (state.automations?.autoThermalKotPrint === true && data.order?.orderId && typeof openKotModal === "function") {
      openKotModal(data.order.orderId);
    }
  } catch (err) {
    alert("⚠️ Error: " + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "✅ Save Bill & Print KOT (Ctrl+Enter)"; }
  }
};

// Global Keyboard Shortcuts + Enter-to-Advance in Add Customer
document.addEventListener("keydown", (e) => {
  const lockHidden = document.getElementById("ownerLockScreen")?.classList.contains("hidden");
  if (!lockHidden) return;

  if (e.key === "F2") {
    e.preventDefault();
    openRapidPosModal();
  } else if (e.key === "F3") {
    e.preventDefault();
    openCreateCustomerModal();
  } else if (e.key === "F4") {
    e.preventDefault();
    switchTab("orders");
  } else if (e.key === "F8") {
    e.preventDefault();
    switchTab("inventory");
  } else if (e.key === "F9") {
    e.preventDefault();
    if (state.authRole !== "STAFF") switchTab("reports");
  } else if (e.key === "Escape") {
    closeRapidPosModal();
    closeCreateCustomerModal();
    closeModal("dineInQrModal");
  } else if ((e.ctrlKey && e.key === "Enter") || e.key === "F10") {
    const posOpen = !document.getElementById("rapidPosModal")?.classList.contains("hidden");
    if (posOpen) {
      e.preventDefault();
      submitRapidPosOrder();
    }
  }
});

// Enter-key rapid progression inside Add Customer Modal
["newCustName", "newCustPhone", "newCustAddress", "newCustLandmark"].forEach((id, idx, arr) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const next = document.getElementById(arr[idx + 1] || "newCustTag");
      next?.focus();
    }
  });
});

// ================= DELIVERY PARTNER SETUP (OPTION A) =================
window.onDeliveryProviderChange = function () {
  const p = document.getElementById("delInputProvider")?.value || "SIMULATED";
  document.getElementById("delFieldShiprocketEmail").style.display = p === "SHIPROCKET_QUICK" ? "block" : "none";
  document.getElementById("delFieldShiprocketPass").style.display = p === "SHIPROCKET_QUICK" ? "block" : "none";
  document.getElementById("delFieldBorzoToken").style.display = p === "BORZO" ? "block" : "none";
  document.getElementById("delFieldBorzoEnv").style.display = p === "BORZO" ? "block" : "none";
  document.getElementById("delFieldPorterKey").style.display = p === "PORTER" ? "block" : "none";
};

function showDelFeedback(msg, isError = false) {
  const el = document.getElementById("delSetupFeedback");
  if (!el) return;
  el.style.display = "block";
  el.style.background = isError ? "#fef2f2" : "#ecfdf5";
  el.style.border = isError ? "1px solid #fecaca" : "1px solid #a7f3d0";
  el.style.color = isError ? "#991b1b" : "#065f46";
  el.textContent = msg;
}

function renderDeliveryBanner(readiness) {
  const r = readiness || {};
  const banner = document.getElementById("delSetupStatusBanner");
  const title = document.getElementById("delSetupStatusTitle");
  const sub = document.getElementById("delSetupStatusSub");
  const badge = document.getElementById("delSetupStatusBadge");
  if (!banner || !title || !sub || !badge) return;
  const prov = r.activeProvider || "SIMULATED";
  if (prov !== "SIMULATED" && r.isLiveConfigured) {
    banner.style.background = "#ecfdf5";
    banner.style.borderColor = "#a7f3d0";
    banner.style.color = "#065f46";
    title.textContent = `✅ Live Delivery Connected: ${prov}`;
    sub.textContent = "Orders will automatically dispatch riders using your connected delivery account.";
    badge.style.background = "#d1fae5";
    badge.style.color = "#065f46";
    badge.textContent = prov;
  } else {
    banner.style.background = "#fffbeb";
    banner.style.borderColor = "#fde68a";
    banner.style.color = "#92400e";
    title.textContent = "🧪 Simulated Test Mode Active";
    sub.textContent = "No live rider charges are deducted. Connect Shiprocket Quick, Borzo, or Porter below to go live.";
    badge.style.background = "#fef3c7";
    badge.style.color = "#92400e";
    badge.textContent = "SIMULATED";
  }
}

window.loadDeliveryConfig = async function () {
  try {
    const res = await fetch("/api/admin/delivery-config");
    const data = await res.json();
    if (!res.ok || !data.ok) return;
    renderDeliveryBanner(data.readiness);
    const c = data.config || {};
    document.getElementById("delInputProvider").value = c.provider || "SIMULATED";
    document.getElementById("delInputSrEmail").value = c.shiprocketEmail || "";
    document.getElementById("delInputSrPass").value = "";
    document.getElementById("delInputBorzoToken").value = "";
    document.getElementById("delInputBorzoEnv").value = c.borzoEnv || "live";
    document.getElementById("delInputPorterKey").value = "";
    document.getElementById("delInputOwnRiderEnabled").checked = !!c.ownRiderEnabled;
    document.getElementById("delInputOwnMaxKm").value = c.ownRiderMaxKm ?? 3.5;
    document.getElementById("delInputOwnName").value = c.ownRiderName || "";
    document.getElementById("delInputOwnPhone").value = c.ownRiderPhone || "";
    document.getElementById("delInputPickupName").value = c.pickupName || "";
    document.getElementById("delInputPickupPhone").value = c.pickupPhone || "";
    document.getElementById("delInputPickupAddr").value = c.pickupAddress || "";

    document.getElementById("delSrPassHint").textContent = c.hasShiprocketPassword ? `Saved: ${c.shiprocketPasswordMasked}` : "Not set yet";
    document.getElementById("delBorzoHint").textContent = c.hasBorzoToken ? `Saved: ${c.borzoTokenMasked}` : "Not set yet";
    document.getElementById("delPorterHint").textContent = c.hasPorterKey ? `Saved: ${c.porterKeyMasked}` : "Not set yet";
    onDeliveryProviderChange();
  } catch (err) {
    console.error("Failed to load delivery config:", err);
  }
};

window.saveDeliveryConfig = async function (e) {
  if (e) e.preventDefault();
  const payload = {
    provider: document.getElementById("delInputProvider").value,
    shiprocketEmail: document.getElementById("delInputSrEmail").value.trim(),
    shiprocketPassword: document.getElementById("delInputSrPass").value.trim(),
    borzoAuthToken: document.getElementById("delInputBorzoToken").value.trim(),
    borzoEnv: document.getElementById("delInputBorzoEnv").value,
    porterApiKey: document.getElementById("delInputPorterKey").value.trim(),
    ownRiderEnabled: document.getElementById("delInputOwnRiderEnabled").checked,
    ownRiderMaxKm: Number(document.getElementById("delInputOwnMaxKm").value) || 3.5,
    ownRiderName: document.getElementById("delInputOwnName").value.trim(),
    ownRiderPhone: document.getElementById("delInputOwnPhone").value.trim(),
    pickupName: document.getElementById("delInputPickupName").value.trim(),
    pickupPhone: document.getElementById("delInputPickupPhone").value.trim(),
    pickupAddress: document.getElementById("delInputPickupAddr").value.trim()
  };
  const res = await fetch("/api/admin/delivery-config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok || !data.ok) return showDelFeedback("⚠️ " + (data.error || "Failed to save"), true);
  renderDeliveryBanner(data.readiness);
  await loadDeliveryConfig();
  showDelFeedback("✅ Delivery Partner Setup saved & activated!");
};

window.testDeliveryConnection = async function () {
  showDelFeedback("🧪 Testing delivery partner connection...");
  try {
    const res = await fetch("/api/admin/delivery-config/test", { method: "POST" });
    const data = await res.json();
    if (!res.ok || !data.ok) return showDelFeedback("❌ " + (data.error || data.message || "Test failed"), true);
    const bal = data.balance !== undefined && data.balance !== null ? ` • Wallet Balance: ₹${data.balance}` : "";
    showDelFeedback(`✅ ${data.message || `Connected (${data.provider || "OK"})`}${bal}`);
  } catch (err) {
    showDelFeedback("❌ Error: " + err.message, true);
  }
};

window.clearDeliveryConfig = async function () {
  if (!(await appConfirm("Clear live delivery API credentials and switch to Simulated Test Mode?", { title: "⚠️ Clear Delivery Credentials?", okText: "Clear" }))) return;
  const res = await fetch("/api/admin/delivery-config", { method: "DELETE" });
  const data = await res.json();
  if (!res.ok || !data.ok) return showDelFeedback("⚠️ Failed to clear", true);
  await loadDeliveryConfig();
  showDelFeedback("🧪 Switched to Simulated Test Mode.");
};

// ================= COLLAPSED SIDEBAR HOVER TOOLTIPS (WITHOUT EXPANDING SIDEBAR) =================
(function initCollapsedSidebarTooltips() {
  let tipEl = null;
  function getTip() {
    if (!tipEl) {
      tipEl = document.createElement("div");
      tipEl.id = "sidebarHoverTooltip";
      tipEl.style.cssText = "position:fixed; display:none; background:#0f172a; color:#ffffff; padding:6px 11px; border-radius:7px; font-size:0.78rem; font-weight:700; white-space:nowrap; box-shadow:0 6px 18px rgba(15,23,42,0.25); z-index:99999; pointer-events:none; transform:translateY(-50%);";
      document.body.appendChild(tipEl);
    }
    return tipEl;
  }

  document.addEventListener("mouseover", (e) => {
    const sidebar = document.getElementById("adminSidebar") || document.querySelector(".admin-sidebar");
    if (!sidebar || !sidebar.classList.contains("collapsed")) return;
    const item = e.target.closest(".sidebar-nav-item");
    if (!item || !sidebar.contains(item)) return;
    const label = (item.querySelector(".nav-text")?.textContent || item.getAttribute("title") || "").trim();
    if (!label) return;
    const rect = item.getBoundingClientRect();
    const tip = getTip();
    tip.textContent = label;
    tip.style.left = `${rect.right + 10}px`;
    tip.style.top = `${rect.top + rect.height / 2}px`;
    tip.style.display = "block";
  });

  document.addEventListener("mouseout", (e) => {
    const item = e.target.closest(".sidebar-nav-item");
    if (!item) return;
    if (e.relatedTarget && item.contains(e.relatedTarget)) return;
    if (tipEl) tipEl.style.display = "none";
  });

  document.addEventListener("click", () => {
    if (tipEl) tipEl.style.display = "none";
  });
})();

// ================= DINE-IN TABLE-WISE LIVE BOARD =================

window.setDineInFilter = function (filter) {
  state.dineInFilter = filter;
  document.querySelectorAll(".btn-filter[data-dinein-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-dinein-filter") === filter);
  });
  renderDineInBoard();
};

function parseDineInTableKey(order, configuredList) {
  const raw = String(order.tableNo || order.customer?.landmark || order.deliverySlot || "").trim();
  if (!raw) return null;
  const exact = configuredList.find((t) => String(t).toLowerCase() === raw.toLowerCase());
  if (exact) return exact;
  const m = raw.match(/\b(\d{1,2})\b/);
  if (!m) return null;
  const label = `Table ${Number(m[1])}`;
  return configuredList.find((t) => String(t).toLowerCase() === label.toLowerCase()) || null;
}

function isDineInOrderPaid(order) {
  const st = String(order.payment?.status || "").toUpperCase();
  return st === "PAID" || st === "CAPTURED" || st === "SUCCESS";
}

function renderDineInBoard() {
  const dineInOrders = (state.orders || []).filter(
    (o) => o.orderType === "DINE_IN" && o.status !== "Cancelled" && o.status !== "Rejected"
  );
  const activeDineInCount = dineInOrders.filter((o) => o.status !== "Delivered").length;
  const badge = document.getElementById("sidebarDineInBadge");
  if (badge) badge.textContent = activeDineInCount;

  const grid = document.getElementById("dineInTablesGrid");
  if (!grid) return;

  const cfgTables = Array.isArray(state.config?.dineInTables) && state.config.dineInTables.length > 0
    ? state.config.dineInTables
    : Array.from({ length: 15 }, (_, idx) => `Table ${idx + 1}`);

  const tableMap = new Map();
  cfgTables.forEach((tLabel) => tableMap.set(tLabel, []));
  const otherOrders = [];

  dineInOrders.forEach((o) => {
    const tKey = parseDineInTableKey(o, cfgTables);
    if (tKey) tableMap.get(tKey).push(o);
    else otherOrders.push(o);
  });

  let occupiedCount = 0;
  let prepOrdersCount = 0;
  let paidOrdersCount = 0;
  let totalRevenue = 0;

  let cntActiveTables = 0;
  let cntPrepTables = 0;
  let cntPaidTables = 0;
  let cntUnpaidTables = 0;
  let cntVacantTables = 0;

  const tableCards = [];
  cfgTables.forEach((tLabel, idx) => {
    const allList = tableMap.get(tLabel) || [];
    const list = allList.filter((o) => !(o.status === "Delivered" && isDineInOrderPaid(o)));
    const hasOrders = list.length > 0;
    const hasActive = list.some((o) => o.status !== "Delivered");
    const hasPrep = list.some((o) => o.status === "Preparing" || o.status === "Order Received");
    const allPaid = hasOrders && list.every(isDineInOrderPaid);
    const hasUnpaid = list.some((o) => !isDineInOrderPaid(o));

    if (hasActive) occupiedCount++;
    if (hasOrders) cntActiveTables++;
    else cntVacantTables++;
    if (hasPrep) cntPrepTables++;
    if (allPaid) cntPaidTables++;
    if (hasUnpaid) cntUnpaidTables++;

    allList.forEach((o) => {
      if (o.status === "Preparing" || o.status === "Order Received") prepOrdersCount++;
      if (isDineInOrderPaid(o)) paidOrdersCount++;
      totalRevenue += Number(o.total) || 0;
    });

    const numMatch = String(tLabel).match(/\d+/);
    tableCards.push({
      tableNum: numMatch ? Number(numMatch[0]) : idx + 1,
      label: tLabel,
      orders: list,
      hasOrders,
      hasActive,
      hasPrep,
      allPaid,
      hasUnpaid
    });
  });

  const activeOtherOrders = otherOrders.filter((o) => !(o.status === "Delivered" && isDineInOrderPaid(o)));
  otherOrders.forEach((o) => {
    if (o.status === "Preparing" || o.status === "Order Received") prepOrdersCount++;
    if (isDineInOrderPaid(o)) paidOrdersCount++;
    totalRevenue += Number(o.total) || 0;
  });
  if (activeOtherOrders.length > 0) {
    tableCards.unshift({
      tableNum: 0,
      label: "Other / Unassigned Table",
      orders: activeOtherOrders,
      hasOrders: true,
      hasActive: activeOtherOrders.some((o) => o.status !== "Delivered"),
      hasPrep: activeOtherOrders.some((o) => o.status === "Preparing" || o.status === "Order Received"),
      allPaid: activeOtherOrders.every(isDineInOrderPaid),
      hasUnpaid: activeOtherOrders.some((o) => !isDineInOrderPaid(o))
    });
  }

  const elOcc = document.getElementById("dineInKpiOccupied");
  if (elOcc) elOcc.textContent = `${occupiedCount} / ${cfgTables.length}`;
  const elPrep = document.getElementById("dineInKpiPreparing");
  if (elPrep) elPrep.textContent = prepOrdersCount;
  const elPaid = document.getElementById("dineInKpiPaid");
  if (elPaid) elPaid.textContent = paidOrdersCount;
  const elRev = document.getElementById("dineInKpiRevenue");
  if (elRev) elRev.textContent = `₹${Math.round(totalRevenue).toLocaleString("en-IN")}`;

  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt("countDineInActive", cntActiveTables);
  setTxt("countDineInPrep", cntPrepTables);
  setTxt("countDineInPaid", cntPaidTables);
  setTxt("countDineInUnpaid", cntUnpaidTables);
  setTxt("countDineInVacant", cntVacantTables);

  const f = state.dineInFilter || "ALL";
  const visible = tableCards.filter((c) => {
    if (f === "ACTIVE") return c.hasOrders;
    if (f === "PREPARING") return c.hasPrep;
    if (f === "PAID") return c.allPaid;
    if (f === "UNPAID") return c.hasUnpaid;
    if (f === "VACANT") return !c.hasOrders;
    return true;
  });

  if (visible.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:42px 16px; color:#64748b; background:#fff; border:1px solid #e2e8f0; border-radius:12px;">
      <span style="font-size:1.8rem; display:block; margin-bottom:6px;">🍽️</span>
      <strong>No tables match this filter.</strong>
    </div>`;
    return;
  }

  grid.innerHTML = visible.map((c) => {
    const borderClr = !c.hasOrders ? "#e2e8f0" : c.hasPrep ? "#f59e0b" : c.hasUnpaid ? "#0284c7" : "#10b981";
    const headerBg = !c.hasOrders ? "#f8fafc" : c.hasPrep ? "#fffbeb" : c.hasUnpaid ? "#f0f9ff" : "#ecfdf5";
    const statusPill = !c.hasOrders
      ? `<span style="background:#e2e8f0; color:#475569; padding:3px 9px; border-radius:999px; font-size:0.72rem; font-weight:800;">🟢 Vacant</span>`
      : c.hasPrep
      ? `<span style="background:#fef3c7; color:#b45309; padding:3px 9px; border-radius:999px; font-size:0.72rem; font-weight:800;">🍳 Preparing</span>`
      : `<span style="background:#d1fae5; color:#065f46; padding:3px 9px; border-radius:999px; font-size:0.72rem; font-weight:800;">✅ Served</span>`;

    const ordersHtml = !c.hasOrders
      ? `<div style="padding:18px 14px; text-align:center; color:#94a3b8; font-size:0.82rem;">Waiting for customer QR order on ${escapeHtml(c.label)}</div>`
      : c.orders.map((o) => {
          const paid = isDineInOrderPaid(o);
          const payBadge = paid
            ? `<span style="background:#dcfce7; color:#166534; padding:2px 8px; border-radius:6px; font-size:0.71rem; font-weight:800;">✅ PAID</span>`
            : `<span style="background:#fef3c7; color:#92400e; padding:2px 8px; border-radius:6px; font-size:0.71rem; font-weight:800;">💵 ${escapeHtml(o.payment?.status === "AWAITING_OWNER_VERIFY" ? "Verify UPI" : "Counter / Unpaid")}</span>`;
          const kBadge = o.status === "Delivered"
            ? `<span style="background:#d1fae5; color:#065f46; padding:2px 8px; border-radius:6px; font-size:0.71rem; font-weight:800;">✅ Completed</span>`
            : `<span style="background:#dbeafe; color:#1e40af; padding:2px 8px; border-radius:6px; font-size:0.71rem; font-weight:800;">${escapeHtml(o.status)}</span>`;
          const itemsTxt = (o.items || []).map((i) => `${i.qty}× ${escapeHtml(i.name)}`).join(", ");
          const timeStr = o.createdAt ? new Date(o.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "";

          return `
            <div style="border-top:1px dashed #e2e8f0; padding:10px 12px;">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:4px;">
                <strong style="font-size:0.8rem; color:#0f172a;">#${escapeHtml(o.orderId)} • ${escapeHtml(o.customer?.name || "Guest")}</strong>
                <span style="font-size:0.72rem; color:#64748b;">${timeStr}</span>
              </div>
              <div style="font-size:0.78rem; color:#334155; line-height:1.4; margin-bottom:6px;">${itemsTxt || "—"}</div>
              <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:8px;">
                <strong style="font-size:0.88rem; color:#065f46;">₹${Math.round(Number(o.total) || 0)}</strong>
                <div style="display:flex; gap:5px; flex-wrap:wrap;">${kBadge} ${payBadge}</div>
              </div>
              <div style="display:flex; gap:5px; flex-wrap:wrap;">
                ${o.status === "Order Received" ? `<button class="btn-tbl-action dispatch" onclick="acknowledgeOrderBell('${o.orderId}'); quickUpdateStatus('${o.orderId}', 'Preparing')">👨‍🍳 Prep</button>` : ""}
                ${o.status === "Preparing" ? `<button class="btn-tbl-action dispatch" onclick="quickUpdateStatus('${o.orderId}', 'Delivered')">✅ Served</button>` : ""}
                ${!paid ? `<button class="btn-tbl-action" style="background:#059669; color:#fff; font-weight:800;" onclick="verifyOrderPayment('${o.orderId}', 'APPROVE')">✅ Verify Paid</button>` : ""}
                ${!paid && o.payment?.status === "AWAITING_OWNER_VERIFY" ? `<button class="btn-tbl-action" style="background:#dc2626; color:#fff; font-weight:700;" onclick="verifyOrderPayment('${o.orderId}', 'REJECT')">❌ Not Paid</button>` : ""}
                <button class="btn-tbl-action kot" onclick="openKotModal('${o.orderId}')">🖨️ KOT</button>
                <button class="btn-tbl-action" style="background:#0284c7; color:#fff;" onclick="openOrderInvoice('${o.orderId}')">🧾 Bill</button>
                <button class="btn-tbl-action" onclick="openOrderDetailModal('${o.orderId}')">👁️</button>
              </div>
            </div>
          `;
        }).join("");

    return `
      <div style="background:#fff; border:1.5px solid ${borderClr}; border-radius:12px; overflow:hidden; box-shadow:0 2px 6px rgba(15,23,42,0.04);">
        <div style="background:${headerBg}; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #e2e8f0;">
          <strong style="font-size:0.95rem; color:#0f172a;">🍽️ ${escapeHtml(c.label)}</strong>
          ${statusPill}
        </div>
        <div>${ordersHtml}</div>
      </div>
    `;
  }).join("");
}
