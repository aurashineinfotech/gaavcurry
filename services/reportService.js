const { sql } = require("../data/store");
const { ensureInventorySeeded } = require("./inventoryService");

function round2(n) {
  return Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
}

function formatCompact(amount, unit) {
  const num = Number(amount) || 0;
  if (unit === "g") return num >= 1000 ? `${(num / 1000).toFixed(2)} kg` : `${Math.round(num)} g`;
  if (unit === "ml") return num >= 1000 ? `${(num / 1000).toFixed(2)} L` : `${Math.round(num)} ml`;
  return `${Math.round(num)} ${unit || "pcs"}`;
}

function getRecipeCostMap() {
  ensureInventorySeeded();
  const rows = sql
    .prepare(
      `SELECT r.dish_id, r.ingredient_id, r.quantity, i.name AS ingredient_name, i.unit, i.cost_per_unit
       FROM dish_recipes r
       JOIN ingredients i ON i.id = r.ingredient_id`
    )
    .all();

  const byDish = {};
  for (const r of rows) {
    if (!byDish[r.dish_id]) byDish[r.dish_id] = { costPerPlate: 0, items: [] };
    const lineCost = (Number(r.quantity) || 0) * (Number(r.cost_per_unit) || 0);
    byDish[r.dish_id].costPerPlate += lineCost;
    byDish[r.dish_id].items.push({
      ingredientId: r.ingredient_id,
      ingredientName: r.ingredient_name,
      quantity: Number(r.quantity) || 0,
      unit: r.unit || "g",
      costPerUnit: Number(r.cost_per_unit) || 0
    });
  }
  return byDish;
}

function resolveDishId(item, menuList) {
  if (item?.id) return item.id;
  const target = String(item?.name || "").trim().toLowerCase();
  if (!target) return null;
  const found = (menuList || []).find((m) => String(m.name || "").trim().toLowerCase() === target);
  return found ? found.id : null;
}

