const { sql, runInTransaction, db, addOwnerNotification } = require("../data/store");

const DEFAULT_INGREDIENTS = [
  { id: "ING-CHICKEN", name: "Chicken (Curry / Tandoori Cut)", category: "Poultry & Meat", unit: "g", currentStock: 20000, lowStockThreshold: 3000, costPerUnit: 0.26 },
  { id: "ING-MUTTON", name: "Mutton (Gavran Cut)", category: "Poultry & Meat", unit: "g", currentStock: 15000, lowStockThreshold: 2500, costPerUnit: 0.78 },
  { id: "ING-PANEER", name: "Fresh Malai Paneer", category: "Dairy & Paneer", unit: "g", currentStock: 10000, lowStockThreshold: 1500, costPerUnit: 0.42 },
  { id: "ING-EGGS", name: "Farm Eggs", category: "Poultry & Meat", unit: "pcs", currentStock: 120, lowStockThreshold: 24, costPerUnit: 7 },
  { id: "ING-SURMAI", name: "Surmai (King Fish Slices)", category: "Seafood", unit: "pcs", currentStock: 40, lowStockThreshold: 8, costPerUnit: 140 },
  { id: "ING-POMFRET", name: "Whole Pomfret", category: "Seafood", unit: "pcs", currentStock: 25, lowStockThreshold: 5, costPerUnit: 220 },
  { id: "ING-BANGDA", name: "Bangda (Mackerel)", category: "Seafood", unit: "pcs", currentStock: 40, lowStockThreshold: 8, costPerUnit: 65 },
  { id: "ING-PRAWNS", name: "Kolambi (Cleaned Prawns)", category: "Seafood", unit: "g", currentStock: 8000, lowStockThreshold: 1500, costPerUnit: 0.65 },
  { id: "ING-RICE", name: "Basmati & Indrayani Rice", category: "Grains & Flour", unit: "g", currentStock: 50000, lowStockThreshold: 5000, costPerUnit: 0.11 },
  { id: "ING-JAWAR", name: "Jawar Flour (Bhakari)", category: "Grains & Flour", unit: "g", currentStock: 25000, lowStockThreshold: 3000, costPerUnit: 0.06 },
  { id: "ING-RICE-FLOUR", name: "Tandul Flour (Rice Bhakari / Modak)", category: "Grains & Flour", unit: "g", currentStock: 20000, lowStockThreshold: 2500, costPerUnit: 0.07 },
  { id: "ING-WHEAT", name: "Wheat & Maida Flour (Chapati / Naan / Puri)", category: "Grains & Flour", unit: "g", currentStock: 30000, lowStockThreshold: 4000, costPerUnit: 0.05 },
  { id: "ING-BESAN", name: "Besan (Gram Flour)", category: "Grains & Flour", unit: "g", currentStock: 15000, lowStockThreshold: 2000, costPerUnit: 0.09 },
  { id: "ING-VADE-MIX", name: "Kombdi Vade Multigrain Mix", category: "Grains & Flour", unit: "g", currentStock: 12000, lowStockThreshold: 2000, costPerUnit: 0.12 },
  { id: "ING-MATKI-DAL", name: "Matki, Masoor & Tur Dal", category: "Vegetables & Pulses", unit: "g", currentStock: 20000, lowStockThreshold: 3000, costPerUnit: 0.13 },
  { id: "ING-VANGI-VEG", name: "Brinjal & Fresh Sabji Mix", category: "Vegetables & Pulses", unit: "g", currentStock: 15000, lowStockThreshold: 2000, costPerUnit: 0.08 },
  { id: "ING-SABUDANA", name: "Sabudana & Potato Mix", category: "Vegetables & Pulses", unit: "g", currentStock: 10000, lowStockThreshold: 1500, costPerUnit: 0.09 },
  { id: "ING-PAV", name: "Mumbai Ladi Pav", category: "Grains & Flour", unit: "pcs", currentStock: 150, lowStockThreshold: 30, costPerUnit: 5 },
  { id: "ING-KOKAM-MILK", name: "Coconut Milk & Kokam Extract", category: "Beverages & Sides", unit: "ml", currentStock: 20000, lowStockThreshold: 3000, costPerUnit: 0.09 },
  { id: "ING-CURD", name: "Fresh Curd / Buttermilk", category: "Dairy & Paneer", unit: "ml", currentStock: 15000, lowStockThreshold: 2000, costPerUnit: 0.08 },
  { id: "ING-AAMRAS", name: "Ratnagiri Hapus Mango Pulp", category: "Beverages & Sides", unit: "ml", currentStock: 10000, lowStockThreshold: 1500, costPerUnit: 0.35 },
  { id: "ING-PCS-PAPAD", name: "Roasted / Fried Papad", category: "Items / Pieces", unit: "pcs", currentStock: 200, lowStockThreshold: 30, costPerUnit: 5 },
  { id: "ING-PCS-BHAKARI", name: "Jawar / Rice Bhakari (Pieces)", category: "Items / Pieces", unit: "pcs", currentStock: 120, lowStockThreshold: 20, costPerUnit: 12 },
  { id: "ING-PCS-CHAPATI", name: "Wheat Chapati (Pieces)", category: "Items / Pieces", unit: "pcs", currentStock: 150, lowStockThreshold: 30, costPerUnit: 8 },
  { id: "ING-PCS-PURI", name: "Puri (Pieces)", category: "Items / Pieces", unit: "pcs", currentStock: 200, lowStockThreshold: 40, costPerUnit: 6 },
  { id: "ING-PCS-PURANPOLI", name: "Puran Poli (Pieces)", category: "Items / Pieces", unit: "pcs", currentStock: 60, lowStockThreshold: 12, costPerUnit: 22 },
  { id: "ING-PCS-MODAK", name: "Ukadiche Modak (Pieces)", category: "Items / Pieces", unit: "pcs", currentStock: 60, lowStockThreshold: 12, costPerUnit: 20 },
  { id: "ING-PCS-VADE", name: "Kombdi Vade (Pieces)", category: "Items / Pieces", unit: "pcs", currentStock: 120, lowStockThreshold: 25, costPerUnit: 10 },
  { id: "ING-PCS-SABUVADA", name: "Sabudana Vada (Pieces)", category: "Items / Pieces", unit: "pcs", currentStock: 80, lowStockThreshold: 15, costPerUnit: 18 },
  { id: "ING-PCS-KOTHIMBIR", name: "Kothimbir Vadi (Pieces)", category: "Items / Pieces", unit: "pcs", currentStock: 100, lowStockThreshold: 20, costPerUnit: 10 },
  { id: "ING-PCS-THALIBOX", name: "Disposable Thali / Meal Box", category: "Items / Pieces", unit: "pcs", currentStock: 250, lowStockThreshold: 40, costPerUnit: 14 },
  { id: "ING-PCS-CONTAINER", name: "Parcel Gravy Container", category: "Items / Pieces", unit: "pcs", currentStock: 300, lowStockThreshold: 50, costPerUnit: 7 },
  { id: "ING-BOMBIL", name: "Bombil (Bombay Duck)", category: "Seafood", unit: "pcs", currentStock: 60, lowStockThreshold: 10, costPerUnit: 45 },
  { id: "ING-MANDELI", name: "Mandeli Fish", category: "Seafood", unit: "pcs", currentStock: 100, lowStockThreshold: 20, costPerUnit: 10 },
  { id: "ING-SUKAT", name: "Jawla / Sukat (Dry Prawns)", category: "Seafood", unit: "g", currentStock: 3000, lowStockThreshold: 500, costPerUnit: 0.45 },
  { id: "ING-MUSHROOM", name: "Fresh Mushrooms", category: "Vegetables & Pulses", unit: "g", currentStock: 5000, lowStockThreshold: 800, costPerUnit: 0.30 },
  { id: "ING-KAJU", name: "Cashew Nuts (Kaju)", category: "Vegetables & Pulses", unit: "g", currentStock: 3000, lowStockThreshold: 500, costPerUnit: 0.85 },
  { id: "ING-NOODLES", name: "Hakka Noodles", category: "Grains & Flour", unit: "g", currentStock: 15000, lowStockThreshold: 2000, costPerUnit: 0.12 },
  { id: "ING-PCS-GULAB", name: "Gulab Jamun (Pieces)", category: "Items / Pieces", unit: "pcs", currentStock: 80, lowStockThreshold: 16, costPerUnit: 12 },
  { id: "ING-PCS-WATER", name: "Mineral Water Bottles", category: "Items / Pieces", unit: "pcs", currentStock: 100, lowStockThreshold: 20, costPerUnit: 8 },
  { id: "ING-PCS-COLDDRINK", name: "Cold Drinks (Bottles/Cans)", category: "Items / Pieces", unit: "pcs", currentStock: 80, lowStockThreshold: 15, costPerUnit: 18 },
  { id: "ING-PCS-PARATHA", name: "Paratha (Aloo / Veg / Paneer)", category: "Items / Pieces", unit: "pcs", currentStock: 60, lowStockThreshold: 12, costPerUnit: 25 }
];

