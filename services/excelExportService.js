/**
 * Executive-Grade Styled Excel (.xlsx) Export Service using ExcelJS
 * Produces CA-ready GST Registers, Executive Summaries & Item Sales Reports.
 */
const ExcelJS = require("exceljs");

const INR_FMT = '"₹"#,##0.00';
const INT_FMT = "#,##0";

const COLORS = {
  bannerBg: "FF064E3B",      // Deep Royal Emerald
  subBannerBg: "FFECFDF5",   // Soft Mint
  subBannerText: "FF065F46",
  headerBg: "FF0F766E",      // Teal Emerald
  zebraBg: "FFF8FAFC",       // Subtle Slate
  white: "FFFFFFFF",
  totalBg: "FFFEF3C7",       // Warm Gold Highlight
  totalText: "FF064E3B",
  borderLight: "FFE2E8F0",
  borderDark: "FF94A3B8",
  greenBg: "FFDCFCE7",
  greenText: "FF166534",
  amberBg: "FFFEF3C7",
  amberText: "FF92400E",
  redBg: "FFFEE2E2",
  redText: "FF991B1B"
};

function thinBorder(color = COLORS.borderLight) {
  return {
    top: { style: "thin", color: { argb: color } },
    left: { style: "thin", color: { argb: color } },
    bottom: { style: "thin", color: { argb: color } },
    right: { style: "thin", color: { argb: color } }
  };
}

function applyBanner(ws, title, subtitle, colCount) {
  ws.mergeCells(1, 1, 1, colCount);
  const r1 = ws.getRow(1);
  r1.getCell(1).value = title;
  r1.getCell(1).font = { name: "Calibri", size: 14, bold: true, color: { argb: COLORS.white } };
  r1.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.bannerBg } };
  r1.getCell(1).alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  r1.height = 28;

  ws.mergeCells(2, 1, 2, colCount);
  const r2 = ws.getRow(2);
  r2.getCell(1).value = subtitle;
  r2.getCell(1).font = { name: "Calibri", size: 10, bold: true, color: { argb: COLORS.subBannerText } };
  r2.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.subBannerBg } };
  r2.getCell(1).alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  r2.height = 20;

  ws.getRow(3).height = 8;
}

function styleHeaderRow(row, colCount) {
  row.height = 32;
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: COLORS.white } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.headerBg } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = thinBorder("FF0D9488");
  }
}

function autoSizeColumns(ws, startRow, minW = 14, maxW = 48) {
  ws.columns.forEach((col) => {
    let maxLen = minW;
    col.eachCell({ includeEmpty: false }, (cell, rowNumber) => {
      if (rowNumber < startRow) return;
      const val = cell.value;
      let str = "";
      if (val && typeof val === "object" && val.result !== undefined) {
        str = String(val.result);
      } else if (val !== null && val !== undefined) {
        str = String(val);
      }
      // Extra padding on header row for AutoFilter arrow & currency symbols
      const extra = rowNumber === startRow ? 5 : cell.numFmt && cell.numFmt.includes("₹") ? 5 : 3;
      const firstLine = str.split("\n")[0];
      if (firstLine.length + extra > maxLen) {
        maxLen = firstLine.length + extra;
      }
    });
    col.width = Math.min(maxW, Math.max(minW, maxLen));
  });
}

function formatIstDate(isoStr) {
  try {
    return new Date(isoStr).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  } catch (_) {
    return "";
  }
}

function formatIstTime(isoStr) {
  try {
    return new Date(isoStr).toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true
    });
  } catch (_) {
    return "";
  }
}

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