function buildMoneyReport({ db, ds, toIstDateKey }) {
  const recipeMap = getRecipeCostMap();
  const menuList = db.menu || [];
  const allOrders = ds.filteredOrders || [];

  const isCancelled = (o) => ["Cancelled", "Rejected"].includes(o?.status);
  const isUnpaidDraft = (o) => ["Payment Pending", "Payment Verification Pending"].includes(o?.status);
  const validOrders = allOrders.filter((o) => !isCancelled(o) && !isUnpaidDraft(o));
  const cancelledOrders = allOrders.filter((o) => isCancelled(o));

  let grossSales = 0;
  let paidRevenue = 0;
  let pendingRevenue = 0;
  let itemsSubtotal = 0;
  let packingCollected = 0;
  let deliveryCollected = 0;
  let borzoCost = 0;
  let gstCollected = 0;
  let discountsGiven = 0;
  let estimatedIngredientCost = 0;

  const paymentMap = {};
  const dailyMap = {};

  const orderLedger = allOrders.map((o) => {
    const cancelled = isCancelled(o);
    const total = Number(o.total || 0);
    const subtotal = Number(o.subtotal || 0);
    const discount = Number(o.couponDiscount || 0);
    const packing = Number(o.packingCharge || 0);
    const delivery = Number(o.deliveryCharge || 0);
    const gst = Number(o.gstAmount || 0);
    const bCost = Number(o.partner?.borzoActualFee ?? o.partner?.deliveryFee ?? 0) || 0;
    const isPaid = o.payment?.status === "PAID";
    const payMethod = String(o.payment?.method || "UPI").trim();
    const dateIst = toIstDateKey(o.createdAt);

    let orderIngCost = 0;
    for (const it of o.items || []) {
      const dId = resolveDishId(it, menuList);
      const qty = Math.max(1, Number(it.qty) || 1);
      if (dId && recipeMap[dId]) {
        orderIngCost += recipeMap[dId].costPerPlate * qty;
      }
    }
    orderIngCost = round2(orderIngCost);
    const estProfit = cancelled ? 0 : round2(subtotal - discount - orderIngCost + (delivery - bCost));

    const isUnpaidDraft = o.status === "Payment Pending" || o.status === "Payment Verification Pending";
    if (!cancelled && !isUnpaidDraft) {
      grossSales += total;
      if (isPaid) paidRevenue += total;
      else pendingRevenue += total;
      itemsSubtotal += subtotal;
      packingCollected += packing;
      deliveryCollected += delivery;
      borzoCost += bCost;
      gstCollected += gst;
      discountsGiven += discount;
      estimatedIngredientCost += orderIngCost;

      if (!paymentMap[payMethod]) {
        paymentMap[payMethod] = { method: payMethod, orderCount: 0, paidAmount: 0, pendingAmount: 0, totalAmount: 0 };
      }
      paymentMap[payMethod].orderCount += 1;
      paymentMap[payMethod].totalAmount += total;
      if (isPaid) paymentMap[payMethod].paidAmount += total;
      else paymentMap[payMethod].pendingAmount += total;

      if (!dailyMap[dateIst]) {
        dailyMap[dateIst] = {
          date: dateIst,
          orders: 0,
          grossSales: 0,
          paidRevenue: 0,
          pendingRevenue: 0,
          discounts: 0,
          gst: 0,
          ingredientCost: 0,
          estProfit: 0
        };
      }
      dailyMap[dateIst].orders += 1;
      dailyMap[dateIst].grossSales += total;
      if (isPaid) dailyMap[dateIst].paidRevenue += total;
      else dailyMap[dateIst].pendingRevenue += total;
      dailyMap[dateIst].discounts += discount;
      dailyMap[dateIst].gst += gst;
      dailyMap[dateIst].ingredientCost += orderIngCost;
      dailyMap[dateIst].estProfit += estProfit;
    }

    return {
      orderId: o.orderId,
      dateIst,
      createdAt: o.createdAt,
      customerName: o.customer?.name || "Customer",
      customerPhone: o.customer?.phone || "",
      source: o.source || "WhatsApp",
      orderType: o.orderType === "DINE_IN" ? `Dine-In${o.tableNo ? " (" + o.tableNo + ")" : ""}` : o.orderType === "TAKEAWAY" ? "Takeaway" : "Delivery",
      status: o.status,
      paymentMethod: payMethod,
      paymentStatus: o.payment?.status || "PENDING",
      itemsCount: (o.items || []).reduce((s, i) => s + (Number(i.qty) || 1), 0),
      subtotal: round2(subtotal),
      discount: round2(discount),
      packing: round2(packing),
      delivery: round2(delivery),
      borzoCost: round2(bCost),
      gst: round2(gst),
      total: round2(total),
      ingredientCost: cancelled ? 0 : orderIngCost,
      estProfit
    };
  });

  const cancelledValue = cancelledOrders.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const deliveryNet = round2(deliveryCollected - borzoCost);
  const estimatedGrossProfit = round2(itemsSubtotal - discountsGiven - estimatedIngredientCost + deliveryNet);

  return {
    timeframe: ds.timeframe,
    summary: {
      totalOrders: allOrders.length,
      validOrdersCount: validOrders.length,
      cancelledOrdersCount: cancelledOrders.length,
      cancelledValue: round2(cancelledValue),
      grossSales: round2(grossSales),
      paidRevenue: round2(paidRevenue),
      pendingRevenue: round2(pendingRevenue),
      itemsSubtotal: round2(itemsSubtotal),
      packingCollected: round2(packingCollected),
      deliveryCollected: round2(deliveryCollected),
      borzoCost: round2(borzoCost),
      deliveryNet,
      gstCollected: round2(gstCollected),
      discountsGiven: round2(discountsGiven),
      estimatedIngredientCost: round2(estimatedIngredientCost),
      estimatedGrossProfit,
      aov: validOrders.length > 0 ? round2(grossSales / validOrders.length) : 0
    },
    paymentBreakdown: Object.values(paymentMap).map((p) => ({
      ...p,
      paidAmount: round2(p.paidAmount),
      pendingAmount: round2(p.pendingAmount),
      totalAmount: round2(p.totalAmount)
    })),
    dailyTrend: Object.values(dailyMap)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({
        ...d,
        grossSales: round2(d.grossSales),
        paidRevenue: round2(d.paidRevenue),
        discounts: round2(d.discounts),
        ingredientCost: round2(d.ingredientCost),
        estProfit: round2(d.estProfit)
      })),
    orderLedger
  };
}