const DEFAULT_RECIPES = {
  "TH-01": [{ ingredientId: "ING-VANGI-VEG", quantity: 140 }, { ingredientId: "ING-MATKI-DAL", quantity: 80 }, { ingredientId: "ING-RICE", quantity: 150 }, { ingredientId: "ING-WHEAT", quantity: 100 }],
  "TH-02": [{ ingredientId: "ING-BESAN", quantity: 90 }, { ingredientId: "ING-JAWAR", quantity: 160 }, { ingredientId: "ING-RICE", quantity: 120 }],
  "TH-03": [{ ingredientId: "ING-VANGI-VEG", quantity: 150 }, { ingredientId: "ING-WHEAT", quantity: 120 }, { ingredientId: "ING-RICE", quantity: 100 }],
  "TH-04": [{ ingredientId: "ING-EGGS", quantity: 2 }, { ingredientId: "ING-RICE", quantity: 150 }, { ingredientId: "ING-JAWAR", quantity: 160 }],
  "TH-05": [{ ingredientId: "ING-CHICKEN", quantity: 250 }, { ingredientId: "ING-RICE", quantity: 150 }, { ingredientId: "ING-JAWAR", quantity: 160 }, { ingredientId: "ING-KOKAM-MILK", quantity: 100 }],
  "TH-06": [{ ingredientId: "ING-CHICKEN", quantity: 250 }, { ingredientId: "ING-VADE-MIX", quantity: 150 }, { ingredientId: "ING-RICE", quantity: 120 }, { ingredientId: "ING-KOKAM-MILK", quantity: 100 }],
  "TH-07": [{ ingredientId: "ING-CHICKEN", quantity: 320 }, { ingredientId: "ING-RICE", quantity: 160 }, { ingredientId: "ING-JAWAR", quantity: 160 }, { ingredientId: "ING-KOKAM-MILK", quantity: 150 }],
  "TH-08": [{ ingredientId: "ING-MUTTON", quantity: 250 }, { ingredientId: "ING-RICE", quantity: 150 }, { ingredientId: "ING-JAWAR", quantity: 160 }, { ingredientId: "ING-KOKAM-MILK", quantity: 100 }],
  "TH-09": [{ ingredientId: "ING-MUTTON", quantity: 320 }, { ingredientId: "ING-RICE", quantity: 160 }, { ingredientId: "ING-JAWAR", quantity: 160 }, { ingredientId: "ING-KOKAM-MILK", quantity: 150 }],
  "TH-10": [{ ingredientId: "ING-BANGDA", quantity: 1 }, { ingredientId: "ING-RICE", quantity: 150 }, { ingredientId: "ING-RICE-FLOUR", quantity: 140 }, { ingredientId: "ING-KOKAM-MILK", quantity: 100 }],
  "TH-11": [{ ingredientId: "ING-SURMAI", quantity: 1 }, { ingredientId: "ING-RICE", quantity: 150 }, { ingredientId: "ING-RICE-FLOUR", quantity: 140 }, { ingredientId: "ING-KOKAM-MILK", quantity: 150 }],
  "TH-12": [{ ingredientId: "ING-POMFRET", quantity: 1 }, { ingredientId: "ING-RICE", quantity: 150 }, { ingredientId: "ING-RICE-FLOUR", quantity: 140 }, { ingredientId: "ING-KOKAM-MILK", quantity: 150 }],
  "VM-01": [{ ingredientId: "ING-VANGI-VEG", quantity: 220 }],
  "VM-02": [{ ingredientId: "ING-MATKI-DAL", quantity: 140 }],
  "VM-03": [{ ingredientId: "ING-BESAN", quantity: 100 }],
  "VM-04": [{ ingredientId: "ING-MATKI-DAL", quantity: 140 }],
  "VM-05": [{ ingredientId: "ING-PANEER", quantity: 200 }],
  "VM-06": [{ ingredientId: "ING-MATKI-DAL", quantity: 120 }],
  "NV-01": [{ ingredientId: "ING-CHICKEN", quantity: 250 }],
  "NV-02": [{ ingredientId: "ING-CHICKEN", quantity: 250 }],
  "NV-03": [{ ingredientId: "ING-MUTTON", quantity: 250 }],
  "NV-04": [{ ingredientId: "ING-MUTTON", quantity: 220 }],
  "NV-05": [{ ingredientId: "ING-EGGS", quantity: 2 }],
  "NV-06": [{ ingredientId: "ING-PRAWNS", quantity: 200 }],
  "NV-07": [{ ingredientId: "ING-SURMAI", quantity: 1 }],
  "BR-01": [{ ingredientId: "ING-RICE", quantity: 220 }, { ingredientId: "ING-VANGI-VEG", quantity: 160 }, { ingredientId: "ING-CURD", quantity: 50 }],
  "BR-02": [{ ingredientId: "ING-CHICKEN", quantity: 200 }, { ingredientId: "ING-RICE", quantity: 220 }, { ingredientId: "ING-CURD", quantity: 50 }],
  "BR-03": [{ ingredientId: "ING-CHICKEN", quantity: 300 }, { ingredientId: "ING-RICE", quantity: 280 }, { ingredientId: "ING-CURD", quantity: 60 }],
  "BR-04": [{ ingredientId: "ING-MUTTON", quantity: 220 }, { ingredientId: "ING-RICE", quantity: 240 }, { ingredientId: "ING-CURD", quantity: 60 }],
  "BR-05": [{ ingredientId: "ING-PRAWNS", quantity: 180 }, { ingredientId: "ING-RICE", quantity: 220 }, { ingredientId: "ING-CURD", quantity: 50 }],
  "BD-01": [{ ingredientId: "ING-JAWAR", quantity: 80 }],
  "BD-02": [{ ingredientId: "ING-RICE-FLOUR", quantity: 80 }],
  "BD-03": [{ ingredientId: "ING-WHEAT", quantity: 50 }],
  "BD-04": [{ ingredientId: "ING-VADE-MIX", quantity: 150 }],
  "BD-05": [{ ingredientId: "ING-WHEAT", quantity: 90 }, { ingredientId: "ING-CURD", quantity: 20 }],
  "BD-06": [{ ingredientId: "ING-WHEAT", quantity: 90 }, { ingredientId: "ING-CURD", quantity: 20 }],
  "SN-01": [{ ingredientId: "ING-SABUDANA", quantity: 160 }],
  "SN-02": [{ ingredientId: "ING-SABUDANA", quantity: 80 }, { ingredientId: "ING-PAV", quantity: 1 }],
  "SN-03": [{ ingredientId: "ING-MATKI-DAL", quantity: 100 }, { ingredientId: "ING-PAV", quantity: 2 }],
  "SN-04": [{ ingredientId: "ING-BESAN", quantity: 100 }],
  "TD-01": [{ ingredientId: "ING-PANEER", quantity: 200 }, { ingredientId: "ING-CURD", quantity: 40 }],
  "TD-02": [{ ingredientId: "ING-CHICKEN", quantity: 400 }, { ingredientId: "ING-CURD", quantity: 50 }],
  "TD-03": [{ ingredientId: "ING-CHICKEN", quantity: 800 }, { ingredientId: "ING-CURD", quantity: 90 }],
  "BV-01": [{ ingredientId: "ING-KOKAM-MILK", quantity: 200 }],
  "BV-02": [{ ingredientId: "ING-CURD", quantity: 250 }],
  "BV-03": [{ ingredientId: "ING-KOKAM-MILK", quantity: 250 }],
  "BV-04": [{ ingredientId: "ING-WHEAT", quantity: 100 }],
  "BV-05": [{ ingredientId: "ING-RICE-FLOUR", quantity: 100 }],
  "BV-06": [{ ingredientId: "ING-AAMRAS", quantity: 150 }],
  "BV-07": [{ ingredientId: "ING-CHICKEN", quantity: 200 }, { ingredientId: "ING-RICE", quantity: 150 }, { ingredientId: "ING-AAMRAS", quantity: 100 }, { ingredientId: "ING-JAWAR", quantity: 160 }]
};