async function buildGstReportWorkbook({ ds, gstin, periodLabel, generatedIst }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Gaav Curry • PARAMPARA FOODS";
  wb.created = new Date();

  const totalCgst = round2(ds.summary.gstCollected / 2);
  const totalSgst = round2(ds.summary.gstCollected - totalCgst);

  // ==================== SHEET 1: 1_GST_Summary ====================
  const wsSum = wb.addWorksheet("1_GST_Summary", {
    views: [{ state: "frozen", ySplit: 4 }],
    pageSetup: { orientation: "portrait", fitToPage: true }
  });
  applyBanner(
    wsSum,
    "PARAMPARA FOODS — Gaav Curry (Chav Maharashtrachi)",
    `CA & GST Executive Summary  |  GSTIN: ${gstin}  |  Period: ${periodLabel}  |  Generated: ${generatedIst}`,
    3
  );

  const sumHeader = wsSum.getRow(4);
  sumHeader.values = ["Particulars / Metric", "Amount / Value", "Accounting Notes"];
  styleHeaderRow(sumHeader, 3);

  const sumItems = [
    { label: "Report Period", val: periodLabel, fmt: null, note: "Selected filter window", bold: false },
    { label: "Verified Active Orders", val: ds.summary.orderCount, fmt: INT_FMT, note: "Excludes Cancelled & Rejected orders", bold: false },
    { label: "Cancelled / Rejected Orders", val: ds.summary.cancelledCount, fmt: INT_FMT, note: "Excluded from taxable turnover", bold: false },
    { label: "Gross Verified Sales (₹)", val: round2(ds.summary.totalSales), fmt: INR_FMT, note: "Total customer billed value", bold: true, highlight: "green" },
    { label: "Average Order Value (₹)", val: round2(ds.summary.aov), fmt: INR_FMT, note: "Gross Sales ÷ Active Orders", bold: false },
    { label: "Promo Discounts Given (₹)", val: round2(ds.summary.discountsGiven), fmt: INR_FMT, note: "Coupon discounts applied", bold: false },
    { label: "Total GST Collected (₹)", val: round2(ds.summary.gstCollected), fmt: INR_FMT, note: "Output GST (CGST + SGST) under SAC 996331", bold: true, highlight: "amber" },
    { label: "   ↳ CGST Share (2.5% / Half)", val: totalCgst, fmt: INR_FMT, note: "Central Goods & Services Tax", bold: false },
    { label: "   ↳ SGST Share (2.5% / Half)", val: totalSgst, fmt: INR_FMT, note: "State Goods & Services Tax", bold: false },
    { label: "Delivery Fee Collected from Customers (₹)", val: round2(ds.summary.deliveryCollected), fmt: INR_FMT, note: "Billed to customers", bold: false },
    { label: "Actual Borzo Courier Wallet Spent (₹)", val: round2(ds.summary.borzoActualSpent), fmt: INR_FMT, note: "Includes Borzo 18% B2B GST (non-ITC)", bold: false },
    {
      label: "Net Delivery Margin / Subsidy (₹)",
      val: round2(ds.summary.deliveryNetMargin),
      fmt: INR_FMT,
      note: "Customer Delivery Collected − Borzo Wallet Spent",
      bold: true,
      highlight: ds.summary.deliveryNetMargin >= 0 ? "green" : "red"
    },
    { label: "Kitchen & Overhead Expenses (Logged) (₹)", val: round2(ds.summary.manualExpensesTotal), fmt: INR_FMT, note: "Raw material, gas, packing, staff, rent (Sheet 4)", bold: false },
    { label: "Total All Business Expenses (₹)", val: round2(ds.summary.totalAllExpenses), fmt: INR_FMT, note: "Borzo Courier Spend + Kitchen Expenses", bold: true, highlight: "amber" },
    {
      label: "Estimated Net Profit (After GST & Expenses) (₹)",
      val: round2(ds.summary.estimatedNetProfit),
      fmt: INR_FMT,
      note: "Gross Sales − Output GST − Total All Expenses",
      bold: true,
      highlight: (ds.summary.estimatedNetProfit || 0) >= 0 ? "green" : "red"
    }
  ];

  sumItems.forEach((item, idx) => {
    const r = wsSum.getRow(5 + idx);
    r.values = [item.label, item.val, item.note];
    r.height = 22;
    const bg =
      item.highlight === "green"
        ? COLORS.greenBg
        : item.highlight === "amber"
        ? COLORS.amberBg
        : item.highlight === "red"
        ? COLORS.redBg
        : idx % 2 === 1
        ? COLORS.zebraBg
        : COLORS.white;

    for (let c = 1; c <= 3; c++) {
      const cell = r.getCell(c);
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: bg } };
      cell.border = thinBorder();
      cell.font = {
        name: "Calibri",
        size: 10.5,
        bold: !!item.bold,
        color: {
          argb:
            item.highlight === "green"
              ? COLORS.greenText
              : item.highlight === "amber"
              ? COLORS.amberText
              : item.highlight === "red"
              ? COLORS.redText
              : "FF0F172A"
        }
      };
      cell.alignment = { vertical: "middle", horizontal: c === 2 ? "right" : "left", indent: c === 1 ? 1 : 0 };
      if (c === 2 && item.fmt) cell.numFmt = item.fmt;
    }
  });
  wsSum.getColumn(1).width = 42;
  wsSum.getColumn(2).width = 22;
  wsSum.getColumn(3).width = 44;

  // ==================== SHEET 2: 2_GST_Sales_Register ====================
  const regHeaders = [
    "Order ID",
    "Date (IST)",
    "Time (IST)",
    "Status",
    "Type",
    "Customer Name",
    "Phone",
    "Area / Locality",
    "Items Ordered",
    "Food Subtotal (₹)",
    "Discount (₹)",
    "Packing (₹)",
    "Delivery Fee (₹)",
    "Taxable Value (₹)",
    "GST %",
    "CGST (₹)",
    "SGST (₹)",
    "Total GST (₹)",
    "Grand Total (₹)",
    "Pay Mode",
    "Pay Status",
    "UTR / Transaction Ref"
  ];
  const colCount = regHeaders.length;
  const wsReg = wb.addWorksheet("2_GST_Sales_Register", {
    views: [{ state: "frozen", ySplit: 4 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
  });

  applyBanner(
    wsReg,
    "PARAMPARA FOODS — Gaav Curry | GST Sales Register",
    `GSTIN: ${gstin}  |  SAC: 996331 (Restaurant Service)  |  Period: ${periodLabel}  |  Generated: ${generatedIst}`,
    colCount
  );

  const regHeaderRow = wsReg.getRow(4);
  regHeaderRow.values = regHeaders;
  styleHeaderRow(regHeaderRow, colCount);

  const currencyCols = new Set([10, 11, 12, 13, 14, 16, 17, 18, 19]);
  const centerCols = new Set([1, 2, 3, 4, 5, 7, 15, 20, 21]);

  let totSub = 0, totDisc = 0, totPack = 0, totDel = 0, totTax = 0, totCgst = 0, totSgst = 0, totGst = 0, totGrand = 0;

  if (ds.filteredOrders.length === 0) {
    const emptyRow = wsReg.getRow(5);
    emptyRow.getCell(1).value = "No orders found in selected period.";
    emptyRow.height = 22;
  } else {
    ds.filteredOrders.forEach((o, idx) => {
      const subtotal = round2(o.subtotal);
      const discount = round2(o.couponDiscount);
      const packing = round2(o.packingCharge);
      const delivery = round2(o.deliveryCharge);
      const gstAmt = round2(o.gstAmount);
      const cgst = round2(gstAmt / 2);
      const sgst = round2(gstAmt - cgst);
      const grand = round2(o.total);
      const isInclGst = String(o.gstType || "").toUpperCase() === "INCLUSIVE";
      const rawTaxable = Math.max(0, round2(subtotal - discount + packing));
      const taxable = isInclGst ? Math.max(0, round2(rawTaxable - gstAmt)) : rawTaxable;
      const isCancelled = o.status === "Cancelled" || o.status === "Rejected";
      const isUnpaidPending = o.status === "Payment Pending" || o.status === "Payment Verification Pending";

      if (!isCancelled && !isUnpaidPending) {
        totSub += subtotal;
        totDisc += discount;
        totPack += packing;
        totDel += delivery;
        totTax += taxable;
        totCgst += cgst;
        totSgst += sgst;
        totGst += gstAmt;
        totGrand += grand;
      }

      const cleanArea = String(o.customer?.areaName || "").split("(")[0].trim();
      const itemsText = (o.items || []).map((i) => `${i.qty}x ${i.name}`).join(", ");
      const payStatus = String(o.payment?.status || "");
      const row = wsReg.getRow(5 + idx);
      row.values = [
        o.orderId,
        formatIstDate(o.createdAt),
        formatIstTime(o.createdAt),
        o.status || "",
        o.orderType || "LIVE",
        o.customer?.name || "",
        String(o.customer?.phone || ""),
        cleanArea,
        itemsText,
        subtotal,
        discount,
        packing,
        delivery,
        taxable,
        o.gstEnabled ? Number(o.gstRate || 5) : 0,
        cgst,
        sgst,
        gstAmt,
        grand,
        o.payment?.method || "UPI",
        payStatus,
        o.payment?.utr || o.payment?.razorpayPaymentId || ""
      ];
      const estLines = Math.max(1, Math.ceil(itemsText.length / 44), Math.ceil(cleanArea.length / 26));
      row.height = Math.max(22, estLines * 15 + 8);

      const rowBg = isCancelled ? COLORS.redBg : idx % 2 === 1 ? COLORS.zebraBg : COLORS.white;
      for (let c = 1; c <= colCount; c++) {
        const cell = row.getCell(c);
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: rowBg } };
        cell.border = thinBorder();
        cell.font = {
          name: "Calibri",
          size: 10,
          bold: c === 1 || c === 19,
          color: { argb: isCancelled ? COLORS.redText : "FF0F172A" }
        };
        if (currencyCols.has(c)) {
          cell.numFmt = INR_FMT;
          cell.alignment = { vertical: "middle", horizontal: "right" };
        } else if (centerCols.has(c)) {
          cell.alignment = { vertical: "middle", horizontal: "center" };
        } else {
          cell.alignment = { vertical: "middle", horizontal: "left", wrapText: c === 8 || c === 9 };
        }

        // Highlight Pay Status cell
        if (c === 21 && !isCancelled) {
          if (payStatus === "PAID") {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.greenBg } };
            cell.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: COLORS.greenText } };
          } else if (payStatus.includes("COD")) {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.amberBg } };
            cell.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: COLORS.amberText } };
          }
        }
      }
    });

    // TOTAL ROW
    const totalRowIdx = 5 + ds.filteredOrders.length;
    const totalRow = wsReg.getRow(totalRowIdx);
    totalRow.values = [
      "TOTAL (Valid)",
      "",
      "",
      `${ds.summary.orderCount} Orders`,
      "",
      "",
      "",
      "",
      "",
      round2(totSub),
      round2(totDisc),
      round2(totPack),
      round2(totDel),
      round2(totTax),
      "",
      round2(totCgst),
      round2(totSgst),
      round2(totGst),
      round2(totGrand),
      "",
      "",
      ""
    ];
    totalRow.height = 25;
    for (let c = 1; c <= colCount; c++) {
      const cell = totalRow.getCell(c);
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.totalBg } };
      cell.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: COLORS.totalText } };
      cell.border = {
        top: { style: "thin", color: { argb: COLORS.borderDark } },
        bottom: { style: "double", color: { argb: COLORS.totalText } },
        left: { style: "thin", color: { argb: COLORS.borderLight } },
        right: { style: "thin", color: { argb: COLORS.borderLight } }
      };
      if (currencyCols.has(c)) {
        cell.numFmt = INR_FMT;
        cell.alignment = { vertical: "middle", horizontal: "right" };
      } else {
        cell.alignment = { vertical: "middle", horizontal: "center" };
      }
    }

    wsReg.autoFilter = {
      from: { row: 4, column: 1 },
      to: { row: 4 + ds.filteredOrders.length, column: colCount }
    };
  }

  autoSizeColumns(wsReg, 4, 14, 48);
  wsReg.getColumn(7).width = 18; // Phone
  wsReg.getColumn(8).width = 28; // Area / Locality
  wsReg.getColumn(9).width = 48; // Items Ordered
  wsReg.getColumn(22).width = 24; // UTR / Ref

  // ==================== SHEET 3: 3_Dish_Wise_Sales ====================
  const wsDishes = wb.addWorksheet("3_Dish_Wise_Sales", {
    views: [{ state: "frozen", ySplit: 4 }],
    pageSetup: { orientation: "portrait", fitToPage: true }
  });
  applyBanner(
    wsDishes,
    "PARAMPARA FOODS — Gaav Curry | Item-Wise Dish Sales",
    `Period: ${periodLabel}  |  Generated: ${generatedIst}`,
    5
  );
  const dishHeader = wsDishes.getRow(4);
  dishHeader.values = ["Rank", "Dish Name", "Diet", "Portions Sold", "Gross Revenue (₹)"];
  styleHeaderRow(dishHeader, 5);

  let totalPortions = 0, totalRev = 0;
  if (ds.allDishStats.length === 0) {
    wsDishes.getRow(5).getCell(2).value = "No dish sales recorded in selected period.";
  } else {
    ds.allDishStats.forEach((d, idx) => {
      totalPortions += Number(d.count || 0);
      totalRev += round2(d.revenue);
      const r = wsDishes.getRow(5 + idx);
      r.values = [idx + 1, d.name, d.isVeg ? "Veg" : "Non-Veg", Number(d.count || 0), round2(d.revenue)];
      r.height = 21;
      const bg = idx % 2 === 1 ? COLORS.zebraBg : COLORS.white;
      for (let c = 1; c <= 5; c++) {
        const cell = r.getCell(c);
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: bg } };
        cell.border = thinBorder();
        cell.font = { name: "Calibri", size: 10, bold: c === 2, color: { argb: "FF0F172A" } };
        cell.alignment = { vertical: "middle", horizontal: c >= 4 ? "right" : c === 1 || c === 3 ? "center" : "left" };
        if (c === 4) cell.numFmt = INT_FMT;
        if (c === 5) cell.numFmt = INR_FMT;
        if (c === 3) {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: d.isVeg ? COLORS.greenBg : COLORS.redBg } };
          cell.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: d.isVeg ? COLORS.greenText : COLORS.redText } };
        }
      }
    });

    const dTot = wsDishes.getRow(5 + ds.allDishStats.length);
    dTot.values = ["", "TOTAL", "", totalPortions, round2(totalRev)];
    dTot.height = 24;
    for (let c = 1; c <= 5; c++) {
      const cell = dTot.getCell(c);
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.totalBg } };
      cell.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: COLORS.totalText } };
      cell.border = {
        top: { style: "thin", color: { argb: COLORS.borderDark } },
        bottom: { style: "double", color: { argb: COLORS.totalText } }
      };
      if (c === 4) { cell.numFmt = INT_FMT; cell.alignment = { vertical: "middle", horizontal: "right" }; }
      if (c === 5) { cell.numFmt = INR_FMT; cell.alignment = { vertical: "middle", horizontal: "right" }; }
    }
  }
  autoSizeColumns(wsDishes, 4, 12, 46);

  // ==================== SHEET 4: 4_Expenses_&_Net_Profit ====================
  const wsExp = wb.addWorksheet("4_Expenses_&_Net_Profit", {
    views: [{ state: "frozen", ySplit: 4 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
  });
  applyBanner(
    wsExp,
    "PARAMPARA FOODS — Gaav Curry | All Business Expenses & Net Profit",
    `Includes Borzo Courier Wallet Spend (with 18% GST) + Kitchen / Overhead Expenses  |  Period: ${periodLabel}  |  Generated: ${generatedIst}`,
    7
  );
  const expHeader = wsExp.getRow(4);
  expHeader.values = ["Expense ID", "Date (IST)", "Category", "Description / Particulars", "Payment Mode", "Input GST Paid (₹)", "Total Expense (₹)"];
  styleHeaderRow(expHeader, 7);

  const allExpRows = [
    ...(ds.filteredExpenses || []).map((e) => ({
      id: e.id || "EXP",
      dateIst: e.dateIst || formatIstDate(e.createdAt),
      category: e.category || "Kitchen Expense",
      description: e.description || "",
      paymentMode: e.paymentMode || "UPI / Cash",
      gstPaid: round2(e.gstPaid),
      amount: round2(e.amount)
    })),
    ...(ds.borzoExpenses || [])
  ].sort((a, b) => String(b.dateIst || "").localeCompare(String(a.dateIst || "")));

  let totExpGst = 0;
  let totExpAmt = 0;

  if (allExpRows.length === 0) {
    const emptyR = wsExp.getRow(5);
    emptyR.getCell(1).value = "No expenses logged in this period. Use '+ Add Expense' in Reports to log chicken, gas, rent, or packing bills.";
    wsExp.mergeCells(5, 1, 5, 7);
    emptyR.height = 24;
  } else {
    allExpRows.forEach((exp, idx) => {
      totExpGst += round2(exp.gstPaid);
      totExpAmt += round2(exp.amount);
      const r = wsExp.getRow(5 + idx);
      r.values = [exp.id, exp.dateIst, exp.category, exp.description, exp.paymentMode, round2(exp.gstPaid), round2(exp.amount)];
      const estLines = Math.max(1, Math.ceil(String(exp.description || "").length / 42));
      r.height = Math.max(22, estLines * 15 + 8);
      const bg = idx % 2 === 1 ? COLORS.zebraBg : COLORS.white;
      for (let c = 1; c <= 7; c++) {
        const cell = r.getCell(c);
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: bg } };
        cell.border = thinBorder();
        cell.font = { name: "Calibri", size: 10, bold: c === 7, color: { argb: "FF0F172A" } };
        if (c >= 6) {
          cell.numFmt = INR_FMT;
          cell.alignment = { vertical: "middle", horizontal: "right" };
        } else if (c === 1 || c === 2 || c === 5) {
          cell.alignment = { vertical: "middle", horizontal: "center" };
        } else {
          cell.alignment = { vertical: "middle", horizontal: "left", wrapText: c === 4 };
        }
      }
    });

    const expTot = wsExp.getRow(5 + allExpRows.length);
    expTot.values = ["TOTAL EXPENSES", "", `${allExpRows.length} Entries`, "", "", round2(totExpGst), round2(totExpAmt)];
    expTot.height = 25;
    for (let c = 1; c <= 7; c++) {
      const cell = expTot.getCell(c);
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.totalBg } };
      cell.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: COLORS.totalText } };
      cell.border = {
        top: { style: "thin", color: { argb: COLORS.borderDark } },
        bottom: { style: "double", color: { argb: COLORS.totalText } }
      };
      if (c >= 6) {
        cell.numFmt = INR_FMT;
        cell.alignment = { vertical: "middle", horizontal: "right" };
      } else {
        cell.alignment = { vertical: "middle", horizontal: "center" };
      }
    }
    wsExp.autoFilter = {
      from: { row: 4, column: 1 },
      to: { row: 4 + allExpRows.length, column: 7 }
    };
  }
  autoSizeColumns(wsExp, 4, 15, 46);
  wsExp.getColumn(4).width = 44;

  return wb.xlsx.writeBuffer();
}