function buildFullItemReport({ db, ds, periodStartIso, periodEndIso }) {
  ensureInventorySeeded();
  const recipeMap = getRecipeCostMap();
  const menuList = db.menu || [];
  const allOrders = ds.filteredOrders || [];
  const isCancelled = (o) => ["Cancelled", "Rejected"].includes(o?.status);

  const dishStats = {};
  for (const m of menuList) {
    const rec = recipeMap[m.id] || { costPerPlate: 0, items: [] };
    dishStats[m.id] = {
      dishId: m.id,
      dishName: m.name,
      category: m.category || "Menu",
      price: Number(m.price) || 0,
      inStock: m.inStock !== false,
      platesSold: 0,
      cancelledPlates: 0,
      grossRevenue: 0,
      recipeCostPerPlate: round2(rec.costPerPlate),
      totalIngredientCost: 0,
      grossProfit: 0,
      marginPct: 0,
      recipeItems: rec.items,
      ingredientsConsumed: {}
    };
  }

  for (const o of allOrders) {
    const cancelled = isCancelled(o);
    const isUnpaidDraft = o.status === "Payment Pending" || o.status === "Payment Verification Pending";
    if (isUnpaidDraft) continue;
    for (const it of o.items || []) {
      const dId = resolveDishId(it, menuList) || `CUSTOM-${it.name}`;
      const qty = Math.max(1, Number(it.qty) || 1);
      const unitPrice = Number(it.price) || 0;

      if (!dishStats[dId]) {
        const rec = recipeMap[dId] || { costPerPlate: 0, items: [] };
        dishStats[dId] = {
          dishId: dId,
          dishName: it.name || dId,
          category: "Custom / Archived",
          price: unitPrice,
          inStock: true,
          platesSold: 0,
          cancelledPlates: 0,
          grossRevenue: 0,
          recipeCostPerPlate: round2(rec.costPerPlate),
          totalIngredientCost: 0,
          grossProfit: 0,
          marginPct: 0,
          recipeItems: rec.items,
          ingredientsConsumed: {}
        };
      }

      if (cancelled) {
        dishStats[dId].cancelledPlates += qty;
      } else {
        dishStats[dId].platesSold += qty;
        dishStats[dId].grossRevenue += unitPrice * qty;
        for (const r of dishStats[dId].recipeItems) {
          const key = r.ingredientId;
          if (!dishStats[dId].ingredientsConsumed[key]) {
            dishStats[dId].ingredientsConsumed[key] = {
              name: r.ingredientName,
              unit: r.unit,
              qty: 0
            };
          }
          dishStats[dId].ingredientsConsumed[key].qty += r.quantity * qty;
        }
      }
    }
  }

  let totalPlatesSold = 0;
  let totalDishRevenue = 0;
  let totalDishIngredientCost = 0;

  const dishes = Object.values(dishStats)
    .map((d) => {
      const ingCost = round2(d.recipeCostPerPlate * d.platesSold);
      const rev = round2(d.grossRevenue);
      const profit = round2(rev - ingCost);
      const marginPct = rev > 0 ? round2((profit / rev) * 100) : 0;
      const consumedList = Object.values(d.ingredientsConsumed).map(
        (x) => `${formatCompact(x.qty, x.unit)} ${x.name}`
      );

      totalPlatesSold += d.platesSold;
      totalDishRevenue += rev;
      totalDishIngredientCost += ingCost;

      return {
        dishId: d.dishId,
        dishName: d.dishName,
        category: d.category,
        price: d.price,
        inStock: d.inStock,
        platesSold: d.platesSold,
        cancelledPlates: d.cancelledPlates,
        grossRevenue: rev,
        recipeCostPerPlate: d.recipeCostPerPlate,
        totalIngredientCost: ingCost,
        grossProfit: profit,
        marginPct,
        ingredientsUsedSummary: consumedList.join(", ") || (d.platesSold > 0 ? "No recipe mapped" : "—")
      };
    })
    .sort((a, b) => b.grossRevenue - a.grossRevenue || b.platesSold - a.platesSold || a.dishName.localeCompare(b.dishName));

  // Raw Material Stock & Consumption in period
  const rawIngs = sql.prepare("SELECT * FROM ingredients ORDER BY category ASC, name ASC").all();
  const movConds = [];
  const movParams = [];
  if (periodStartIso) {
    movConds.push("created_at >= ?");
    movParams.push(periodStartIso);
  }
  if (periodEndIso) {
    movConds.push("created_at <= ?");
    movParams.push(periodEndIso);
  }
  const whereClause = movConds.length > 0 ? `WHERE ${movConds.join(" AND ")}` : "";
  const movAgg = sql
    .prepare(
      `SELECT ingredient_id,
              SUM(CASE WHEN movement_type = 'DEDUCT' THEN ABS(quantity_delta) WHEN movement_type = 'RESTORE' THEN -ABS(quantity_delta) ELSE 0 END) AS consumed,
              SUM(CASE WHEN movement_type = 'WASTAGE' THEN ABS(quantity_delta) ELSE 0 END) AS wastage,
              SUM(CASE WHEN movement_type = 'RESTOCK' THEN quantity_delta ELSE 0 END) AS restocked
       FROM stock_movements
       ${whereClause}
       GROUP BY ingredient_id`
    )
    .all(...movParams);

  const movMap = {};
  for (const r of movAgg) movMap[r.ingredient_id] = r;

  let totalStockValuationInr = 0;
  let totalConsumedCostInr = 0;

  const ingredients = rawIngs.map((ing) => {
    const m = movMap[ing.id] || {};
    const cur = Number(ing.current_stock) || 0;
    const thresh = Number(ing.low_stock_threshold) || 0;
    const costPerUnit = Number(ing.cost_per_unit) || 0;
    const consumed = Math.max(0, Number(m.consumed) || 0);
    const wastage = Math.max(0, Number(m.wastage) || 0);
    const restocked = Math.max(0, Number(m.restocked) || 0);
    const stockValueInr = round2(cur * costPerUnit);
    const consumedCostInr = round2(consumed * costPerUnit);

    totalStockValuationInr += stockValueInr;
    totalConsumedCostInr += consumedCostInr;

    return {
      id: ing.id,
      name: ing.name,
      category: ing.category,
      unit: ing.unit,
      currentStock: cur,
      lowStockThreshold: thresh,
      costPerUnit,
      stockValueInr,
      consumedInPeriod: consumed,
      wastageInPeriod: wastage,
      restockedInPeriod: restocked,
      consumedCostInr,
      status: cur <= 0 ? "OUT OF STOCK" : cur <= thresh ? "LOW STOCK" : "OK"
    };
  });

  const topDish = dishes.find((d) => d.platesSold > 0);

  return {
    timeframe: ds.timeframe,
    summary: {
      totalDishesCount: dishes.length,
      dishesSoldCount: dishes.filter((d) => d.platesSold > 0).length,
      totalPlatesSold,
      totalDishRevenue: round2(totalDishRevenue),
      totalDishIngredientCost: round2(totalDishIngredientCost),
      totalDishGrossProfit: round2(totalDishRevenue - totalDishIngredientCost),
      topSellingDish: topDish ? `${topDish.dishName} (${topDish.platesSold})` : "—",
      totalStockValuationInr: round2(totalStockValuationInr),
      totalConsumedCostInr: round2(totalConsumedCostInr)
    },
    dishes,
    ingredients
  };
}

module.exports = {
  buildMoneyReport,
  buildFullItemReport
};