const DEFAULT_PIECE_RECIPES = {
  "TH-01": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-BHAKARI", quantity: 2 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "TH-02": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-BHAKARI", quantity: 2 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "TH-03": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-PURI", quantity: 5 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "TH-04": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-BHAKARI", quantity: 2 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "TH-05": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-BHAKARI", quantity: 2 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "TH-06": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-VADE", quantity: 5 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "TH-07": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-BHAKARI", quantity: 2 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "TH-08": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-BHAKARI", quantity: 2 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "TH-09": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-BHAKARI", quantity: 2 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "TH-10": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-BHAKARI", quantity: 2 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "TH-11": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-BHAKARI", quantity: 2 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "TH-12": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-BHAKARI", quantity: 2 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "BD-01": [{ ingredientId: "ING-PCS-BHAKARI", quantity: 1 }],
  "BD-02": [{ ingredientId: "ING-PCS-BHAKARI", quantity: 1 }],
  "BD-03": [{ ingredientId: "ING-PCS-CHAPATI", quantity: 1 }],
  "BD-04": [{ ingredientId: "ING-PCS-VADE", quantity: 5 }],
  "SN-01": [{ ingredientId: "ING-PCS-SABUVADA", quantity: 2 }],
  "SN-04": [{ ingredientId: "ING-PCS-KOTHIMBIR", quantity: 4 }],
  "BV-04": [{ ingredientId: "ING-PCS-PURANPOLI", quantity: 2 }],
  "BV-05": [{ ingredientId: "ING-PCS-MODAK", quantity: 2 }],
  "BV-07": [{ ingredientId: "ING-PCS-PAPAD", quantity: 1 }, { ingredientId: "ING-PCS-BHAKARI", quantity: 2 }, { ingredientId: "ING-PCS-THALIBOX", quantity: 1 }],
  "VM-01": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "VM-02": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "VM-03": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "VM-04": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "VM-05": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "VM-06": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "NV-01": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "NV-02": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "NV-03": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "NV-04": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "NV-05": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "NV-06": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "NV-07": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "BR-01": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "BR-02": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "BR-03": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "BR-04": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }],
  "BR-05": [{ ingredientId: "ING-PCS-CONTAINER", quantity: 1 }]
};

