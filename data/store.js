const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const { RESTAURANT_CONFIG, CATEGORIES, INITIAL_MENU, INITIAL_ORDERS } = require("./seedMenu");
const {
  resolveMumbaiLocation,
  calculateDeliveryCharge,
  MAX_DELIVERY_RADIUS_KM
} = require("../services/mumbaiDeliveryService");

const SQLITE_PATH = process.env.GAAVCURRY_SQLITE_PATH || path.join(__dirname, "gaavcurry.sqlite");
const LEGACY_JSON_PATH = path.join(__dirname, "db.json");
const LEGACY_BACKUP_PATH = path.join(__dirname, "db.json.pre_sqlite_backup");

// Open native C++ SQLite database with Write-Ahead Logging (WAL) for concurrent reads & O(1) writes
const sql = new DatabaseSync(SQLITE_PATH);
sql.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA temp_store = MEMORY;
  PRAGMA cache_size = -16000;

  CREATE TABLE IF NOT EXISTS kv_store (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS menu_items (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    price REAL NOT NULL DEFAULT 0,
    in_stock INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    data_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_menu_category_sort ON menu_items(category, sort_order);

  CREATE TABLE IF NOT EXISTS orders (
    order_id TEXT PRIMARY KEY,
    customer_phone TEXT,
    customer_name TEXT,
    status TEXT,
    total REAL NOT NULL DEFAULT 0,
    payment_method TEXT,
    payment_status TEXT,
    created_at TEXT NOT NULL,
    sort_seq INTEGER NOT NULL DEFAULT 0,
    data_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(customer_phone);
  CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);

  CREATE TABLE IF NOT EXISTS customers (
    phone TEXT PRIMARY KEY,
    name TEXT,
    tag TEXT,
    total_spend REAL NOT NULL DEFAULT 0,
    data_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_customers_spend ON customers(total_spend DESC);

  CREATE TABLE IF NOT EXISTS chat_threads (
    phone TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    unread INTEGER NOT NULL DEFAULT 0,
    last_message TEXT,
    last_message_time TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_chat_threads_time ON chat_threads(last_message_time DESC);

  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    phone TEXT NOT NULL,
    wamid TEXT,
    direction TEXT NOT NULL,
    sender TEXT,
    text TEXT NOT NULL,
    order_id TEXT,
    timestamp TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_chat_messages_phone_time ON chat_messages(phone, timestamp ASC);
  CREATE INDEX IF NOT EXISTS idx_chat_messages_wamid ON chat_messages(wamid);

  CREATE TABLE IF NOT EXISTS owner_notifications (
    id TEXT PRIMARY KEY,
    type TEXT,
    title TEXT,
    message TEXT,
    order_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notifs_created ON owner_notifications(created_at DESC);

  CREATE TABLE IF NOT EXISTS webhook_logs (
    id TEXT PRIMARY KEY,
    source TEXT,
    event TEXT,
    payload_json TEXT,
    response_json TEXT,
    timestamp TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_webhooks_time ON webhook_logs(timestamp DESC);

  CREATE TABLE IF NOT EXISTS whatsapp_sessions (
    phone TEXT PRIMARY KEY,
    session_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_wa_sessions_updated ON whatsapp_sessions(updated_at DESC);

  CREATE TABLE IF NOT EXISTS ingredients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Others',
    unit TEXT NOT NULL DEFAULT 'g',
    current_stock REAL NOT NULL DEFAULT 0,
    low_stock_threshold REAL NOT NULL DEFAULT 0,
    cost_per_unit REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS dish_recipes (
    dish_id TEXT NOT NULL,
    ingredient_id TEXT NOT NULL,
    quantity REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (dish_id, ingredient_id)
  );
  CREATE INDEX IF NOT EXISTS idx_dish_recipes_ing ON dish_recipes(ingredient_id);

  CREATE TABLE IF NOT EXISTS stock_movements (
    id TEXT PRIMARY KEY,
    ingredient_id TEXT NOT NULL,
    ingredient_name TEXT NOT NULL,
    movement_type TEXT NOT NULL,
    quantity_delta REAL NOT NULL,
    balance_after REAL NOT NULL,
    order_id TEXT,
    dish_id TEXT,
    dish_name TEXT,
    dish_qty INTEGER,
    note TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_stock_mov_ing_time ON stock_movements(ingredient_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_stock_mov_order ON stock_movements(order_id);
  CREATE INDEX IF NOT EXISTS idx_stock_mov_time ON stock_movements(created_at DESC);
`);

if (!global.__liveDataRev) global.__liveDataRev = Date.now();
function runInTransaction(fn) {
  sql.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    sql.exec("COMMIT");
    global.__liveDataRev = (global.__liveDataRev || 0) + 1;
    if (typeof global.__broadcastLivePulse === "function") {
      try { global.__broadcastLivePulse(); } catch (_) {}
    }
    return result;
  } catch (err) {
    try {
      sql.exec("ROLLBACK");
    } catch (_) {}
    throw err;
  }
}

// Prepared statements for fast O(1) indexed operations
const stmts = {
  getKv: sql.prepare("SELECT value FROM kv_store WHERE key = ?"),
  upsertKv: sql.prepare(`
    INSERT INTO kv_store (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `),

  upsertMenu: sql.prepare(`
    INSERT INTO menu_items (id, category, name, price, in_stock, sort_order, data_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      category = excluded.category,
      name = excluded.name,
      price = excluded.price,
      in_stock = excluded.in_stock,
      sort_order = excluded.sort_order,
      data_json = excluded.data_json,
      updated_at = excluded.updated_at
  `),
  deleteMenu: sql.prepare("DELETE FROM menu_items WHERE id = ?"),
  allMenu: sql.prepare("SELECT data_json FROM menu_items ORDER BY sort_order ASC"),

  upsertOrder: sql.prepare(`
    INSERT INTO orders (order_id, customer_phone, customer_name, status, total, payment_method, payment_status, created_at, sort_seq, data_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(order_id) DO UPDATE SET
      customer_phone = excluded.customer_phone,
      customer_name = excluded.customer_name,
      status = excluded.status,
      total = excluded.total,
      payment_method = excluded.payment_method,
      payment_status = excluded.payment_status,
      created_at = excluded.created_at,
      sort_seq = excluded.sort_seq,
      data_json = excluded.data_json
  `),
  deleteOrder: sql.prepare("DELETE FROM orders WHERE order_id = ?"),
  allOrders: sql.prepare("SELECT data_json FROM orders ORDER BY sort_seq ASC, created_at DESC"),

  upsertCustomer: sql.prepare(`
    INSERT INTO customers (phone, name, tag, total_spend, data_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(phone) DO UPDATE SET
      name = excluded.name,
      tag = excluded.tag,
      total_spend = excluded.total_spend,
      data_json = excluded.data_json,
      updated_at = excluded.updated_at
  `),
  deleteCustomer: sql.prepare("DELETE FROM customers WHERE phone = ?"),
  allCustomers: sql.prepare("SELECT data_json FROM customers ORDER BY updated_at DESC"),

  upsertThread: sql.prepare(`
    INSERT INTO chat_threads (phone, name, unread, last_message, last_message_time)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(phone) DO UPDATE SET
      name = excluded.name,
      unread = excluded.unread,
      last_message = excluded.last_message,
      last_message_time = excluded.last_message_time
  `),
  deleteThread: sql.prepare("DELETE FROM chat_threads WHERE phone = ?"),
  deleteThreadMessages: sql.prepare("DELETE FROM chat_messages WHERE phone = ?"),
  allThreads: sql.prepare("SELECT phone, name, unread, last_message, last_message_time FROM chat_threads ORDER BY last_message_time DESC"),

  findMessageByWamid: sql.prepare("SELECT id FROM chat_messages WHERE wamid = ? LIMIT 1"),
  insertMessage: sql.prepare(`
    INSERT OR IGNORE INTO chat_messages (id, phone, wamid, direction, sender, text, order_id, timestamp)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `),
  recentMessagesForPhone: sql.prepare(`
    SELECT id, wamid, direction, sender, text, order_id, timestamp
    FROM (
      SELECT id, wamid, direction, sender, text, order_id, timestamp
      FROM chat_messages
      WHERE phone = ?
      ORDER BY timestamp DESC
      LIMIT 150
    )
    ORDER BY timestamp ASC
  `),

  insertNotif: sql.prepare(`
    INSERT OR REPLACE INTO owner_notifications (id, type, title, message, order_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `),
  clearNotifs: sql.prepare("DELETE FROM owner_notifications"),
  pruneNotifs: sql.prepare(`
    DELETE FROM owner_notifications
    WHERE id NOT IN (
      SELECT id FROM owner_notifications ORDER BY created_at DESC LIMIT 200
    )
  `),
  recentNotifs: sql.prepare(`
    SELECT id, type, title, message, order_id, created_at
    FROM owner_notifications
    ORDER BY created_at DESC
    LIMIT 50
  `),

  insertWebhook: sql.prepare(`
    INSERT OR REPLACE INTO webhook_logs (id, source, event, payload_json, response_json, timestamp)
    VALUES (?, ?, ?, ?, ?, ?)
  `),
  pruneWebhooks: sql.prepare(`
    DELETE FROM webhook_logs
    WHERE id NOT IN (
      SELECT id FROM webhook_logs ORDER BY timestamp DESC LIMIT 300
    )
  `),
  recentWebhooks: sql.prepare(`
    SELECT id, source, event, payload_json, response_json, timestamp
    FROM webhook_logs
    ORDER BY timestamp DESC
    LIMIT 40
  `),

  upsertWaSession: sql.prepare(`
    INSERT INTO whatsapp_sessions (phone, session_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(phone) DO UPDATE SET
      session_json = excluded.session_json,
      updated_at = excluded.updated_at
  `),
  allWaSessions: sql.prepare("SELECT phone, session_json FROM whatsapp_sessions")
};

// In-memory change-tracking hashes so saveDb(db) only writes modified rows in O(1)
const _rowHashes = {
  config: "",
  categories: "",
  menu: new Map(),
  orders: new Map(),
  customers: new Map(),
  threads: new Map(),
  messageIds: new Set(),
  hasNotifications: false
};

function normalizePhoneClean(phone) {
  if (!phone) return "";
  let digits = String(phone).replace(/\D/g, "");
  if (digits.length === 10) digits = "91" + digits;
  if (digits.startsWith("0")) digits = "91" + digits.slice(1);
  return digits;
}

function formatWhatsAppPayloadForChat(payload) {
  if (!payload || typeof payload !== "object") return "";
  if (payload.type === "text" && payload.text?.body) {
    return String(payload.text.body).trim();
  }
  if (payload.type === "interactive" && payload.interactive) {
    const inter = payload.interactive;
    const parts = [];
    if (inter.header?.text) parts.push(`📌 ${inter.header.text}`);
    if (inter.body?.text) parts.push(inter.body.text);
    if (inter.footer?.text) parts.push(`_${inter.footer.text}_`);
    if (inter.type === "button" && Array.isArray(inter.action?.buttons)) {
      const btns = inter.action.buttons
        .map((b) => `[${b?.reply?.title || "Button"}]`)
        .join("  ");
      if (btns) parts.push(`🔘 ${btns}`);
    } else if (inter.type === "list") {
      const rows = (inter.action?.sections || []).flatMap((s) => s.rows || []);
      const rowTitles = rows.slice(0, 6).map((r) => `• ${r.title}`).join("\n");
      if (rowTitles) parts.push(rowTitles + (rows.length > 6 ? `\n… +${rows.length - 6} more` : ""));
      if (inter.action?.button) parts.push(`📋 [${inter.action.button}]`);
    } else if (inter.type === "location_request_message") {
      parts.push(`📍 [Send Location on WhatsApp Map]`);
    } else if (inter.type === "cta_url" && inter.action?.parameters) {
      parts.push(`🔗 ${inter.action.parameters.display_text || "Open Link"}: ${inter.action.parameters.url || ""}`);
    }
    return parts.filter(Boolean).join("\n\n").trim();
  }
  if (payload.type === "location" && payload.location) {
    return `📍 Location: ${payload.location.name || ""} ${payload.location.address || ""}`.trim();
  }
  if (payload.type === "template" && payload.template) {
    return `📋 WhatsApp Template: ${payload.template.name || "notification"}`;
  }
  return `[WhatsApp ${payload.type || "message"}]`;
}

function loadLegacySeedOrJson() {
  if (fs.existsSync(LEGACY_JSON_PATH)) {
    try {
      const raw = fs.readFileSync(LEGACY_JSON_PATH, "utf8");
      const parsed = JSON.parse(raw);
      return {
        source: "db.json",
        data: {
          config: { ...RESTAURANT_CONFIG, ...(parsed.config || {}) },
          categories: Array.isArray(parsed.categories) && parsed.categories.length > 0 ? parsed.categories : [...CATEGORIES],
          menu: Array.isArray(parsed.menu) ? parsed.menu : [],
          orders: Array.isArray(parsed.orders) ? parsed.orders : [...INITIAL_ORDERS],
          ownerNotifications: Array.isArray(parsed.ownerNotifications) ? parsed.ownerNotifications : [],
          chatThreads: parsed.chatThreads && typeof parsed.chatThreads === "object" ? parsed.chatThreads : {},
          customers: Array.isArray(parsed.customers) ? parsed.customers : [],
          webhookLogs: Array.isArray(parsed.webhookLogs) ? parsed.webhookLogs : []
        }
      };
    } catch (e) {
      console.error("Failed to parse legacy db.json during migration, falling back to seed:", e.message);
    }
  }

  return {
    source: "seedMenu",
    data: {
      config: { ...RESTAURANT_CONFIG },
      categories: [...CATEGORIES],
      menu: [],
      orders: [...INITIAL_ORDERS],
      ownerNotifications: [
        {
          id: "NOTIF-101",
          type: "NEW_ORDER",
          title: "✅ Order GC-1041 Confirmed & Delivered",
          message: "Priya Deshmukh (Chandivali) • Chicken Thali x1, Mumbai Vada Pav x2 • ₹400 (Paid via Razorpay UPI) • Rider: Ramesh Kadam (Porter)",
          createdAt: new Date(Date.now() - 25 * 60 * 1000).toISOString()
        }
      ],
      chatThreads: {},
      customers: [],
      webhookLogs: []
    }
  };
}

function migrateToSqliteIfNeeded() {
  const alreadyMigrated = stmts.getKv.get("migrated_from_json_v1");
  if (alreadyMigrated) return;

  const { source, data } = loadLegacySeedOrJson();
  const now = new Date().toISOString();

  let migratedMessagesCount = 0;
  let migratedThreadsCount = 0;

  runInTransaction(() => {
    stmts.upsertKv.run("config", JSON.stringify(data.config), now);
    stmts.upsertKv.run("categories", JSON.stringify(data.categories), now);

    (data.menu || []).forEach((item, idx) => {
      if (!item || !item.id) return;
      stmts.upsertMenu.run(
        String(item.id),
        String(item.category || "Other"),
        String(item.name || ""),
        Number(item.price) || 0,
        item.inStock === false ? 0 : 1,
        idx,
        JSON.stringify(item),
        now
      );
    });

    (data.orders || []).forEach((order, idx) => {
      const orderId = String(order?.orderId || `GC-MIG-${idx}`);
      const custPhone = normalizePhoneClean(order?.customer?.phone || "");
      stmts.upsertOrder.run(
        orderId,
        custPhone || null,
        order?.customer?.name ? String(order.customer.name) : null,
        order?.status ? String(order.status) : "Placed",
        Number(order?.total) || 0,
        order?.payment?.method ? String(order.payment.method) : null,
        order?.payment?.status ? String(order.payment.status) : null,
        order?.createdAt ? String(order.createdAt) : now,
        idx,
        JSON.stringify(order)
      );
    });

    (data.customers || []).forEach((cust) => {
      const cleanPhone = normalizePhoneClean(cust?.phone || "");
      if (!cleanPhone) return;
      const normalizedCust = { ...cust, phone: cleanPhone };
      stmts.upsertCustomer.run(
        cleanPhone,
        normalizedCust.name ? String(normalizedCust.name) : "Customer",
        normalizedCust.tag ? String(normalizedCust.tag) : "Regular",
        Number(normalizedCust.totalSpend) || 0,
        JSON.stringify(normalizedCust),
        now
      );
    });

    Object.entries(data.chatThreads || {}).forEach(([rawKey, thread]) => {
      const cleanPhone = normalizePhoneClean(thread?.phone || rawKey);
      if (!cleanPhone) return;
      const msgs = Array.isArray(thread?.messages) ? thread.messages : [];
      msgs.sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));
      const latest = msgs[msgs.length - 1];

      stmts.upsertThread.run(
        cleanPhone,
        String(thread?.name || "WhatsApp Customer"),
        thread?.unread ? 1 : 0,
        String(thread?.lastMessage || (latest?.text ? latest.text.split("\n")[0].slice(0, 140) : "")),
        String(thread?.lastMessageTime || latest?.timestamp || now)
      );
      migratedThreadsCount++;

      msgs.forEach((m, mIdx) => {
        const msgId = String(m?.id || `MSG-MIG-${cleanPhone}-${mIdx}-${Date.now()}`);
        stmts.insertMessage.run(
          msgId,
          cleanPhone,
          m?.wamid ? String(m.wamid) : null,
          String(m?.direction || "incoming"),
          m?.sender ? String(m.sender) : null,
          String(m?.text || ""),
          m?.orderId ? String(m.orderId) : null,
          String(m?.timestamp || now)
        );
        migratedMessagesCount++;
      });
    });

    (data.ownerNotifications || []).forEach((n, idx) => {
      const nId = String(n?.id || `NOTIF-MIG-${idx}`);
      stmts.insertNotif.run(
        nId,
        n?.type ? String(n.type) : "INFO",
        n?.title ? String(n.title) : "",
        n?.message ? String(n.message) : "",
        n?.orderId ? String(n.orderId) : null,
        String(n?.createdAt || now)
      );
    });

    (data.webhookLogs || []).forEach((w, idx) => {
      const wId = String(w?.id || `WH-MIG-${idx}`);
      stmts.insertWebhook.run(
        wId,
        w?.source ? String(w.source) : "SYSTEM",
        w?.event ? String(w.event) : "",
        JSON.stringify(w?.payload ?? null),
        JSON.stringify(w?.response ?? null),
        String(w?.timestamp || now)
      );
    });

    stmts.upsertKv.run(
      "migrated_from_json_v1",
      JSON.stringify({
        migratedAt: now,
        source,
        menuCount: (data.menu || []).length,
        ordersCount: (data.orders || []).length,
        customersCount: (data.customers || []).length,
        threadsCount: migratedThreadsCount,
        messagesCount: migratedMessagesCount
      }),
      now
    );
  });

  if (fs.existsSync(LEGACY_JSON_PATH) && !fs.existsSync(LEGACY_BACKUP_PATH)) {
    try {
      fs.copyFileSync(LEGACY_JSON_PATH, LEGACY_BACKUP_PATH);
    } catch (err) {
      console.warn("Could not write pre-SQLite backup copy:", err.message);
    }
  }
}

function makeThreadMetaHash(thread) {
  return JSON.stringify({
    name: thread.name || "WhatsApp Customer",
    unread: !!thread.unread,
    lastMessage: thread.lastMessage || "",
    lastMessageTime: thread.lastMessageTime || ""
  });
}

function hydrateFromSqlite() {
  migrateToSqliteIfNeeded();

  const configRow = stmts.getKv.get("config");
  const categoriesRow = stmts.getKv.get("categories");

  let parsedConfig = {};
  if (configRow?.value) {
    try {
      parsedConfig = JSON.parse(configRow.value);
    } catch (_) {}
  }
  const config = { ...RESTAURANT_CONFIG, ...parsedConfig };

  let categories = [...CATEGORIES];
  if (categoriesRow?.value) {
    try {
      const parsedCats = JSON.parse(categoriesRow.value);
      if (Array.isArray(parsedCats) && parsedCats.length > 0) categories = parsedCats;
    } catch (_) {}
  }

  let authSessions = {};
  const authSessionsRow = stmts.getKv.get("authSessions");
  if (authSessionsRow?.value) {
    try {
      authSessions = JSON.parse(authSessionsRow.value) || {};
    } catch (_) {}
  }

  let auditLogs = [];
  const auditLogsRow = stmts.getKv.get("auditLogs");
  if (auditLogsRow?.value) {
    try {
      const parsedLogs = JSON.parse(auditLogsRow.value);
      if (Array.isArray(parsedLogs)) auditLogs = parsedLogs;
    } catch (_) {}
  }

  let expenses = [];
  const expensesRow = stmts.getKv.get("expenses");
  if (expensesRow?.value) {
    try {
      const parsedExp = JSON.parse(expensesRow.value);
      if (Array.isArray(parsedExp)) expenses = parsedExp;
    } catch (_) {}
  }

  const menuRows = stmts.allMenu.all();
  const menu = menuRows
    .map((r) => {
      try {
        return JSON.parse(r.data_json);
      } catch (_) {
        return null;
      }
    })
    .filter(Boolean);

  const orderRows = stmts.allOrders.all();
  const orders = orderRows
    .map((r) => {
      try {
        return JSON.parse(r.data_json);
      } catch (_) {
        return null;
      }
    })
    .filter(Boolean);

  const customerRows = stmts.allCustomers.all();
  const customers = customerRows
    .map((r) => {
      try {
        return JSON.parse(r.data_json);
      } catch (_) {
        return null;
      }
    })
    .filter(Boolean);

  const chatThreads = {};
  const threadRows = stmts.allThreads.all();
  for (const tRow of threadRows) {
    const msgRows = stmts.recentMessagesForPhone.all(tRow.phone);
    const messages = msgRows.map((m) => {
      _rowHashes.messageIds.add(m.id);
      return {
        id: m.id,
        wamid: m.wamid || null,
        direction: m.direction,
        sender: m.sender || null,
        text: m.text,
        orderId: m.order_id || null,
        timestamp: m.timestamp
      };
    });

    const threadObj = {
      phone: tRow.phone,
      name: tRow.name,
      unread: !!tRow.unread,
      lastMessage: tRow.last_message || "",
      lastMessageTime: tRow.last_message_time,
      messages
    };
    chatThreads[tRow.phone] = threadObj;
    _rowHashes.threads.set(tRow.phone, makeThreadMetaHash(threadObj));
  }

  const notifRows = stmts.recentNotifs.all();
  const ownerNotifications = notifRows.map((n) => ({
    id: n.id,
    type: n.type,
    title: n.title,
    message: n.message,
    orderId: n.order_id || null,
    createdAt: n.created_at
  }));

  const webhookRows = stmts.recentWebhooks.all();
  const webhookLogs = webhookRows.map((w) => {
    let payload = null;
    let response = null;
    try {
      payload = JSON.parse(w.payload_json);
    } catch (_) {}
    try {
      response = JSON.parse(w.response_json);
    } catch (_) {}
    return {
      id: w.id,
      source: w.source,
      event: w.event,
      payload,
      response,
      timestamp: w.timestamp
    };
  });

  // Prime hash maps so saveDb() only writes actual diffs
  _rowHashes.config = JSON.stringify(config);
  _rowHashes.categories = JSON.stringify(categories);
  _rowHashes.authSessions = JSON.stringify(authSessions);
  _rowHashes.auditLogs = JSON.stringify(auditLogs);
  _rowHashes.expenses = JSON.stringify(expenses);

  menu.forEach((item, idx) => {
    if (item && item.id) {
      _rowHashes.menu.set(String(item.id), `${idx}:${JSON.stringify(item)}`);
    }
  });

  orders.forEach((order, idx) => {
    if (order && order.orderId) {
      _rowHashes.orders.set(String(order.orderId), `${idx}:${JSON.stringify(order)}`);
    }
  });

  customers.forEach((cust) => {
    const cleanPhone = normalizePhoneClean(cust?.phone || "");
    if (cleanPhone) {
      _rowHashes.customers.set(cleanPhone, JSON.stringify(cust));
    }
  });

  _rowHashes.hasNotifications = ownerNotifications.length > 0;

  return {
    config,
    categories,
    menu,
    orders,
    ownerNotifications,
    chatThreads,
    customers,
    webhookLogs,
    authSessions,
    auditLogs,
    expenses
  };
}

/**
 * Incremental O(1) SQLite Transaction Persister:
 * Diffs in-memory mutations against _rowHashes and writes ONLY changed/added/deleted rows!
 */
function saveDb(state) {
  if (!state) return;
  const now = new Date().toISOString();

  runInTransaction(() => {
    // 1. Config
    const configStr = JSON.stringify(state.config || {});
    if (configStr !== _rowHashes.config) {
      stmts.upsertKv.run("config", configStr, now);
      _rowHashes.config = configStr;
    }

    // 2. Categories
    const categoriesStr = JSON.stringify(state.categories || []);
    if (categoriesStr !== _rowHashes.categories) {
      stmts.upsertKv.run("categories", categoriesStr, now);
      _rowHashes.categories = categoriesStr;
    }

    // 2b. Auth Sessions & Audit Logs
    const authStr = JSON.stringify(state.authSessions || {});
    if (authStr !== _rowHashes.authSessions) {
      stmts.upsertKv.run("authSessions", authStr, now);
      _rowHashes.authSessions = authStr;
    }
    const auditStr = JSON.stringify(state.auditLogs || []);
    if (auditStr !== _rowHashes.auditLogs) {
      stmts.upsertKv.run("auditLogs", auditStr, now);
      _rowHashes.auditLogs = auditStr;
    }
    const expensesStr = JSON.stringify(state.expenses || []);
    if (expensesStr !== _rowHashes.expenses) {
      stmts.upsertKv.run("expenses", expensesStr, now);
      _rowHashes.expenses = expensesStr;
    }

    // 3. Menu items (upsert modified/new, delete removed)
    const seenMenuIds = new Set();
    (state.menu || []).forEach((item, idx) => {
      if (!item || !item.id) return;
      const id = String(item.id);
      seenMenuIds.add(id);
      const itemJson = JSON.stringify(item);
      const hashVal = `${idx}:${itemJson}`;
      if (_rowHashes.menu.get(id) !== hashVal) {
        stmts.upsertMenu.run(
          id,
          String(item.category || "Other"),
          String(item.name || ""),
          Number(item.price) || 0,
          item.inStock === false ? 0 : 1,
          idx,
          itemJson,
          now
        );
        _rowHashes.menu.set(id, hashVal);
      }
    });
    for (const oldId of _rowHashes.menu.keys()) {
      if (!seenMenuIds.has(oldId)) {
        stmts.deleteMenu.run(oldId);
        _rowHashes.menu.delete(oldId);
      }
    }

    // 4. Orders (upsert modified/new, delete removed)
    const seenOrderIds = new Set();
    const thirtyDaysAgoMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
    (state.orders || []).forEach((order, idx) => {
      if (!order || !order.orderId) return;
      const orderId = String(order.orderId);
      seenOrderIds.add(orderId);
      const isOldClosed =
        ["Delivered", "Cancelled", "Rejected"].includes(order.status) &&
        _rowHashes.orders.has(orderId) &&
        new Date(order.createdAt || 0).getTime() < thirtyDaysAgoMs;
      if (isOldClosed) return;
      const orderJson = JSON.stringify(order);
      const hashVal = `${idx}:${orderJson}`;
      if (_rowHashes.orders.get(orderId) !== hashVal) {
        const custPhone = normalizePhoneClean(order.customer?.phone || "");
        stmts.upsertOrder.run(
          orderId,
          custPhone || null,
          order.customer?.name ? String(order.customer.name) : null,
          order.status ? String(order.status) : "Placed",
          Number(order.total) || 0,
          order.payment?.method ? String(order.payment.method) : null,
          order.payment?.status ? String(order.payment.status) : null,
          order.createdAt ? String(order.createdAt) : now,
          idx,
          orderJson
        );
        _rowHashes.orders.set(orderId, hashVal);
      }
    });
    for (const oldOrderId of _rowHashes.orders.keys()) {
      if (!seenOrderIds.has(oldOrderId)) {
        stmts.deleteOrder.run(oldOrderId);
        _rowHashes.orders.delete(oldOrderId);
      }
    }

    // 5. Customers (upsert modified/new, delete removed)
    const seenCustPhones = new Set();
    (state.customers || []).forEach((cust) => {
      const cleanPhone = normalizePhoneClean(cust?.phone || "");
      if (!cleanPhone) return;
      seenCustPhones.add(cleanPhone);
      const custJson = JSON.stringify(cust);
      if (_rowHashes.customers.get(cleanPhone) !== custJson) {
        stmts.upsertCustomer.run(
          cleanPhone,
          cust.name ? String(cust.name) : "Customer",
          cust.tag ? String(cust.tag) : "Regular",
          Number(cust.totalSpend) || 0,
          custJson,
          now
        );
        _rowHashes.customers.set(cleanPhone, custJson);
      }
    });
    for (const oldPhone of _rowHashes.customers.keys()) {
      if (!seenCustPhones.has(oldPhone)) {
        stmts.deleteCustomer.run(oldPhone);
        _rowHashes.customers.delete(oldPhone);
      }
    }

    // 6. Owner Notifications clear detection
    if (Array.isArray(state.ownerNotifications) && state.ownerNotifications.length === 0 && _rowHashes.hasNotifications) {
      stmts.clearNotifs.run();
      _rowHashes.hasNotifications = false;
    }

    // 7. Chat Threads metadata & any unpersisted messages
    const seenThreadPhones = new Set();
    Object.entries(state.chatThreads || {}).forEach(([rawKey, thread]) => {
      const cleanPhone = normalizePhoneClean(thread?.phone || rawKey);
      if (!cleanPhone) return;
      seenThreadPhones.add(cleanPhone);
      const metaHash = makeThreadMetaHash(thread);
      if (_rowHashes.threads.get(cleanPhone) !== metaHash) {
        stmts.upsertThread.run(
          cleanPhone,
          String(thread.name || "WhatsApp Customer"),
          thread.unread ? 1 : 0,
          String(thread.lastMessage || ""),
          String(thread.lastMessageTime || now)
        );
        _rowHashes.threads.set(cleanPhone, metaHash);
      }

      if (Array.isArray(thread.messages)) {
        for (const m of thread.messages) {
          if (m && m.id && !_rowHashes.messageIds.has(m.id)) {
            stmts.insertMessage.run(
              String(m.id),
              cleanPhone,
              m.wamid ? String(m.wamid) : null,
              String(m.direction || "incoming"),
              m.sender ? String(m.sender) : null,
              String(m.text || ""),
              m.orderId ? String(m.orderId) : null,
              String(m.timestamp || now)
            );
            _rowHashes.messageIds.add(m.id);
          }
        }
      }
    });
    for (const oldThreadPhone of _rowHashes.threads.keys()) {
      if (!seenThreadPhones.has(oldThreadPhone)) {
        stmts.deleteThreadMessages.run(oldThreadPhone);
        stmts.deleteThread.run(oldThreadPhone);
        _rowHashes.threads.delete(oldThreadPhone);
      }
    }
  });
}

const db = hydrateFromSqlite();

/**
 * Evaluates PDF Section 2 Timing Rules:
 * - Every day: Lunch 11:30 AM - 4:00 PM, Dinner 7:30 PM - 11:30 PM
 * - Break: 4:00 PM - 7:30 PM -> Bot must NOT say Closed. Show: 'On break, reopens 7:30 PM. Pre-order for evening now.'
 * - After 11:30 PM (or before 11:30 AM) -> Show: 'Closed, opens tomorrow 11:30 AM. Pre-order for tomorrow lunch.'
 * - Owner must be able to turn OFF ordering with one toggle for holidays / kitchen closed.
 */
function getOperatingStatus(config = db.config) {
  if (!config.shopOpen) {
    return {
      code: "HOLIDAY_CLOSED",
      isOpenForLive: false,
      isOpenForDineIn: false,
      allowPreOrder: false,
      badgeText: "🔴 KITCHEN CLOSED",
      bannerMessage: "Namaskar! 🙏 Gaav Curry kitchen is currently closed for holiday / maintenance. Ordering is temporarily turned off by owner.",
      availableSlots: []
    };
  }

  // Temporary Kitchen Rush Pause (Custom Time / Auto-Resume Scheduler)
  if (config.pausedUntil) {
    if (new Date(config.pausedUntil) > new Date()) {
      const pauseExpiry = new Date(config.pausedUntil);
      const resumeTimeStr = pauseExpiry.toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit"
      });
      const minsLeft = Math.max(1, Math.round((pauseExpiry.getTime() - Date.now()) / 60000));
      const ch = config.pausedChannels || { delivery: true, schedule: false, dineIn: false };
      const isDeliveryPaused = ch.delivery !== false;
      const isSchedulePaused = ch.schedule === true;
      const isDineInPaused = ch.dineIn === true;
      const pausedList = [
        isDeliveryPaused ? "Delivery" : null,
        isSchedulePaused ? "Schedule" : null,
        isDineInPaused ? "Dine-In" : null
      ].filter(Boolean);
      const istPauseCheck = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
      const pMins = istPauseCheck.getHours() * 60 + istPauseCheck.getMinutes();
      const withinDeliveryHours = (pMins >= 11 * 60 + 30 && pMins < 16 * 60) || (pMins >= 19 * 60 + 30 && pMins <= 23 * 60 + 30);
      const withinDineInHours = (pMins >= 11 * 60 + 30 && pMins < 16 * 60) || (pMins >= 19 * 60 + 30 && pMins < 24 * 60);
      const forcedLive = config.operatingMode === "LIVE_LUNCH" || config.operatingMode === "LIVE_DINNER";
      return {
        code: "TEMPORARILY_PAUSED",
        isOpenForLive: !isDeliveryPaused && (withinDeliveryHours || forcedLive),
        isOpenForDineIn: !isDineInPaused && (withinDineInHours || forcedLive),
        allowPreOrder: !isSchedulePaused,
        isDeliveryPaused,
        isSchedulePaused,
        isDineInPaused,
        pausedChannels: { delivery: isDeliveryPaused, schedule: isSchedulePaused, dineIn: isDineInPaused },
        pausedUntil: config.pausedUntil,
        minsLeft,
        badgeText: `⏸️ PAUSED [${pausedList.join(" + ") || "Delivery"}] (${minsLeft}m left • opens ${resumeTimeStr})`,
        bannerMessage: `Paused: ${pausedList.join(", ") || "Delivery"} until ${resumeTimeStr}.${!isDineInPaused ? " Dine-In OPEN." : ""}${!isSchedulePaused ? " Pre-orders OPEN." : ""}`,
        availableSlots: isSchedulePaused ? [] : [...config.timings.eveningSlots, ...config.timings.nextDayLunchSlots]
      };
    } else {
      // Auto-expired and reopened automatically — persist cleanup so stale timestamps never linger
      delete config.pausedUntil;
      delete config.pauseReason;
      delete config.pausedChannels;
      try {
        stmts.upsertKv.run("config", JSON.stringify(config), new Date().toISOString());
      } catch (_) {}
    }
  }

  let mode = config.operatingMode || "AUTO";
  let isDineInExtendedWindow = false;
  const nowIst = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  const mins = nowIst.getHours() * 60 + nowIst.getMinutes();
  const lunchStart = 11 * 60 + 30; // 11:30 AM (690)
  const lunchEnd = 16 * 60;        // 4:00 PM (960)
  const dinnerStart = 19 * 60 + 30;// 7:30 PM (1170)
  const dinnerDeliveryEnd = 23 * 60 + 30; // 11:30 PM (1410) for Delivery
  const dinnerDineInEnd = 24 * 60;        // 12:00 AM Midnight (1440) for Dine-In

  if (mode === "AUTO") {
    if (mins >= lunchStart && mins < lunchEnd) {
      mode = "LIVE_LUNCH";
    } else if (mins >= lunchEnd && mins < dinnerStart) {
      mode = "BREAK_TIME";
    } else if (mins >= dinnerStart && mins <= dinnerDeliveryEnd) {
      mode = "LIVE_DINNER";
    } else {
      mode = "AFTER_HOURS";
      if (mins > dinnerDeliveryEnd && mins < dinnerDineInEnd) {
        isDineInExtendedWindow = true; // 11:30 PM - 12:00 AM: Delivery closed, Dine-In OPEN
      }
    }
  }

  if (mode === "LIVE_LUNCH") {
    const inLunchWindow = mins >= lunchStart && mins < lunchEnd;
    const closesInMins = inLunchWindow ? Math.max(1, lunchEnd - mins) : null;
    return {
      code: "LIVE_LUNCH",
      isOpenForLive: true,
      isOpenForDineIn: true,
      allowPreOrder: true,
      closesInMins,
      dineInClosesInMins: closesInMins,
      closesAtLabel: "4:00 PM",
      badgeText: "OPEN • LUNCH (11:30 AM – 4:00 PM)",
      bannerMessage: "Open now for Lunch! Deliver Now (up to 10 km), or pre-order for evening.",
      availableSlots: ["Deliver Now", ...config.timings.eveningSlots]
    };
  }

  if (mode === "LIVE_DINNER") {
    const inDinnerWindow = mins >= dinnerStart && mins <= dinnerDeliveryEnd;
    const closesInMins = inDinnerWindow ? Math.max(1, dinnerDeliveryEnd - mins) : null;
    const dineInClosesInMins = (mins >= dinnerStart && mins < dinnerDineInEnd) ? Math.max(1, dinnerDineInEnd - mins) : null;
    return {
      code: "LIVE_DINNER",
      isOpenForLive: true,
      isOpenForDineIn: true,
      allowPreOrder: true,
      closesInMins,
      dineInClosesInMins,
      closesAtLabel: "11:30 PM",
      badgeText: "OPEN • DINNER (7:30 PM – 11:30 PM • Dine-In till 12 AM)",
      bannerMessage: "Open now for Dinner! Delivery till 11:30 PM, Dine-In till 12:00 AM.",
      availableSlots: ["Deliver Now", ...config.timings.eveningSlots, ...config.timings.nextDayLunchSlots]
    };
  }

  if (mode === "BREAK_TIME") {
    const opensInMins = Math.max(1, dinnerStart - mins);
    return {
      code: "BREAK_TIME",
      isOpenForLive: false,
      isOpenForDineIn: false,
      allowPreOrder: true,
      opensInMins,
      opensAtLabel: "7:30 PM",
      badgeText: "ON BREAK • REOPENS 7:30 PM",
      bannerMessage: "On break, reopens 7:30 PM. Pre-order for evening now.",
      availableSlots: [...config.timings.eveningSlots]
    };
  }

  const opensInMins = mins < lunchStart ? (lunchStart - mins) : ((24 * 60 - mins) + lunchStart);
  const dineInClosesInMins = isDineInExtendedWindow ? Math.max(1, dinnerDineInEnd - mins) : 0;
  return {
    code: "AFTER_HOURS",
    isOpenForLive: false,
    isOpenForDineIn: isDineInExtendedWindow,
    allowPreOrder: true,
    opensInMins,
    dineInClosesInMins,
    opensAtLabel: "11:30 AM",
    badgeText: isDineInExtendedWindow ? "DINE-IN OPEN TILL 12 AM • PRE-ORDER DELIVERY" : "OPENS 11:30 AM • PRE-ORDER LUNCH",
    bannerMessage: "Closed, opens tomorrow 11:30 AM. Pre-order for tomorrow lunch.",
    availableSlots: [...config.timings.nextDayLunchSlots, ...config.timings.eveningSlots]
  };
}

function calculateCartPricing({
  items = [],
  areaId = "chandivali",
  location = null,
  address = "",
  thaliSharing = null,
  couponCode = null,
  selectedFreeDish = null,
  customerPhone = null,
  customConfig = null
}) {
  const config = customConfig || db.config || {};
  const locInput = location || address || (areaId ? areaId : "chandivali");

  let itemsSubtotal = 0;
  let hasThali = false;
  let hasNonVegThali = false;

  const validCartItems = items.filter((cartItem) => {
    const menuItem = db.menu.find((m) => m.id === cartItem.id);
    if (menuItem) {
      return Boolean(menuItem.inStock && Number(menuItem.price) > 0);
    }
    return Number(cartItem.price) > 0;
  });

  const enrichedItems = validCartItems.map((cartItem) => {
    const menuItem = db.menu.find((m) => m.id === cartItem.id) || cartItem;
    const price = Number(menuItem.price) || 0;
    const qty = Math.max(1, Number(cartItem.qty) || 1);
    const lineTotal = price * qty;
    itemsSubtotal += lineTotal;

    if (menuItem.isThali) {
      hasThali = true;
      if (!menuItem.isVeg || menuItem.thaliType === "nonveg") {
        hasNonVegThali = true;
      }
    }

    return {
      id: menuItem.id,
      name: menuItem.name,
      marathi: menuItem.marathi || "",
      category: menuItem.category || "",
      price,
      qty,
      lineTotal,
      isVeg: menuItem.isVeg !== false,
      isThali: !!menuItem.isThali,
      isAPS: !!menuItem.isAPS,
      isSeasonal: !!menuItem.isSeasonal
    };
  });

  let sharingExtra = 0;
  let sharingLabel = null;
  if (hasThali && (thaliSharing === "NONVEG_SHARING" || (thaliSharing === "VEG_SHARING" && hasNonVegThali))) {
    sharingExtra = config.thaliSharingNonVegExtra || 150;
    sharingLabel = `Non-Veg / Fish Thali Sharing Extra (+₹${sharingExtra})`;
  } else if (hasThali && thaliSharing === "VEG_SHARING") {
    sharingExtra = config.thaliSharingVegExtra || 100;
    sharingLabel = `Veg Thali Sharing Extra (+₹${sharingExtra})`;
  }

  const subtotal = itemsSubtotal + sharingExtra;

  let couponApplied = null;
  let couponDiscount = 0;
  let couponFreeItem = null;
  let couponError = null;

  if (couponCode) {
    const cleanCode = String(couponCode).toUpperCase().trim();
    const couponsList = Array.isArray(config.coupons) ? config.coupons : [];
    const foundCoupon = couponsList.find((c) => c.code.toUpperCase() === cleanCode && c.active !== false);
    if (!foundCoupon) {
      couponError = `Coupon '${cleanCode}' is invalid or inactive.`;
    } else {
      // 1. Check expiry date (IST end-of-day if YYYY-MM-DD)
      if (foundCoupon.expiresAt) {
        const expStr = String(foundCoupon.expiresAt).trim();
        const expDate = new Date(/^\d{4}-\d{2}-\d{2}$/.test(expStr) ? `${expStr}T23:59:59+05:30` : expStr);
        if (!isNaN(expDate.getTime()) && Date.now() > expDate.getTime()) {
          couponError = `Coupon '${cleanCode}' expired on ${expStr}.`;
        }
      }

      // 2. Check global & per-customer usage limits + first-order-only guard
      if (!couponError) {
        const normCustDigits = String(customerPhone || "").replace(/\D/g, "");
        const normCust10 = normCustDigits.length >= 10 ? normCustDigits.slice(-10) : "";
        const validPastOrders = (db.orders || []).filter(
          (o) => o && !["Cancelled", "Rejected"].includes(o.status)
        );

        const maxTotalUses = Number(foundCoupon.maxTotalUses) || 0;
        if (maxTotalUses > 0) {
          const totalCodeUses = validPastOrders.filter(
            (o) => String(o.couponApplied || "").toUpperCase() === cleanCode
          ).length;
          if (totalCodeUses >= maxTotalUses) {
            couponError = `Coupon '${cleanCode}' has reached its maximum redemption limit (${maxTotalUses} uses).`;
          }
        }

        if (!couponError && normCust10) {
          const custPastOrders = validPastOrders.filter((o) => {
            const d = String(o.customer?.phone || "").replace(/\D/g, "");
            return d.length >= 10 && d.slice(-10) === normCust10;
          });

          const isFirstOnly =
            foundCoupon.firstOrderOnly !== undefined
              ? Boolean(foundCoupon.firstOrderOnly)
              : cleanCode === "FIRSTFREE";

          if (isFirstOnly && custPastOrders.length > 0) {
            couponError = `Coupon '${cleanCode}' is valid on your 1st Gaav Curry order only.`;
          } else {
            const maxPerCust =
              foundCoupon.maxUsesPerCustomer !== undefined
                ? Number(foundCoupon.maxUsesPerCustomer) || 0
                : isFirstOnly
                ? 1
                : 0;
            if (maxPerCust > 0) {
              const custCodeUses = custPastOrders.filter(
                (o) => String(o.couponApplied || "").toUpperCase() === cleanCode
              ).length;
              if (custCodeUses >= maxPerCust) {
                couponError = `You have already used coupon '${cleanCode}' (${maxPerCust}/${maxPerCust} times).`;
              }
            }
          }
        }
      }

      // 3. Check minimum cart subtotal
      if (!couponError && subtotal < (Number(foundCoupon.minOrder) || 0)) {
        couponError = `Coupon '${cleanCode}' requires a minimum cart subtotal of ₹${foundCoupon.minOrder} (current: ₹${subtotal}).`;
      }

      if (!couponError) {
        couponApplied = foundCoupon.code;
        const val = Number(foundCoupon.discountValue) || 0;
        if (foundCoupon.discountType === "PERCENT" && val > 0) {
          let pctDisc = Math.round((subtotal * val) / 100);
          if (Number(foundCoupon.maxDiscount) > 0) {
            pctDisc = Math.min(pctDisc, Number(foundCoupon.maxDiscount));
          }
          couponDiscount = Math.min(subtotal, pctDisc);
        } else if (foundCoupon.discountType === "FLAT" && val > 0) {
          couponDiscount = Math.min(subtotal, val);
        }
        if (foundCoupon.discountType === "FREE_ITEM" || val <= 0 || foundCoupon.freeItem) {
          couponFreeItem = selectedFreeDish || foundCoupon.freeItem || "Any 1 Dish Free (Complimentary Menu)";
        }
      }
    }
  }

  const discountedSubtotal = Math.max(0, subtotal - couponDiscount);

  const freeDeliveryEnabled = config.freeDeliveryEnabled !== false;
  const freeDeliveryThreshold = typeof config.freeDeliveryThreshold === "number" ? config.freeDeliveryThreshold : (Number(config.freeDeliveryThreshold) || 499);
  const freeDeliveryMaxKm = typeof config.freeDeliveryMaxKm === "number" ? config.freeDeliveryMaxKm : (Number(config.freeDeliveryMaxKm) || 6);

  const isFixedZeroLoc = locInput && typeof locInput === "object" && locInput.eligible === true && locInput.distanceKm === 0 && locInput.deliveryCharge === 0 && !locInput.latitude && !locInput.longitude;
  const maxDeliveryRadiusKm = Math.min(10, Number(config.deliveryRadiusKm) || 10);
  const locFinal = isFixedZeroLoc
    ? {
        eligible: true,
        locality: locInput.locality || "Counter / Takeaway",
        distanceKm: 0,
        deliveryCharge: 0,
        standardCharge: 0,
        isFreeDelivery: true
      }
    : (locInput && typeof locInput === "object" && locInput.isLiveQuote && typeof locInput.deliveryCharge === "number")
    ? {
        ...locInput,
        standardCharge: typeof locInput.standardCharge === "number" ? locInput.standardCharge : locInput.deliveryCharge,
        isFreeDelivery: Boolean(locInput.isFreeDelivery)
      }
    : resolveMumbaiLocation(locInput, subtotal, {
        freeDeliveryEnabled,
        freeDeliveryThreshold,
        freeDeliveryMaxKm,
        maxDeliveryRadiusKm
      });

  const deliveryCharge = subtotal > 0 ? locFinal.deliveryCharge : 0;
  const isFreeDelivery = locFinal.isFreeDelivery;
  const baseDeliveryCharge = locFinal.standardCharge;

  const packingChargeEnabled = config.packingChargeEnabled !== false;
  const standardPacking = typeof config.packingCharge === "number" ? config.packingCharge : (Number(config.packingCharge) || 0);
  const packingCharge = (packingChargeEnabled && subtotal > 0) ? standardPacking : 0;

  const gstEnabled = !!config.gstEnabled;
  const gstRate = typeof config.gstRate === "number" ? config.gstRate : (Number(config.gstRate) || 5);
  const gstType = (config.gstType || "EXCLUSIVE").toUpperCase();
  const gstNumber = config.gstNumber || "27ABBFP6763D1Z6";

  let gstAmount = 0;
  const taxableAmount = discountedSubtotal + packingCharge;

  if (gstEnabled && gstRate > 0 && taxableAmount > 0) {
    if (gstType === "EXCLUSIVE") {
      gstAmount = Math.round((taxableAmount * gstRate) / 100);
    } else {
      gstAmount = Math.round(taxableAmount - (taxableAmount / (1 + gstRate / 100)));
    }
  }

  const total = discountedSubtotal + deliveryCharge + packingCharge + (gstType === "EXCLUSIVE" ? gstAmount : 0);
  const freeSolkadhiEligible = false;

  const area = {
    id: locFinal.locality ? locFinal.locality.toLowerCase().replace(/[^a-z0-9]/g, "") : "chandivali",
    name: locFinal.locality || "Chandivali",
    distanceKm: locFinal.distanceKm,
    slab: `${locFinal.distanceKm} km`,
    charge: baseDeliveryCharge
  };

  return {
    items: enrichedItems,
    hasThali,
    hasNonVegThali,
    thaliSharing: hasThali ? thaliSharing : null,
    sharingExtra,
    sharingLabel,
    itemsSubtotal,
    subtotal,
    discountedSubtotal,
    couponApplied,
    couponDiscount,
    couponFreeItem,
    couponError,
    area,
    resolvedLoc: locFinal,
    baseDeliveryCharge,
    isFreeDelivery,
    deliveryCharge,
    freeDeliveryEnabled,
    freeDeliveryThreshold,
    freeDeliveryMaxKm,
    packingChargeEnabled,
    packingCharge,
    gstEnabled,
    gstRate,
    gstType,
    gstNumber,
    taxableAmount,
    gstAmount,
    total,
    minOrderAmount: config.minOrderAmount || 199,
    meetsMinOrder: subtotal >= (config.minOrderAmount || 199),
    freeSolkadhiEligible,
    deliveryEligible: locFinal.eligible
  };
}

/**
 * Fast-path single-row SQLite INSERT for Owner Notifications
 */
function addOwnerNotification({ type, title, message, orderId = null, phone = null }) {
  const notif = {
    id: "NOTIF-" + Date.now() + "-" + Math.floor(100 + Math.random() * 899),
    type: type || "INFO",
    title: title || "",
    message: message || "",
    orderId: orderId || null,
    phone: phone || null,
    createdAt: new Date().toISOString()
  };

  runInTransaction(() => {
    stmts.insertNotif.run(
      notif.id,
      String(notif.type),
      String(notif.title),
      String(notif.message),
      notif.orderId ? String(notif.orderId) : null,
      notif.createdAt
    );
    stmts.pruneNotifs.run();
  });

  _rowHashes.hasNotifications = true;
  db.ownerNotifications.unshift(notif);
  if (db.ownerNotifications.length > 50) {
    db.ownerNotifications = db.ownerNotifications.slice(0, 50);
  }
  return notif;
}

/**
 * Fast-path single-row SQLite INSERT for Webhook Logs
 */
function addWebhookLog({ source, event, payload, response }) {
  const entry = {
    id: "WH-" + Date.now() + "-" + Math.floor(100 + Math.random() * 899),
    source: source || "SYSTEM",
    event: event || "",
    payload: payload ?? null,
    response: response ?? null,
    timestamp: new Date().toISOString()
  };

  runInTransaction(() => {
    stmts.insertWebhook.run(
      entry.id,
      String(entry.source),
      String(entry.event),
      JSON.stringify(entry.payload),
      JSON.stringify(entry.response),
      entry.timestamp
    );
    stmts.pruneWebhooks.run();
  });

  db.webhookLogs.unshift(entry);
  if (db.webhookLogs.length > 40) {
    db.webhookLogs = db.webhookLogs.slice(0, 40);
  }
  return entry;
}

/**
 * Fast-path O(1) SQLite INSERT for Live Two-Way WhatsApp Chat Messages
 * Archives unlimited history in SQLite while keeping latest 150 messages hot in RAM
 */
function logChatMessage({ phone, name = "Customer", direction = "incoming", sender = null, text = "", orderId = null, timestamp = null, wamid = null }) {
  if (!db.chatThreads) db.chatThreads = {};
  const cleanPhone = normalizePhoneClean(phone);
  if (!cleanPhone) return null;

  if (wamid) {
    const existingRow = stmts.findMessageByWamid.get(String(wamid));
    if (existingRow) return null;
  }

  const now = timestamp || new Date().toISOString();
  if (!db.chatThreads[cleanPhone]) {
    const cust = (db.customers || []).find((c) => normalizePhoneClean(c.phone) === cleanPhone);
    db.chatThreads[cleanPhone] = {
      phone: cleanPhone,
      name: (name && name !== "Customer" && name !== "Gaav Curry Kitchen") ? name : (cust?.name || "WhatsApp Customer"),
      unread: direction === "incoming",
      lastMessage: text,
      lastMessageTime: now,
      messages: []
    };
  }

  const thread = db.chatThreads[cleanPhone];
  if (wamid && thread.messages.some((m) => m.wamid && m.wamid === wamid)) {
    return null;
  }

  if (direction === "incoming" && name && name !== "Customer" && name !== "WhatsApp Customer") {
    thread.name = name;
  }

  const msgId = "MSG-" + Date.now() + "-" + Math.floor(100 + Math.random() * 899);
  const msgObj = {
    id: msgId,
    wamid: wamid || null,
    direction,
    sender: sender || (direction === "incoming" ? thread.name : "Gaav Curry Kitchen"),
    text: String(text || ""),
    orderId: orderId || null,
    timestamp: now
  };

  thread.messages.push(msgObj);
  thread.messages.sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));
  if (thread.messages.length > 150) {
    thread.messages = thread.messages.slice(-150);
  }

  const latest = thread.messages[thread.messages.length - 1];
  if (latest) {
    thread.lastMessage = latest.text.split("\n")[0].slice(0, 140);
    thread.lastMessageTime = latest.timestamp;
  }
  if (direction === "incoming") {
    thread.unread = true;
  }

  runInTransaction(() => {
    stmts.insertMessage.run(
      msgObj.id,
      cleanPhone,
      msgObj.wamid ? String(msgObj.wamid) : null,
      String(msgObj.direction),
      msgObj.sender ? String(msgObj.sender) : null,
      msgObj.text,
      msgObj.orderId ? String(msgObj.orderId) : null,
      msgObj.timestamp
    );
    stmts.upsertThread.run(
      cleanPhone,
      String(thread.name || "WhatsApp Customer"),
      thread.unread ? 1 : 0,
      String(thread.lastMessage || ""),
      String(thread.lastMessageTime || now)
    );
  });

  _rowHashes.messageIds.add(msgObj.id);
  _rowHashes.threads.set(cleanPhone, makeThreadMetaHash(thread));
  return msgObj;
}

function syncOutboundWebhookLogsToChats() {
  if (!Array.isArray(db.webhookLogs) || !db.chatThreads) return;
  const ownerClean = normalizePhoneClean(db.config?.ownerPhone || process.env.OWNER_WHATSAPP_NUMBER || "");
  let added = 0;

  for (const log of [...db.webhookLogs].reverse()) {
    if (log.source !== "OUTBOUND_WHATSAPP_LIVE" || !log.payload?.to) continue;
    const cleanPhone = normalizePhoneClean(log.payload.to);
    if (!cleanPhone) continue;

    const text = formatWhatsAppPayloadForChat(log.payload);
    if (!text) continue;

    // Skip historical internal owner alert notifications so they never pollute customer CRM threads
    if (
      cleanPhone === ownerClean &&
      /^(🛎️|⏳ \*AUTO RUSH GUARD|🐟 \*Good Morning!|📊 \*Gaav Curry Daily Closing Summary|✅ \*Payment Approved|🛵 \*Borzo Auto-Booked|🛵 \*Borzo Rider Tracking Alert|💬 \*Customer Enquiry|⚠️|🚨)/.test(text)
    ) {
      continue;
    }

    const wamid = log.response?.messages?.[0]?.id || log.id;
    const thread = db.chatThreads[cleanPhone];
    if (thread) {
      const logTime = new Date(log.timestamp || 0).getTime();
      const alreadyExists = (thread.messages || []).some((m) => {
        if (m.wamid && m.wamid === wamid) return true;
        if (m.direction === "outgoing" && Math.abs(new Date(m.timestamp || 0).getTime() - logTime) < 5000) {
          return m.text === text || (text.includes(m.text) && m.text.length > 10);
        }
        return false;
      });
      if (alreadyExists) continue;
    }

    if (wamid && stmts.findMessageByWamid.get(String(wamid))) {
      continue;
    }

    logChatMessage({
      phone: cleanPhone,
      direction: "outgoing",
      sender: "🤖 Gaav Curry Bot",
      text,
      timestamp: log.timestamp || new Date().toISOString(),
      wamid
    });
    added++;
  }

  return added;
}

function loadAllWhatsAppSessions() {
  const map = {};
  try {
    const rows = stmts.allWaSessions.all();
    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.session_json);
        if (parsed && r.phone) map[r.phone] = parsed;
      } catch (_) {}
    }
  } catch (_) {}
  return map;
}

function saveWhatsAppSession(session) {
  if (!session || !session.phone) return;
  const cleanPhone = normalizePhoneClean(session.phone);
  if (!cleanPhone) return;
  try {
    stmts.upsertWaSession.run(cleanPhone, JSON.stringify(session), new Date().toISOString());
  } catch (err) {
    console.error("Failed to save WhatsApp session:", err.message);
  }
}

const _processedWamids = new Set();

function hasProcessedWamid(wamid) {
  if (!wamid) return false;
  const clean = String(wamid).trim();
  if (!clean) return false;
  if (_processedWamids.has(clean)) return true;
  try {
    const existing = stmts.findMessageByWamid.get(clean);
    if (existing) {
      _processedWamids.add(clean);
      return true;
    }
  } catch (_) {}
  return false;
}

function markProcessedWamid(wamid) {
  if (!wamid) return;
  const clean = String(wamid).trim();
  if (!clean) return;
  if (_processedWamids.size > 1500) {
    const first = _processedWamids.values().next().value;
    if (first) _processedWamids.delete(first);
  }
  _processedWamids.add(clean);
}

function getNextOrderId() {
  let maxNum = Number(getKvMeta("lastOrderSeq") || 1000);
  if (isNaN(maxNum) || maxNum < 1000) maxNum = 1000;
  for (const o of db.orders || []) {
    const m = String(o?.orderId || "").match(/^GC-(\d+)$/i);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > maxNum) maxNum = n;
    }
  }
  const nextNum = maxNum + 1;
  setKvMeta("lastOrderSeq", String(nextNum));
  return `GC-${nextNum}`;
}

function createSqliteBackupSnapshot(customFilename = null) {
  const backupsDir = path.join(path.dirname(SQLITE_PATH), "backups");
  fs.mkdirSync(backupsDir, { recursive: true });

  const istShifted = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const datePart = istShifted.toISOString().slice(0, 10);
  const fileName = customFilename || `gaavcurry-${datePart}.sqlite`;
  const backupPath = path.join(backupsDir, fileName);
  const tmpBackupPath = `${backupPath}.${process.pid}.${Date.now()}.tmp`;

  try {
    if (fs.existsSync(tmpBackupPath)) fs.unlinkSync(tmpBackupPath);
  } catch (_) {}

  const escapedPath = tmpBackupPath.replace(/'/g, "''");
  try {
    sql.exec(`VACUUM INTO '${escapedPath}'`);
    fs.renameSync(tmpBackupPath, backupPath);
  } catch (err) {
    try { if (fs.existsSync(tmpBackupPath)) fs.unlinkSync(tmpBackupPath); } catch (_) {}
    throw err;
  }

  // Retain latest 7 daily backup files in backupsDir
  try {
    const files = fs
      .readdirSync(backupsDir)
      .filter((f) => /^gaavcurry-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f))
      .sort()
      .reverse();
    for (const oldFile of files.slice(7)) {
      try {
        fs.unlinkSync(path.join(backupsDir, oldFile));
      } catch (_) {}
    }
  } catch (_) {}

  const stat = fs.statSync(backupPath);
  return {
    ok: true,
    fileName,
    backupPath,
    sizeKB: Math.round(stat.size / 1024),
    createdAt: new Date().toISOString()
  };
}

function listSqliteBackups() {
  const backupsDir = path.join(path.dirname(SQLITE_PATH), "backups");
  if (!fs.existsSync(backupsDir)) return [];
  try {
    return fs
      .readdirSync(backupsDir)
      .filter((f) => f.endsWith(".sqlite"))
      .map((f) => {
        const s = fs.statSync(path.join(backupsDir, f));
        return {
          fileName: f,
          sizeKB: Math.round(s.size / 1024),
          updatedAt: s.mtime.toISOString()
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (_) {
    return [];
  }
}

function getKvMeta(key) {
  const row = stmts.getKv.get(String(key));
  return row ? row.value : null;
}

function setKvMeta(key, valueStr) {
  stmts.upsertKv.run(String(key), String(valueStr ?? ""), new Date().toISOString());
}

function getDatabaseHealth() {
  const counts = {
    menuItems: sql.prepare("SELECT COUNT(*) AS c FROM menu_items").get().c,
    orders: sql.prepare("SELECT COUNT(*) AS c FROM orders").get().c,
    customers: sql.prepare("SELECT COUNT(*) AS c FROM customers").get().c,
    chatThreads: sql.prepare("SELECT COUNT(*) AS c FROM chat_threads").get().c,
    chatMessages: sql.prepare("SELECT COUNT(*) AS c FROM chat_messages").get().c,
    whatsappSessions: sql.prepare("SELECT COUNT(*) AS c FROM whatsapp_sessions").get().c,
    ownerNotifications: sql.prepare("SELECT COUNT(*) AS c FROM owner_notifications").get().c,
    webhookLogs: sql.prepare("SELECT COUNT(*) AS c FROM webhook_logs").get().c
  };
  const journalMode = sql.prepare("PRAGMA journal_mode").get()?.journal_mode || "wal";
  const migrationRow = stmts.getKv.get("migrated_from_json_v1");
  let migrationInfo = null;
  if (migrationRow?.value) {
    try {
      migrationInfo = JSON.parse(migrationRow.value);
    } catch (_) {}
  }

  let dbSizeBytes = 0;
  let walSizeBytes = 0;
  try {
    if (fs.existsSync(SQLITE_PATH)) dbSizeBytes = fs.statSync(SQLITE_PATH).size;
    if (fs.existsSync(SQLITE_PATH + "-wal")) walSizeBytes = fs.statSync(SQLITE_PATH + "-wal").size;
  } catch (_) {}

  return {
    engine: "SQLite3 Native C++ (node:sqlite DatabaseSync)",
    journalMode: String(journalMode).toUpperCase(),
    nodeVersion: process.version,
    sqliteFile: path.basename(SQLITE_PATH),
    dbSizeKB: Math.round((dbSizeBytes + walSizeBytes) / 1024),
    legacyBackupPresent: fs.existsSync(LEGACY_BACKUP_PATH),
    migrationInfo,
    tableCounts: counts
  };
}

syncOutboundWebhookLogsToChats();

(function normalizeBhakriSpellingInDb() {
  if (getKvMeta("bhakri_spelling_v1") === "1") return;
  const fixText = (s) => String(s || "")
    .replace(/BHAKARI/g, "BHAKRI")
    .replace(/Bhakari/g, "Bhakri")
    .replace(/bhakari/g, "bhakri");
  let changed = false;
  for (const m of (db.menu || [])) {
    for (const f of ["name", "description", "piecesLabel"]) {
      if (m && typeof m[f] === "string" && /bhakari/i.test(m[f])) {
        m[f] = fixText(m[f]);
        changed = true;
      }
    }
  }
  if (changed) saveDb(db);
  try {
    const ings = sql.prepare("SELECT id, name FROM ingredients WHERE LOWER(name) LIKE '%bhakari%'").all();
    const upd = sql.prepare("UPDATE ingredients SET name = ? WHERE id = ?");
    for (const ing of ings) {
      upd.run(fixText(ing.name), ing.id);
    }
  } catch (_) {}
  setKvMeta("bhakri_spelling_v1", "1");
})();

(function normalizeThaliPiecesSlashInDb() {
  if (getKvMeta("thali_pieces_slash_v1") === "1") return;
  let changed = false;
  for (const m of (db.menu || [])) {
    if (!m || typeof m.piecesLabel !== "string") continue;
    const pl = m.piecesLabel;
    if (/chapati/i.test(pl) && /bhakri/i.test(pl) && pl.includes(",")) {
      m.piecesLabel = pl.replace(/,\s*/g, " / ").replace(/BHAKRI/g, "Bhakri");
      changed = true;
    } else if (pl.includes("BHAKRI")) {
      m.piecesLabel = pl.replace(/BHAKRI/g, "Bhakri");
      changed = true;
    }
  }
  if (changed) saveDb(db);
  setKvMeta("thali_pieces_slash_v1", "1");
})();

function upsertSingleOrder(order, opts = {}) {
  if (!order || !order.orderId) return;
  const orderId = String(order.orderId);
  const now = new Date().toISOString();
  if (!Array.isArray(db.orders)) db.orders = [];
  let idx = db.orders.findIndex((o) => o && o.orderId === orderId);
  if (idx < 0) {
    db.orders.unshift(order);
    idx = 0;
  } else {
    db.orders[idx] = order;
  }
  const orderJson = JSON.stringify(order);
  const custPhone = normalizePhoneClean(order.customer?.phone || "");
  runInTransaction(() => {
    stmts.upsertOrder.run(
      orderId,
      custPhone || null,
      order.customer?.name ? String(order.customer.name) : null,
      order.status ? String(order.status) : "Placed",
      Number(order.total) || 0,
      order.payment?.method ? String(order.payment.method) : null,
      order.payment?.status ? String(order.payment.status) : null,
      order.createdAt ? String(order.createdAt) : now,
      idx,
      orderJson
    );
    _rowHashes.orders.set(orderId, `${idx}:${orderJson}`);
    if (opts.syncConfig) {
      const configStr = JSON.stringify(db.config || {});
      if (configStr !== _rowHashes.config) {
        stmts.upsertKv.run("config", configStr, now);
        _rowHashes.config = configStr;
      }
    }
  });
}

function saveKvKey(key, value) {
  const now = new Date().toISOString();
  const str = JSON.stringify(value ?? null);
  if (_rowHashes[key] === str) return;
  stmts.upsertKv.run(String(key), str, now);
  _rowHashes[key] = str;
}

module.exports = {
  sql,
  runInTransaction,
  db,
  saveDb,
  saveKvKey,
  upsertSingleOrder,
  getOperatingStatus,
  calculateCartPricing,
  addOwnerNotification,
  addWebhookLog,
  logChatMessage,
  formatWhatsAppPayloadForChat,
  syncOutboundWebhookLogsToChats,
  loadAllWhatsAppSessions,
  saveWhatsAppSession,
  hasProcessedWamid,
  markProcessedWamid,
  getNextOrderId,
  createSqliteBackupSnapshot,
  listSqliteBackups,
  getKvMeta,
  setKvMeta,
  getDatabaseHealth
};