function addStyledTableSheet(wb, { sheetName, title, subtitle, headers, rows, totalRow = null, currencyCols = [], intCols = [], centerCols = [], wrapCols = [], landscape = true }) {
  const colCount = headers.length;
  const ws = wb.addWorksheet(sheetName, {
    views: [{ state: "frozen", ySplit: 4 }],
    pageSetup: { orientation: landscape ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
  });
  applyBanner(ws, title, subtitle, colCount);
  const hRow = ws.getRow(4);
  hRow.values = headers;
  styleHeaderRow(hRow, colCount);

  const curSet = new Set(currencyCols);
  const intSet = new Set(intCols);
  const ctrSet = new Set(centerCols);
  const wrapSet = new Set(wrapCols);

  if (!rows || rows.length === 0) {
    const emptyR = ws.getRow(5);
    emptyR.getCell(1).value = "No records found in the selected period.";
    ws.mergeCells(5, 1, 5, colCount);
    emptyR.height = 24;
  } else {
    rows.forEach((vals, idx) => {
      const r = ws.getRow(5 + idx);
      r.values = vals;
      let maxLines = 1;
      wrapSet.forEach((cIdx) => {
        const len = String(vals[cIdx - 1] || "").length;
        maxLines = Math.max(maxLines, Math.ceil(len / 38));
      });
      r.height = Math.max(21, maxLines * 15 + 6);
      const bg = idx % 2 === 1 ? COLORS.zebraBg : COLORS.white;
      for (let c = 1; c <= colCount; c++) {
        const cell = r.getCell(c);
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: bg } };
        cell.border = thinBorder();
        cell.font = { name: "Calibri", size: 10, bold: c === 1, color: { argb: "FF0F172A" } };
        if (curSet.has(c)) {
          cell.numFmt = INR_FMT;
          cell.alignment = { vertical: "middle", horizontal: "right" };
        } else if (intSet.has(c)) {
          cell.numFmt = INT_FMT;
          cell.alignment = { vertical: "middle", horizontal: "right" };
        } else if (ctrSet.has(c)) {
          cell.alignment = { vertical: "middle", horizontal: "center" };
        } else {
          cell.alignment = { vertical: "middle", horizontal: "left", wrapText: wrapSet.has(c) };
        }
      }
    });

    if (totalRow) {
      const tRow = ws.getRow(5 + rows.length);
      tRow.values = totalRow;
      tRow.height = 25;
      for (let c = 1; c <= colCount; c++) {
        const cell = tRow.getCell(c);
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.totalBg } };
        cell.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: COLORS.totalText } };
        cell.border = {
          top: { style: "thin", color: { argb: COLORS.borderDark } },
          bottom: { style: "double", color: { argb: COLORS.totalText } }
        };
        if (curSet.has(c)) {
          cell.numFmt = INR_FMT;
          cell.alignment = { vertical: "middle", horizontal: "right" };
        } else if (intSet.has(c)) {
          cell.numFmt = INT_FMT;
          cell.alignment = { vertical: "middle", horizontal: "right" };
        } else {
          cell.alignment = { vertical: "middle", horizontal: "center" };
        }
      }
    }

    ws.autoFilter = {
      from: { row: 4, column: 1 },
      to: { row: 4 + rows.length, column: colCount }
    };
  }

  autoSizeColumns(ws, 4, 14, 46);
  return ws;
}