function autoBuildRecipeForDish(dish) {
  const nm = String(dish?.name || "").toLowerCase();
  const cat = String(dish?.category || "").toLowerCase();
  const qtyTxt = String(dish?.quantity || "").toLowerCase();
  const map = new Map();
  const add = (id, q) => map.set(id, (map.get(id) || 0) + q);

  const pcsMatch = (nm + " " + qtyTxt).match(/(\d+)\s*(?:pcs|pc|pieces|eggs|egg)\b/);
  const pcsCount = pcsMatch ? Math.max(1, Number(pcsMatch[1])) : null;

  if (String(dish?.id || "").startsWith("THA-") || cat === "thalis") {
    if (nm.includes("extra chicken sukha")) { add("ING-CHICKEN", 160); add("ING-PCS-CONTAINER", 1); }
    else if (nm.includes("extra chicken rassa")) { add("ING-CHICKEN", 60); add("ING-PCS-CONTAINER", 1); }
    else if (nm.includes("extra mutton sukha")) { add("ING-MUTTON", 160); add("ING-PCS-CONTAINER", 1); }
    else if (nm.includes("extra mutton rassa")) { add("ING-MUTTON", 60); add("ING-PCS-CONTAINER", 1); }
    else if (nm.includes("extra kombdi vade")) { add("ING-PCS-VADE", 5); add("ING-VADE-MIX", 150); }
    else {
      add("ING-PCS-THALIBOX", 1);
      add("ING-RICE", 150);
      if (nm.includes("pithale bhakari")) {
        add("ING-BESAN", 100); add("ING-PCS-BHAKARI", 2); add("ING-JAWAR", 160);
      } else if (nm.includes("puri bhaji")) {
        add("ING-PCS-PURI", 4); add("ING-WHEAT", 80); add("ING-VANGI-VEG", 140); add("ING-MATKI-DAL", 80); add("ING-PCS-PAPAD", 1);
      } else if (nm.includes("festive")) {
        add("ING-PCS-PURANPOLI", 2); add("ING-VANGI-VEG", 140); add("ING-MATKI-DAL", 100); add("ING-PCS-PAPAD", 1);
      } else if (nm.includes("aamras puri")) {
        add("ING-PCS-PURI", 4); add("ING-WHEAT", 80); add("ING-AAMRAS", 150); add("ING-VANGI-VEG", 140); add("ING-MATKI-DAL", 80); add("ING-PCS-PAPAD", 1);
      } else if (nm.includes("kombdi vade")) {
        add("ING-CHICKEN", 240); add("ING-PCS-VADE", 4); add("ING-VADE-MIX", 120); add("ING-KOKAM-MILK", 100);
      } else if (nm.includes("special chicken")) {
        add("ING-CHICKEN", 300); add("ING-EGGS", 1); add("ING-PCS-CHAPATI", 2); add("ING-PCS-BHAKARI", 1); add("ING-KOKAM-MILK", 100);
      } else if (nm.includes("chicken bhakri")) {
        add("ING-CHICKEN", 220); add("ING-PCS-BHAKARI", 2); add("ING-JAWAR", 160);
      } else if (nm.includes("chicken thali")) {
        add("ING-CHICKEN", 240); add("ING-PCS-CHAPATI", 2); add("ING-PCS-BHAKARI", 1); add("ING-KOKAM-MILK", 100);
      } else if (nm.includes("mutton bhakri")) {
        add("ING-MUTTON", 220); add("ING-PCS-BHAKARI", 2); add("ING-JAWAR", 160);
      } else if (nm.includes("special mutton") || nm.includes("gaavcurry's mutton")) {
        add("ING-MUTTON", 300); add("ING-EGGS", 1); add("ING-PCS-CHAPATI", 2); add("ING-PCS-BHAKARI", 1);
      } else if (nm.includes("mutton thali")) {
        add("ING-MUTTON", 240); add("ING-PCS-CHAPATI", 2); add("ING-PCS-BHAKARI", 1);
      } else if (nm.includes("special egg")) {
        add("ING-EGGS", 3); add("ING-PCS-CHAPATI", 2); add("ING-PCS-BHAKARI", 1);
      } else if (nm.includes("egg thali")) {
        add("ING-EGGS", 2); add("ING-PCS-CHAPATI", 2); add("ING-PCS-BHAKARI", 1);
      } else if (nm.includes("surmai")) {
        add("ING-SURMAI", 1); add("ING-SUKAT", 30); add("ING-KOKAM-MILK", 100); add("ING-PCS-CHAPATI", 2); add("ING-PCS-BHAKARI", 1);
      } else if (nm.includes("pomfret")) {
        add("ING-POMFRET", 1); add("ING-SUKAT", 30); add("ING-KOKAM-MILK", 100); add("ING-PCS-CHAPATI", 2); add("ING-PCS-BHAKARI", 1);
      } else if (nm.includes("bangda")) {
        add("ING-BANGDA", 1); add("ING-SUKAT", 30); add("ING-KOKAM-MILK", 100); add("ING-PCS-CHAPATI", 2); add("ING-PCS-BHAKARI", 1);
      } else if (nm.includes("bombil")) {
        add("ING-BOMBIL", 3); add("ING-SUKAT", 30); add("ING-KOKAM-MILK", 100); add("ING-PCS-CHAPATI", 2); add("ING-PCS-BHAKARI", 1);
      } else if (nm.includes("prawns")) {
        add("ING-PRAWNS", 160); add("ING-SUKAT", 30); add("ING-KOKAM-MILK", 100); add("ING-PCS-CHAPATI", 2); add("ING-PCS-BHAKARI", 1);
      } else if (nm.includes("jawla") || nm.includes("sukat")) {
        add("ING-SUKAT", 80); add("ING-KOKAM-MILK", 100); add("ING-PCS-BHAKARI", 1); add("ING-JAWAR", 80);
      } else {
        add("ING-VANGI-VEG", 150); add("ING-MATKI-DAL", 80); add("ING-PCS-CHAPATI", 2); add("ING-PCS-BHAKARI", 1); add("ING-PCS-PAPAD", 1); add("ING-CURD", 150);
      }
    }
    return [...map.entries()].map(([ingredientId, quantity]) => ({ ingredientId, quantity }));
  }

  if (nm.includes("bhakari")) { add("ING-PCS-BHAKARI", 1); add("ING-JAWAR", 80); }
  else if (nm.includes("chapati")) { add("ING-PCS-CHAPATI", 1); add("ING-WHEAT", 50); }
  else if (nm.includes("puri") && !nm.includes("bhaji") && !nm.includes("aamras")) { add("ING-PCS-PURI", pcsCount || 5); add("ING-WHEAT", 100); }
  else if (nm.includes("kombdi vade")) { add("ING-PCS-VADE", pcsCount || 5); add("ING-VADE-MIX", 150); }
  else if (nm.includes("paratha")) {
    add("ING-PCS-PARATHA", 1); add("ING-WHEAT", 90);
    if (nm.includes("paneer")) add("ING-PANEER", 80);
  }
  else if (nm.includes("papad")) { add("ING-PCS-PAPAD", 1); }
  else if (nm.includes("thecha")) { add("ING-VANGI-VEG", 40); }
  else if (nm.includes("sabudana vada")) { add("ING-PCS-SABUVADA", pcsCount || 2); add("ING-SABUDANA", 140); }
  else if (nm.includes("sabudana") || nm.includes("upvas")) { add("ING-SABUDANA", 160); add("ING-PCS-CONTAINER", 1); }
  else if (nm.includes("mineral water")) { add("ING-PCS-WATER", 1); }
  else if (nm.includes("cold drink")) { add("ING-PCS-COLDDRINK", 1); }
  else if (nm.includes("solkadhi") || nm.includes("kokam")) { add("ING-KOKAM-MILK", 200); }
  else if (nm.includes("buttermilk") || nm.includes("lassi")) { add("ING-CURD", 220); }
  else if (nm.includes("gulabjamun")) { add("ING-PCS-GULAB", pcsCount || 2); }
  else if (nm.includes("puranpoli")) { add("ING-PCS-PURANPOLI", pcsCount || 2); }
  else if (nm.includes("modak")) { add("ING-PCS-MODAK", pcsCount || 2); add("ING-RICE-FLOUR", 90); }
  else if (nm.includes("aamras")) { add("ING-AAMRAS", 180); }
  else if (nm.includes("shrikhand")) { add("ING-CURD", 150); }
  else if (nm.includes("kheer") || nm.includes("sheera")) { add("ING-WHEAT", 80); }
  else if (nm.includes("lime")) { add("ING-PCS-CONTAINER", 1); }
  else if (nm.includes("surmai")) { add("ING-SURMAI", pcsCount || 1); add("ING-PCS-CONTAINER", 1); }
  else if (nm.includes("pomfret")) { add("ING-POMFRET", pcsCount || 1); add("ING-PCS-CONTAINER", 1); }
  else if (nm.includes("bangda")) { add("ING-BANGDA", pcsCount || 1); add("ING-PCS-CONTAINER", 1); }
  else if (nm.includes("bombil")) { add("ING-BOMBIL", pcsCount || 2); add("ING-PCS-CONTAINER", 1); }
  else if (nm.includes("mandeli")) { add("ING-MANDELI", pcsCount || 10); add("ING-PCS-CONTAINER", 1); }
  else if (nm.includes("prawn")) {
    add("ING-PRAWNS", (pcsCount ? pcsCount * 24 : 180));
    if (nm.includes("rice") || nm.includes("biryani") || nm.includes("bhat")) add("ING-RICE", 200);
    if (nm.includes("noodle")) add("ING-NOODLES", 200);
    add("ING-PCS-CONTAINER", 1);
  }
  else if (/\begg\b|\bomlette\b|\bhalf fry\b/i.test(nm)) {
    const eggs = pcsCount || (nm.includes("single") ? 1 : nm.includes("ghotala") ? 3 : 2);
    add("ING-EGGS", eggs);
    if (nm.includes("rice") || nm.includes("biryani") || nm.includes("pulav")) add("ING-RICE", 200);
    if (nm.includes("noodle")) add("ING-NOODLES", 200);
    if (!nm.includes("boiled egg") && !nm.includes("half fry") && !nm.includes("omlette")) add("ING-PCS-CONTAINER", 1);
  }
  else if (nm.includes("mutton")) {
    const g = nm.includes("full") ? 420 : nm.includes("soup") ? 100 : (pcsCount ? pcsCount * 42 : 250);
    add("ING-MUTTON", g);
    if (nm.includes("biryani")) add("ING-RICE", 220);
    add("ING-PCS-CONTAINER", 1);
  }
  else if (nm.includes("chicken")) {
    const g = nm.includes("full") ? 420 : nm.includes("soup") ? 100 : nm.includes("crispy") ? 220 : (pcsCount ? pcsCount * 40 : 240);
    add("ING-CHICKEN", g);
    if (nm.includes("biryani") || nm.includes("fried rice")) add("ING-RICE", 220);
    if (nm.includes("noodle")) add("ING-NOODLES", 200);
    add("ING-PCS-CONTAINER", 1);
  }
  else {
    if (nm.includes("paneer")) add("ING-PANEER", 180);
    if (nm.includes("mushroom")) add("ING-MUSHROOM", 160);
    if (nm.includes("kaju")) add("ING-KAJU", 80);
    if (nm.includes("dal") || nm.includes("masoor") || nm.includes("matki") || nm.includes("usal") || nm.includes("khichdi")) add("ING-MATKI-DAL", 140);
    if (nm.includes("pithale") || nm.includes("besan") || nm.includes("patwadi")) add("ING-BESAN", 100);
    if (nm.includes("rice") || nm.includes("biryani") || nm.includes("pulav") || nm.includes("bhat") || nm.includes("khichdi")) add("ING-RICE", 200);
    if (nm.includes("noodle")) add("ING-NOODLES", 200);
    if (nm.includes("curd")) add("ING-CURD", 100);
    if (map.size === 0 || nm.includes("veg") || nm.includes("bhaji") || nm.includes("vangi") || nm.includes("bhendi") || nm.includes("gawar") || nm.includes("kobi") || nm.includes("flower") || nm.includes("batata") || nm.includes("alu") || nm.includes("peas") || nm.includes("tomato")) {
      add("ING-VANGI-VEG", 180);
    }
    add("ING-PCS-CONTAINER", 1);
  }

  return [...map.entries()].map(([ingredientId, quantity]) => ({ ingredientId, quantity }));
}