async function buildMoneyReportWorkbook({ report, ds, generatedIst }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Gaav Curry • PARAMPARA FOODS";
  const s = report.summary || {};
  const periodLabel = String(report.timeframe || "TODAY").toUpperCase();
  const manualExpTotal = round2(ds?.summary?.manualExpensesTotal || 0);
  const totalAllExp = round2((s.borzoCost || 0) + manualExpTotal);
  const netProfitAfterExp = round2((s.grossSales || 0) - (s.gstCollected || 0) - totalAllExp);

  // Sheet 1: Money Summary
  addStyledTableSheet(wb, {
    sheetName: "1_Money_Summary",
    title: "PARAMPARA FOODS — Gaav Curry | Money & Profit Summary",
    subtitle: `Period: ${periodLabel}  |  Generated: ${generatedIst}`,
    headers: ["Financial Metric", "Value / Amount", "Notes"],
    rows: [
      ["Total Orders (All)", s.totalOrders || 0, "Includes valid + cancelled"],
      ["Valid Orders (Non-Cancelled)", s.validOrdersCount || 0, "Confirmed / Active / Delivered"],
      ["Cancelled / Rejected Orders", s.cancelledOrdersCount || 0, `Cancelled Value: ₹${round2(s.cancelledValue)}`],
      ["Gross Sales (₹)", round2(s.grossSales), "Total customer billed amount"],
      ["Paid Revenue Received (₹)", round2(s.paidRevenue), "Collected via Cashfree / UPI / Delivered COD"],
      ["Pending / Unpaid Revenue (₹)", round2(s.pendingRevenue), "Awaiting payment / COD collection"],
      ["Items Subtotal (₹)", round2(s.itemsSubtotal), "Food value before discounts & charges"],
      ["Discounts Given (₹)", round2(s.discountsGiven), "Promo coupons applied"],
      ["Packing Charges Collected (₹)", round2(s.packingCollected), "Customer packing fee"],
      ["Delivery Charges Collected (₹)", round2(s.deliveryCollected), "Customer delivery fee"],
      ["Borzo Courier Wallet Cost (₹)", round2(s.borzoCost), "Actual courier spend (incl. 18% GST)"],
      ["Net Delivery Margin (₹)", round2(s.deliveryNet), "Delivery collected minus Borzo cost"],
      ["Output GST Collected (₹)", round2(s.gstCollected), "CGST + SGST liability"],
      ["Kitchen & Overhead Expenses (₹)", manualExpTotal, "Logged raw material, gas, rent, staff bills"],
      ["Total Business Expenses (₹)", totalAllExp, "Borzo Courier + Kitchen Expenses"],
      ["Estimated Raw Ingredient Cost (₹)", round2(s.estimatedIngredientCost), "Based on mapped dish recipes"],
      ["Estimated Kitchen Gross Profit (₹)", round2(s.estimatedGrossProfit), "Sales minus recipe ingredient cost"],
      ["Net Profit After GST & All Expenses (₹)", netProfitAfterExp, "Gross Sales − GST − All Expenses"],
      ["Average Order Value (₹)", round2(s.aov), "Gross Sales ÷ Valid Orders"]
    ],
    intCols: [],
    currencyCols: [],
    landscape: false
  });
  const wsSum = wb.getWorksheet("1_Money_Summary");
  [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19].forEach((offset) => {
    const cell = wsSum.getRow(4 + offset).getCell(2);
    cell.numFmt = INR_FMT;
    cell.alignment = { vertical: "middle", horizontal: "right" };
  });
  [1, 2, 3].forEach((offset) => {
    const cell = wsSum.getRow(4 + offset).getCell(2);
    cell.numFmt = INT_FMT;
    cell.alignment = { vertical: "middle", horizontal: "right" };
  });
  wsSum.getColumn(1).width = 40;
  wsSum.getColumn(2).width = 20;
  wsSum.getColumn(3).width = 42;

  // Sheet 2: Payment Breakdown
  addStyledTableSheet(wb, {
    sheetName: "2_Payment_Breakdown",
    title: "PARAMPARA FOODS — Gaav Curry | Payment Method Breakdown",
    subtitle: `Period: ${periodLabel}  |  Generated: ${generatedIst}`,
    headers: ["Payment Method", "Orders Count", "Total Amount (₹)", "Share (%)"],
    rows: (report.paymentBreakdown || []).map((p) => {
      const cnt = Number(p.orderCount ?? p.count ?? 0);
      const amt = round2(p.totalAmount ?? p.amount);
      const grossTot = Number(report?.summary?.grossSales || 0);
      const pct = p.sharePct !== undefined
        ? `${p.sharePct}%`
        : grossTot > 0
          ? `${round2((amt / grossTot) * 100)}%`
          : "0%";
      return [p.method || "UPI", cnt, amt, pct];
    }),
    intCols: [2],
    currencyCols: [3],
    centerCols: [4],
    landscape: false
  });

  // Sheet 3: Daily Trend
  addStyledTableSheet(wb, {
    sheetName: "3_Daily_Trend",
    title: "PARAMPARA FOODS — Gaav Curry | Daily Sales Trend",
    subtitle: `Period: ${periodLabel}  |  Generated: ${generatedIst}`,
    headers: ["Date (IST)", "Orders", "Gross Sales (₹)", "Paid Revenue (₹)", "Pending (₹)", "Discounts (₹)", "GST (₹)"],
    rows: (report.dailyTrend || []).map((d) => [
      d.date || "",
      Number(d.orders || 0),
      round2(d.grossSales),
      round2(d.paidRevenue),
      round2(d.pendingRevenue),
      round2(d.discounts),
      round2(d.gst)
    ]),
    intCols: [2],
    currencyCols: [3, 4, 5, 6, 7],
    centerCols: [1]
  });

  // Sheet 4: Order Money Ledger
  addStyledTableSheet(wb, {
    sheetName: "4_Order_Money_Ledger",
    title: "PARAMPARA FOODS — Gaav Curry | Order-by-Order Money Ledger",
    subtitle: `Period: ${periodLabel}  |  Generated: ${generatedIst}`,
    headers: ["Order ID", "Date (IST)", "Customer", "Status", "Pay Mode", "Pay Status", "Subtotal (₹)", "Discount (₹)", "Delivery (₹)", "GST (₹)", "Total (₹)"],
    rows: (report.orderLedger || []).map((o) => [
      o.orderId,
      o.dateIst || "",
      o.customerName || "",
      o.status || "",
      o.paymentMethod || "",
      o.paymentStatus || "",
      round2(o.subtotal),
      round2(o.discount),
      round2(o.delivery ?? o.deliveryCharge),
      round2(o.gst ?? o.gstAmount),
      round2(o.total)
    ]),
    currencyCols: [7, 8, 9, 10, 11],
    centerCols: [1, 2, 4, 5, 6]
  });

  // Sheet 5: All Expenses (Borzo + Kitchen)
  const expRows = [
    ...(ds?.filteredExpenses || []).map((e) => [
      e.id || "EXP",
      e.dateIst || formatIstDate(e.createdAt),
      e.category || "Kitchen Expense",
      e.description || "",
      e.paymentMode || "UPI",
      round2(e.gstPaid),
      round2(e.amount)
    ]),
    ...(ds?.borzoExpenses || []).map((b) => [
      b.id,
      b.dateIst,
      b.category,
      b.description,
      b.paymentMode,
      round2(b.gstPaid),
      round2(b.amount)
    ])
  ];
  const totExpGst = expRows.reduce((acc, r) => acc + r[5], 0);
  const totExpAmt = expRows.reduce((acc, r) => acc + r[6], 0);
  addStyledTableSheet(wb, {
    sheetName: "5_All_Expenses",
    title: "PARAMPARA FOODS — Gaav Curry | All Expenses Ledger",
    subtitle: `Borzo Courier + Kitchen Bills  |  Period: ${periodLabel}  |  Generated: ${generatedIst}`,
    headers: ["Expense ID", "Date (IST)", "Category", "Description", "Mode", "Input GST (₹)", "Amount (₹)"],
    rows: expRows,
    totalRow: expRows.length ? ["TOTAL EXPENSES", "", `${expRows.length} Entries`, "", "", round2(totExpGst), round2(totExpAmt)] : null,
    currencyCols: [6, 7],
    centerCols: [1, 2, 5],
    wrapCols: [4]
  });

  return wb.xlsx.writeBuffer();
}