function ensureInventorySeeded() {
  const now = new Date().toISOString();
  const seededFlag = sql.prepare("SELECT value FROM kv_store WHERE key = 'inventory_seeded_v1'").get();
  if (!seededFlag) {
  const countRow = sql.prepare("SELECT COUNT(*) AS cnt FROM ingredients").get();
  if ((countRow?.cnt || 0) === 0) {
    runInTransaction(() => {
      const insIng = sql.prepare(
        `INSERT OR IGNORE INTO ingredients (id, name, category, unit, current_stock, low_stock_threshold, cost_per_unit, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const ing of DEFAULT_INGREDIENTS) {
        insIng.run(ing.id, ing.name, ing.category, ing.unit, ing.currentStock, ing.lowStockThreshold, ing.costPerUnit, now);
      }

      const insRec = sql.prepare(
        `INSERT OR IGNORE INTO dish_recipes (dish_id, ingredient_id, quantity) VALUES (?, ?, ?)`
      );
      for (const [dishId, items] of Object.entries(DEFAULT_RECIPES)) {
        for (const item of items) {
          insRec.run(dishId, item.ingredientId, item.quantity);
        }
      }
      for (const [dishId, items] of Object.entries(DEFAULT_PIECE_RECIPES)) {
        for (const item of items) {
          insRec.run(dishId, item.ingredientId, item.quantity);
        }
      }
      sql.prepare("INSERT OR REPLACE INTO kv_store (key, value, updated_at) VALUES ('inventory_seeded_v1', '1', ?)").run(now);
    });
  }

  // Ensure Items / Pieces category items exist on already-seeded DBs (one-time safe INSERT OR IGNORE)
  const hasPieces = sql.prepare("SELECT 1 FROM ingredients WHERE id = 'ING-PCS-THALIBOX' LIMIT 1").get();
  if (!hasPieces) {
    runInTransaction(() => {
      const insIng = sql.prepare(
        `INSERT OR IGNORE INTO ingredients (id, name, category, unit, current_stock, low_stock_threshold, cost_per_unit, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const ing of DEFAULT_INGREDIENTS) {
        if (ing.category === "Items / Pieces") {
          insIng.run(ing.id, ing.name, ing.category, ing.unit, ing.currentStock, ing.lowStockThreshold, ing.costPerUnit, now);
        }
      }
      const insRec = sql.prepare(
        `INSERT OR IGNORE INTO dish_recipes (dish_id, ingredient_id, quantity) VALUES (?, ?, ?)`
      );
      for (const [dishId, items] of Object.entries(DEFAULT_PIECE_RECIPES)) {
        for (const item of items) {
          insRec.run(dishId, item.ingredientId, item.quantity);
        }
      }
    });
  }
  sql.prepare("INSERT OR REPLACE INTO kv_store (key, value, updated_at) VALUES ('inventory_seeded_v1', '1', ?)").run(now);
  }

  const recCnt = sql.prepare("SELECT COUNT(*) AS cnt FROM dish_recipes").get()?.cnt || 0;
  const seededV2 = sql.prepare("SELECT value FROM kv_store WHERE key = 'inventory_seeded_v2_264'").get();
  if ((!seededV2 || recCnt === 0) && Array.isArray(db.menu) && db.menu.length > 0) {
    runInTransaction(() => {
      const insIng = sql.prepare(
        `INSERT OR IGNORE INTO ingredients (id, name, category, unit, current_stock, low_stock_threshold, cost_per_unit, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const ing of DEFAULT_INGREDIENTS) {
        insIng.run(ing.id, ing.name, ing.category, ing.unit, ing.currentStock, ing.lowStockThreshold, ing.costPerUnit, now);
      }
      const hasRecStmt = sql.prepare("SELECT 1 FROM dish_recipes WHERE dish_id = ? LIMIT 1");
      const insRec = sql.prepare(
        `INSERT OR IGNORE INTO dish_recipes (dish_id, ingredient_id, quantity) VALUES (?, ?, ?)`
      );
      for (const dish of db.menu || []) {
        if (!dish?.id) continue;
        if (hasRecStmt.get(dish.id)) continue;
        const autoRec = autoBuildRecipeForDish(dish);
        for (const r of autoRec) {
          insRec.run(dish.id, r.ingredientId, r.quantity);
        }
      }
      sql.prepare("INSERT OR REPLACE INTO kv_store (key, value, updated_at) VALUES ('inventory_seeded_v2_264', '1', ?)").run(now);
    });
  }
}

function getPeriodCutoffIso(period = "today") {
  const now = new Date();
  if (period === "all") return null;
  if (period === "7d") {
    return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  }
  if (period === "30d") {
    return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  }
  // Default: today in IST (+05:30)
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const istMidnightUtc = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - istOffsetMs;
  return new Date(istMidnightUtc).toISOString();
}

function resolveDishIdForOrderItem(item) {
  if (item?.id) return item.id;
  const targetName = String(item?.name || "").trim().toLowerCase();
  if (!targetName) return null;
  const found = (db.menu || []).find((m) => String(m.name || "").trim().toLowerCase() === targetName);
  return found ? found.id : null;
}

function deductInventoryForOrder(order) {
  if (!order || !order.orderId || !Array.isArray(order.items) || order.items.length === 0) {
    return { ok: false, reason: "NO_ITEMS" };
  }
  ensureInventorySeeded();

  const existing = sql
    .prepare("SELECT 1 FROM stock_movements WHERE order_id = ? AND movement_type = 'DEDUCT' LIMIT 1")
    .get(order.orderId);
  if (existing) {
    return { ok: true, skipped: true, reason: "ALREADY_DEDUCTED" };
  }

  const now = new Date().toISOString();
  const lowStockAlerts = [];
  const deductedSummary = [];

  runInTransaction(() => {
    const getRecipe = sql.prepare(
      `SELECT r.ingredient_id, r.quantity, i.name, i.unit, i.current_stock, i.low_stock_threshold
       FROM dish_recipes r
       JOIN ingredients i ON i.id = r.ingredient_id
       WHERE r.dish_id = ?`
    );
    const updStock = sql.prepare("UPDATE ingredients SET current_stock = ?, updated_at = ? WHERE id = ?");
    const insMov = sql.prepare(
      `INSERT INTO stock_movements (id, ingredient_id, ingredient_name, movement_type, quantity_delta, balance_after, order_id, dish_id, dish_name, dish_qty, note, created_at)
       VALUES (?, ?, ?, 'DEDUCT', ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const getLatestIng = sql.prepare("SELECT current_stock, low_stock_threshold, name, unit FROM ingredients WHERE id = ?");

    for (const item of order.items) {
      const dishQty = Math.max(1, Number(item.qty) || 1);
      const dishId = resolveDishIdForOrderItem(item);
      if (!dishId) continue;

      const isDineInOrder = order.orderType === "DINE_IN";
      const recipes = getRecipe.all(dishId);
      for (const rec of recipes) {
        if (isDineInOrder && (rec.ingredient_id === "ING-PCS-CONTAINER" || rec.ingredient_id === "ING-PCS-THALIBOX")) {
          continue;
        }
        const usedQty = Number(rec.quantity) * dishQty;
        if (usedQty <= 0) continue;

        const latest = getLatestIng.get(rec.ingredient_id);
        const prevStock = Number(latest?.current_stock ?? rec.current_stock ?? 0);
        const nextStock = Math.max(0, Number((prevStock - usedQty).toFixed(3)));

        updStock.run(nextStock, now, rec.ingredient_id);

        const movId = `MOV-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
        insMov.run(
          movId,
          rec.ingredient_id,
          rec.name,
          -usedQty,
          nextStock,
          order.orderId,
          dishId,
          item.name || dishId,
          dishQty,
          `Order #${order.orderId} (${dishQty}x ${item.name || dishId})`,
          now
        );

        deductedSummary.push({
          ingredientId: rec.ingredient_id,
          ingredientName: rec.name,
          dishName: item.name || dishId,
          usedQty,
          unit: rec.unit,
          balanceAfter: nextStock
        });

        const thresh = Number(latest?.low_stock_threshold ?? rec.low_stock_threshold ?? 0);
        if (prevStock > thresh && nextStock <= thresh) {
          lowStockAlerts.push({ name: rec.name, remaining: nextStock, unit: rec.unit, threshold: thresh });
        }
      }
    }
  });

  for (const al of lowStockAlerts) {
    addOwnerNotification({
      type: "LOW_KITCHEN_STOCK",
      title: `⚠️ Low Kitchen Stock: ${al.name}`,
      message: `${al.name} dropped to ${al.remaining} ${al.unit} (Threshold: ${al.threshold} ${al.unit}) after Order #${order.orderId}.`,
      orderId: order.orderId
    });
  }

  return { ok: true, deductedCount: deductedSummary.length, deductedSummary };
}

function restoreInventoryForOrder(order, reason = "Order Cancelled") {
  if (!order || !order.orderId) return { ok: false };
  ensureInventorySeeded();

  const alreadyRestored = sql
    .prepare("SELECT 1 FROM stock_movements WHERE order_id = ? AND movement_type = 'RESTORE' LIMIT 1")
    .get(order.orderId);
  if (alreadyRestored) return { ok: true, skipped: true };

  const deductedRows = sql
    .prepare("SELECT * FROM stock_movements WHERE order_id = ? AND movement_type = 'DEDUCT'")
    .all(order.orderId);
  if (!deductedRows || deductedRows.length === 0) {
    return { ok: true, restoredCount: 0 };
  }

  const now = new Date().toISOString();
  runInTransaction(() => {
    const getIng = sql.prepare("SELECT current_stock FROM ingredients WHERE id = ?");
    const updStock = sql.prepare("UPDATE ingredients SET current_stock = ?, updated_at = ? WHERE id = ?");
    const insMov = sql.prepare(
      `INSERT INTO stock_movements (id, ingredient_id, ingredient_name, movement_type, quantity_delta, balance_after, order_id, dish_id, dish_name, dish_qty, note, created_at)
       VALUES (?, ?, ?, 'RESTORE', ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const row of deductedRows) {
      const restoreAmt = Math.abs(Number(row.quantity_delta) || 0);
      if (restoreAmt <= 0) continue;
      const cur = getIng.get(row.ingredient_id);
      if (!cur) continue;
      const nextStock = Number((Number(cur.current_stock) + restoreAmt).toFixed(3));
      updStock.run(nextStock, now, row.ingredient_id);

      const movId = `MOV-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
      insMov.run(
        movId,
        row.ingredient_id,
        row.ingredient_name,
        restoreAmt,
        nextStock,
        order.orderId,
        row.dish_id,
        row.dish_name,
        row.dish_qty,
        `${reason} (#${order.orderId})`,
        now
      );
    }
  });

  return { ok: true, restoredCount: deductedRows.length };
}

function adjustIngredientStock({ id, delta, movementType = "RESTOCK", note = "" }) {
  ensureInventorySeeded();
  const ing = sql.prepare("SELECT * FROM ingredients WHERE id = ?").get(id);
  if (!ing) throw new Error("Ingredient not found");

  const numDelta = Number(delta);
  if (!Number.isFinite(numDelta) || numDelta === 0) {
    throw new Error("Adjustment quantity must be a non-zero number");
  }

  const now = new Date().toISOString();
  const nextStock = Math.max(0, Number((Number(ing.current_stock) + numDelta).toFixed(3)));
  const movId = `MOV-${Date.now()}-${Math.floor(Math.random() * 100000)}`;

  runInTransaction(() => {
    sql.prepare("UPDATE ingredients SET current_stock = ?, updated_at = ? WHERE id = ?").run(nextStock, now, id);
    sql.prepare(
      `INSERT INTO stock_movements (id, ingredient_id, ingredient_name, movement_type, quantity_delta, balance_after, order_id, dish_id, dish_name, dish_qty, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)`
    ).run(movId, id, ing.name, movementType, numDelta, nextStock, note || movementType, now);
  });

  if (nextStock <= Number(ing.low_stock_threshold || 0) && numDelta < 0) {
    addOwnerNotification({
      type: "LOW_KITCHEN_STOCK",
      title: `⚠️ Low Kitchen Stock: ${ing.name}`,
      message: `${ing.name} is at ${nextStock} ${ing.unit} (Threshold: ${ing.low_stock_threshold} ${ing.unit}).`
    });
  }

  return sql.prepare("SELECT * FROM ingredients WHERE id = ?").get(id);
}

function upsertIngredient(payload) {
  ensureInventorySeeded();
  const name = String(payload.name || "").trim();
  if (!name) throw new Error("Ingredient name is required");

  const now = new Date().toISOString();
  const id = payload.id ? String(payload.id).trim() : `ING-${name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20)}-${Date.now().toString().slice(-4)}`;
  const category = String(payload.category || "Others").trim();
  const unit = ["g", "ml", "pcs", "items"].includes(payload.unit) ? payload.unit : "g";
  const currentStock = Math.max(0, Number(payload.currentStock) || 0);
  const lowStockThreshold = Math.max(0, Number(payload.lowStockThreshold) || 0);
  const costPerUnit = Math.max(0, Number(payload.costPerUnit) || 0);

  const existing = sql.prepare("SELECT * FROM ingredients WHERE id = ?").get(id);
  if (existing) {
    sql.prepare(
      `UPDATE ingredients SET name = ?, category = ?, unit = ?, current_stock = ?, low_stock_threshold = ?, cost_per_unit = ?, updated_at = ? WHERE id = ?`
    ).run(name, category, unit, currentStock, lowStockThreshold, costPerUnit, now, id);
  } else {
    sql.prepare(
      `INSERT INTO ingredients (id, name, category, unit, current_stock, low_stock_threshold, cost_per_unit, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, name, category, unit, currentStock, lowStockThreshold, costPerUnit, now);
  }
  return sql.prepare("SELECT * FROM ingredients WHERE id = ?").get(id);
}

function deleteIngredient(id) {
  ensureInventorySeeded();
  runInTransaction(() => {
    sql.prepare("DELETE FROM dish_recipes WHERE ingredient_id = ?").run(id);
    sql.prepare("DELETE FROM ingredients WHERE id = ?").run(id);
  });
  return { ok: true };
}

function setDishRecipe(dishId, items = []) {
  ensureInventorySeeded();
  if (!dishId) throw new Error("Dish ID is required");

  runInTransaction(() => {
    sql.prepare("DELETE FROM dish_recipes WHERE dish_id = ?").run(dishId);
    const ins = sql.prepare("INSERT INTO dish_recipes (dish_id, ingredient_id, quantity) VALUES (?, ?, ?)");
    for (const item of items) {
      const qty = Number(item.quantity);
      if (item.ingredientId && Number.isFinite(qty) && qty > 0) {
        ins.run(dishId, String(item.ingredientId), qty);
      }
    }
  });
  return { ok: true };
}

function getInventoryOverview({ period = "today", ingredientId = "" } = {}) {
  ensureInventorySeeded();

  const todayIso = getPeriodCutoffIso("today");
  const periodIso = getPeriodCutoffIso(period);

  const rawIngredients = sql.prepare("SELECT * FROM ingredients ORDER BY category ASC, name ASC").all();
  const recipeRows = sql
    .prepare(
      `SELECT r.dish_id, r.ingredient_id, r.quantity, i.name AS ingredient_name, i.unit
       FROM dish_recipes r
       JOIN ingredients i ON i.id = r.ingredient_id`
    )
    .all();

  const dishCountMap = {};
  const recipesByDish = {};
  for (const r of recipeRows) {
    dishCountMap[r.ingredient_id] = (dishCountMap[r.ingredient_id] || 0) + 1;
    if (!recipesByDish[r.dish_id]) recipesByDish[r.dish_id] = [];
    recipesByDish[r.dish_id].push({
      ingredientId: r.ingredient_id,
      ingredientName: r.ingredient_name,
      quantity: r.quantity,
      unit: r.unit
    });
  }

  // Net consumed per ingredient today (DEDUCT minus RESTORE)
  const todayUsageRows = sql
    .prepare(
      `SELECT ingredient_id,
              SUM(CASE WHEN movement_type = 'DEDUCT' THEN ABS(quantity_delta) WHEN movement_type = 'RESTORE' THEN -ABS(quantity_delta) ELSE 0 END) AS net_used
       FROM stock_movements
       WHERE created_at >= ?
       GROUP BY ingredient_id`
    )
    .all(todayIso);
  const todayUsageMap = {};
  for (const r of todayUsageRows) todayUsageMap[r.ingredient_id] = Math.max(0, Number(r.net_used) || 0);

  // Net consumed in selected period
  const periodUsageSql = periodIso
    ? `SELECT ingredient_id,
              SUM(CASE WHEN movement_type = 'DEDUCT' THEN ABS(quantity_delta) WHEN movement_type = 'RESTORE' THEN -ABS(quantity_delta) ELSE 0 END) AS net_used
       FROM stock_movements
       WHERE created_at >= ?
       GROUP BY ingredient_id`
    : `SELECT ingredient_id,
              SUM(CASE WHEN movement_type = 'DEDUCT' THEN ABS(quantity_delta) WHEN movement_type = 'RESTORE' THEN -ABS(quantity_delta) ELSE 0 END) AS net_used
       FROM stock_movements
       GROUP BY ingredient_id`;
  const periodUsageRows = periodIso ? sql.prepare(periodUsageSql).all(periodIso) : sql.prepare(periodUsageSql).all();
  const periodUsageMap = {};
  for (const r of periodUsageRows) periodUsageMap[r.ingredient_id] = Math.max(0, Number(r.net_used) || 0);

  const ingredients = rawIngredients.map((ing) => {
    const cur = Number(ing.current_stock) || 0;
    const thresh = Number(ing.low_stock_threshold) || 0;
    return {
      id: ing.id,
      name: ing.name,
      category: ing.category,
      unit: ing.unit,
      currentStock: cur,
      lowStockThreshold: thresh,
      costPerUnit: Number(ing.cost_per_unit) || 0,
      usedToday: todayUsageMap[ing.id] || 0,
      usedPeriod: periodUsageMap[ing.id] || 0,
      dishCount: dishCountMap[ing.id] || 0,
      isOutOfStock: cur <= 0,
      isLowStock: cur > 0 && cur <= thresh,
      updatedAt: ing.updated_at
    };
  });

  // Dish-wise ingredient consumption breakdown
  const breakdownConditions = ["m.movement_type IN ('DEDUCT', 'RESTORE')", "m.dish_id IS NOT NULL"];
  const breakdownParams = [];
  if (periodIso) {
    breakdownConditions.push("m.created_at >= ?");
    breakdownParams.push(periodIso);
  }
  if (ingredientId) {
    breakdownConditions.push("m.ingredient_id = ?");
    breakdownParams.push(ingredientId);
  }

  const breakdownRows = sql
    .prepare(
      `SELECT m.dish_id,
              MAX(m.dish_name) AS dish_name,
              m.ingredient_id,
              MAX(m.ingredient_name) AS ingredient_name,
              MAX(i.unit) AS unit,
              SUM(CASE WHEN m.movement_type = 'DEDUCT' THEN COALESCE(m.dish_qty, 1) WHEN m.movement_type = 'RESTORE' THEN -COALESCE(m.dish_qty, 1) ELSE 0 END) AS net_plates,
              SUM(CASE WHEN m.movement_type = 'DEDUCT' THEN ABS(m.quantity_delta) WHEN m.movement_type = 'RESTORE' THEN -ABS(m.quantity_delta) ELSE 0 END) AS net_consumed
       FROM stock_movements m
       LEFT JOIN ingredients i ON i.id = m.ingredient_id
       WHERE ${breakdownConditions.join(" AND ")}
       GROUP BY m.dish_id, m.ingredient_id
       HAVING net_consumed > 0
       ORDER BY net_consumed DESC`
    )
    .all(...breakdownParams);

  const dishBreakdown = breakdownRows.map((r) => ({
    dishId: r.dish_id,
    dishName: r.dish_name,
    ingredientId: r.ingredient_id,
    ingredientName: r.ingredient_name,
    unit: r.unit || "g",
    platesSold: Math.max(0, Number(r.net_plates) || 0),
    totalConsumed: Math.max(0, Number(r.net_consumed) || 0)
  }));

  const recipes = (db.menu || []).map((dish) => ({
    dishId: dish.id,
    dishName: dish.name,
    category: dish.category,
    price: dish.price,
    ingredients: recipesByDish[dish.id] || []
  }));

  const movements = sql
    .prepare("SELECT * FROM stock_movements ORDER BY created_at DESC LIMIT 80")
    .all();

  const findIng = (id) => ingredients.find((i) => i.id === id);
  const chicken = findIng("ING-CHICKEN");
  const paneer = findIng("ING-PANEER");
  const mutton = findIng("ING-MUTTON");

  return {
    summary: {
      totalIngredients: ingredients.length,
      lowStockCount: ingredients.filter((i) => i.isLowStock).length,
      outOfStockCount: ingredients.filter((i) => i.isOutOfStock).length,
      chickenUsedToday: chicken?.usedToday || 0,
      chickenRemaining: chicken?.currentStock || 0,
      paneerUsedToday: paneer?.usedToday || 0,
      paneerRemaining: paneer?.currentStock || 0,
      muttonUsedToday: mutton?.usedToday || 0,
      muttonRemaining: mutton?.currentStock || 0
    },
    ingredients,
    dishBreakdown,
    recipes,
    movements
  };
}

module.exports = {
  ensureInventorySeeded,
  deductInventoryForOrder,
  restoreInventoryForOrder,
  adjustIngredientStock,
  upsertIngredient,
  deleteIngredient,
  setDishRecipe,
  getInventoryOverview
};