async function buildItemReportWorkbook({ report, generatedIst }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Gaav Curry • PARAMPARA FOODS";
  const s = report.summary || {};
  const periodLabel = String(report.timeframe || "TODAY").toUpperCase();

  addStyledTableSheet(wb, {
    sheetName: "1_Item_Summary",
    title: "PARAMPARA FOODS — Gaav Curry | Full Item & Stock Summary",
    subtitle: `Period: ${periodLabel}  |  Generated: ${generatedIst}`,
    headers: ["Metric", "Value", "Details"],
    rows: [
      ["Report Period", periodLabel, "Selected filter timeframe"],
      ["Total Menu Dishes", s.totalDishesCount || 0, "Active catalog size"],
      ["Dishes With Sales", s.dishesSoldCount || 0, "Dishes ordered in period"],
      ["Total Plates Sold", s.totalPlatesSold || 0, "Total portions"],
      ["Total Dish Revenue (₹)", round2(s.totalDishRevenue), "Gross dish revenue"],
      ["Total Raw Ingredient Cost (₹)", round2(s.totalDishIngredientCost), "Recipe cost of sold dishes"],
      ["Total Dish Gross Profit (₹)", round2(s.totalDishGrossProfit), "Dish revenue minus recipe cost"],
      ["Top Selling Dish", s.topSellingDish || "—", "Highest revenue dish"],
      ["Current Stock Valuation (₹)", round2(s.totalStockValuationInr), "Live kitchen raw material value"],
      ["Raw Material Consumed Cost (₹)", round2(s.totalConsumedCostInr), "Consumed during period"]
    ],
    landscape: false
  });
  const wsSum = wb.getWorksheet("1_Item_Summary");
  [5, 6, 7, 9, 10].forEach((offset) => {
    const cell = wsSum.getRow(4 + offset).getCell(2);
    cell.numFmt = INR_FMT;
    cell.alignment = { vertical: "middle", horizontal: "right" };
  });
  wsSum.getColumn(1).width = 36;
  wsSum.getColumn(2).width = 24;
  wsSum.getColumn(3).width = 38;

  const dishes = report.dishes || [];
  addStyledTableSheet(wb, {
    sheetName: "2_Dish_Profitability",
    title: "PARAMPARA FOODS — Gaav Curry | Dish-Wise Sales & Margin",
    subtitle: `Period: ${periodLabel}  |  Generated: ${generatedIst}`,
    headers: ["Dish ID", "Dish Name", "Category", "Price (₹)", "Plates Sold", "Cancelled", "Revenue (₹)", "Recipe Cost/Plate (₹)", "Ingredient Cost (₹)", "Gross Profit (₹)", "Margin %", "Ingredients Used"],
    rows: dishes.map((d) => [
      d.dishId,
      d.dishName,
      d.category,
      round2(d.price),
      Number(d.platesSold || 0),
      Number(d.cancelledPlates || 0),
      round2(d.grossRevenue),
      round2(d.recipeCostPerPlate),
      round2(d.totalIngredientCost),
      round2(d.grossProfit),
      `${d.marginPct || 0}%`,
      d.ingredientsUsedSummary || ""
    ]),
    totalRow: dishes.length
      ? [
          "TOTAL",
          `${dishes.length} Dishes`,
          "",
          "",
          dishes.reduce((a, d) => a + Number(d.platesSold || 0), 0),
          dishes.reduce((a, d) => a + Number(d.cancelledPlates || 0), 0),
          round2(dishes.reduce((a, d) => a + Number(d.grossRevenue || 0), 0)),
          "",
          round2(dishes.reduce((a, d) => a + Number(d.totalIngredientCost || 0), 0)),
          round2(dishes.reduce((a, d) => a + Number(d.grossProfit || 0), 0)),
          "",
          ""
        ]
      : null,
    currencyCols: [4, 7, 8, 9, 10],
    intCols: [5, 6],
    centerCols: [1, 11],
    wrapCols: [12]
  });

  const ings = report.ingredients || [];
  addStyledTableSheet(wb, {
    sheetName: "3_Raw_Stock_Valuation",
    title: "PARAMPARA FOODS — Gaav Curry | Raw Material Stock & Valuation",
    subtitle: `Period: ${periodLabel}  |  Generated: ${generatedIst}`,
    headers: ["ID", "Ingredient Name", "Category", "Unit", "Current Stock", "Low Threshold", "Cost/Unit (₹)", "Stock Value (₹)", "Consumed", "Consumed Cost (₹)", "Wastage", "Restocked", "Status"],
    rows: ings.map((i) => [
      i.id,
      i.name,
      i.category,
      i.unit,
      round2(i.currentStock),
      round2(i.lowStockThreshold),
      round2(i.costPerUnit),
      round2(i.stockValueInr),
      round2(i.consumedInPeriod),
      round2(i.consumedCostInr),
      round2(i.wastageInPeriod),
      round2(i.restockedInPeriod),
      i.status || "OK"
    ]),
    totalRow: ings.length
      ? [
          "TOTAL",
          `${ings.length} Ingredients`,
          "",
          "",
          "",
          "",
          "",
          round2(ings.reduce((a, i) => a + Number(i.stockValueInr || 0), 0)),
          "",
          round2(ings.reduce((a, i) => a + Number(i.consumedCostInr || 0), 0)),
          "",
          "",
          ""
        ]
      : null,
    currencyCols: [7, 8, 10],
    centerCols: [1, 4, 13]
  });

  return wb.xlsx.writeBuffer();
}

module.exports = { buildGstReportWorkbook, buildMoneyReportWorkbook, buildItemReportWorkbook };
