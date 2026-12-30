/**
 * Mumbai Metropolitan Region (MMR) 10 km Delivery & Geocoding Service
 * For Gaav Curry (Chandivali Kitchen, Powai, Mumbai)
 * Covers: Local Mumbai Suburban & Powai/Chandivali zones (Up to 10 km)
 */

const KITCHEN_COORDS = {
  lat: 19.1149,
  lng: 72.8935,
  address: "Shop No 2, Chandivali Farm Rd, opp. Boomrang, Chandivali, Powai, Mumbai, Maharashtra 400072",
  landmark: "Near Nahar Medical Centre, Chandivali"
};

const MAX_DELIVERY_RADIUS_KM = 10.0;

// Comprehensive locality mapping across Mumbai MMR & surrounding regions with coordinates and road distance from Chandivali
const MUMBAI_LOCALITIES = [
  // 0 - 3 km (Immediate Local)
  { id: "chandivali", name: "Chandivali", lat: 19.1149, lng: 72.8935, distanceKm: 1.0, pincodes: ["400072"], keywords: ["chandivali", "nahar", "amrit shakti", "sangharsh nagar", "mhada chandivali"] },
  { id: "powai", name: "Powai", lat: 19.1176, lng: 72.9060, distanceKm: 2.5, pincodes: ["400076"], keywords: ["powai", "hiranandani", "iit bombay", "iit powai", "rambaug", "lake homes", "central avenue"] },

  // 3 - 6 km
  { id: "sakinaka", name: "Saki Naka", lat: 19.0968, lng: 72.8877, distanceKm: 3.5, pincodes: ["400072"], keywords: ["sakinaka", "saki naka", "asalpha", "khairani road", "90 feet road"] },
  { id: "marol", name: "Marol", lat: 19.1192, lng: 72.8827, distanceKm: 4.2, pincodes: ["400059"], keywords: ["marol", "marol maroshi", "marol pipeline", "jb nagar", "j.b. nagar", "marol naka"] },
  { id: "kanjurmarg", name: "Kanjurmarg", lat: 19.1295, lng: 72.9283, distanceKm: 5.0, pincodes: ["400078", "400042"], keywords: ["kanjurmarg", "kanjur", "kanjurmarg west", "kanjurmarg east", "dreams mall"] },
  { id: "vikhroli", name: "Vikhroli", lat: 19.1111, lng: 72.9278, distanceKm: 5.5, pincodes: ["400079", "400083"], keywords: ["vikhroli", "vikhroli west", "vikhroli east", "tagore nagar", "kannamwar nagar", "godrej"] },

  // 6 - 10 km
  { id: "andherieast", name: "Andheri East", lat: 19.1155, lng: 72.8617, distanceKm: 6.2, pincodes: ["400069", "400093", "400099"], keywords: ["andheri east", "andheri e", "chakala", "midc", "seepz", "solitaire corporate park"] },
  { id: "ghatkopar", name: "Ghatkopar", lat: 19.0860, lng: 72.9090, distanceKm: 6.8, pincodes: ["400077", "400086"], keywords: ["ghatkopar", "ghatkopar east", "ghatkopar west", "r city", "pant nagar", "garodia nagar"] },
  { id: "bhandup", name: "Bhandup", lat: 19.1511, lng: 72.9372, distanceKm: 7.5, pincodes: ["400078"], keywords: ["bhandup", "bhandup west", "bhandup east", "nahur", "ceat"] },
  { id: "vidyavihar", name: "Vidyavihar", lat: 19.0800, lng: 72.8990, distanceKm: 7.8, pincodes: ["400077", "400086"], keywords: ["vidyavihar", "somaiya", "vidyavihar west", "vidyavihar east"] },
  { id: "kurla", name: "Kurla", lat: 19.0726, lng: 72.8793, distanceKm: 8.5, pincodes: ["400070"], keywords: ["kurla", "kurla west", "kurla east", "phoenix marketcity", "kamani", "kohinoor city"] },
  { id: "bkc", name: "BKC (Bandra Kurla Complex)", lat: 19.0658, lng: 72.8671, distanceKm: 9.5, pincodes: ["400051"], keywords: ["bkc", "bandra kurla", "bandra kurla complex", "kalina bkc", "mca bkc", "jio world"] },

  // 10 - 15 km
  { id: "jogeshwari", name: "Jogeshwari", lat: 19.1363, lng: 72.8488, distanceKm: 9.8, pincodes: ["400060"], keywords: ["jogeshwari", "jogeshwari east", "jogeshwari west", "majestic", "sv road jogeshwari"] },
  { id: "andheriwest", name: "Andheri West", lat: 19.1364, lng: 72.8296, distanceKm: 10.5, pincodes: ["400053", "400058"], keywords: ["andheri west", "andheri w", "lokhandwala", "versova", "dn nagar", "veera desai", "four bungalows", "seven bungalows"] },
  { id: "goregaon", name: "Goregaon", lat: 19.1663, lng: 72.8526, distanceKm: 11.0, pincodes: ["400062", "400063"], keywords: ["goregaon", "goregaon east", "goregaon west", "dindoshi", "oberoi mall", "film city", "aarey", "inorbit goregaon"] },
  { id: "chembur", name: "Chembur", lat: 19.0522, lng: 72.9005, distanceKm: 11.5, pincodes: ["400071", "400089"], keywords: ["chembur", "tilak nagar", "diamond garden", "chembur east", "chembur west", "sindhi society"] },
  { id: "mulund", name: "Mulund", lat: 19.1726, lng: 72.9425, distanceKm: 12.0, pincodes: ["400080", "400081"], keywords: ["mulund", "mulund west", "mulund east", "sarvodaya nagar", "r mall mulund"] },
  { id: "santacruz", name: "Santacruz", lat: 19.0843, lng: 72.8360, distanceKm: 12.2, pincodes: ["400054", "400055"], keywords: ["santacruz", "santacruz west", "santacruz east", "kalina", "vakola"] },
  { id: "sion", name: "Sion", lat: 19.0390, lng: 72.8619, distanceKm: 12.8, pincodes: ["400022"], keywords: ["sion", "sion east", "sion west", "sion circle", "chunabhatti", "pratiksha nagar"] },
  { id: "khar", name: "Khar", lat: 19.0700, lng: 72.8338, distanceKm: 13.0, pincodes: ["400052"], keywords: ["khar", "khar west", "khar east", "linking road khar", "carter road"] },
  { id: "bandra", name: "Bandra", lat: 19.0596, lng: 72.8295, distanceKm: 14.0, pincodes: ["400050", "400051"], keywords: ["bandra", "bandra west", "bandra east", "hill road", "turner road", "pali hill", "bandstand"] },
  { id: "wadala", name: "Wadala", lat: 19.0176, lng: 72.8562, distanceKm: 14.2, pincodes: ["400031", "400037"], keywords: ["wadala", "wadala east", "wadala west", "antop hill", "bhakti park", "dosti acres"] },
  { id: "malad", name: "Malad", lat: 19.1874, lng: 72.8484, distanceKm: 14.5, pincodes: ["400064", "400097"], keywords: ["malad", "malad west", "malad east", "mindspace", "inorbit malad", "infinity mall malad", "chincholi bunder", "marve road"] },
  { id: "matunga", name: "Matunga", lat: 19.0269, lng: 72.8553, distanceKm: 14.5, pincodes: ["400019"], keywords: ["matunga", "matunga east", "matunga west", "ruia college", "five gardens", "king circle"] },
  { id: "mahim", name: "Mahim", lat: 19.0384, lng: 72.8408, distanceKm: 14.8, pincodes: ["400016"], keywords: ["mahim", "mahim west", "mahim east", "hinduja hospital", "cadell road"] },
  { id: "airoli", name: "Airoli (Navi Mumbai)", lat: 19.1590, lng: 72.9986, distanceKm: 14.8, pincodes: ["400708"], keywords: ["airoli", "mindspace airoli", "digha", "airoli station", "rabale"] },

  // 15 - 20 km
  { id: "dadar", name: "Dadar", lat: 19.0178, lng: 72.8478, distanceKm: 15.0, pincodes: ["400014", "400028"], keywords: ["dadar", "dadar west", "dadar east", "shivaji park", "dadar tt", "plaza dadar", "ranade road"] },
  { id: "prabhadevi", name: "Prabhadevi", lat: 19.0166, lng: 72.8314, distanceKm: 16.0, pincodes: ["400025"], keywords: ["prabhadevi", "siddhivinayak", "century bazaar", "appasaheb marathe"] },
  { id: "thane", name: "Thane", lat: 19.2183, lng: 72.9781, distanceKm: 16.5, pincodes: ["400601", "400602", "400604", "400606", "400607", "400615"], keywords: ["thane", "thane west", "thane east", "naupada", "majiwada", "ghodbunder", "ghodbunder road", "vartak nagar", "panchpakhadi", "viviana mall", "korum mall", "hiranandani meadows"] },
  { id: "kandivali", name: "Kandivali", lat: 19.2045, lng: 72.8376, distanceKm: 17.0, pincodes: ["400067", "400101"], keywords: ["kandivali", "kandivali west", "kandivali east", "lokhandwala kandivali", "mahavir nagar", "thakur village", "thakur complex"] },
  { id: "parel", name: "Parel / Lalbaug", lat: 18.9977, lng: 72.8376, distanceKm: 17.5, pincodes: ["400012"], keywords: ["parel", "lalbaug", "kem hospital", "tata hospital", "currey road", "chinchpokli"] },
  { id: "vashi", name: "Vashi (Navi Mumbai)", lat: 19.0771, lng: 72.9986, distanceKm: 18.0, pincodes: ["400703", "400705"], keywords: ["vashi", "vashi sector", "inorbit vashi", "vashi station", "kopar khairane", "sanpada", "turbhe"] },
  { id: "lowerparel", name: "Lower Parel / Worli", lat: 18.9986, lng: 72.8269, distanceKm: 18.5, pincodes: ["400013", "400018"], keywords: ["lower parel", "worli", "worli sea face", "phoenix palladium", "kamala mills", "mathuradas mill", "high street phoenix"] },

  // 20 - 30 km
  { id: "byculla", name: "Byculla / Mazgaon", lat: 18.9750, lng: 72.8328, distanceKm: 20.5, pincodes: ["400010", "400027"], keywords: ["byculla", "mazgaon", "dockyard road", "nagpada", "agripada"] },
  { id: "borivali", name: "Borivali", lat: 19.2307, lng: 72.8567, distanceKm: 21.0, pincodes: ["400066", "400092"], keywords: ["borivali", "borivali west", "borivali east", "ic colony", "shimpoli", "gorai", "national park borivali"] },
  { id: "mumbaicentral", name: "Mumbai Central / Tardeo", lat: 18.9690, lng: 72.8193, distanceKm: 21.5, pincodes: ["400008", "400034"], keywords: ["mumbai central", "tardeo", "haji ali", "mahalakshmi", "pedder road", "alta mount"] },
  { id: "nerul", name: "Nerul / Seawoods (Navi Mumbai)", lat: 19.0330, lng: 73.0197, distanceKm: 22.5, pincodes: ["400706"], keywords: ["nerul", "seawoods", "seawoods grand central", "juinagar", "nerul west", "nerul east"] },
  { id: "dahisar", name: "Dahisar", lat: 19.2575, lng: 72.8591, distanceKm: 24.0, pincodes: ["400068"], keywords: ["dahisar", "dahisar east", "dahisar west", "rawalpada"] },
  { id: "kalwa_mumbra", name: "Kalwa / Mumbra / Diva", lat: 19.1943, lng: 73.0258, distanceKm: 24.0, pincodes: ["400605", "400612"], keywords: ["kalwa", "mumbra", "diva"] },
  { id: "girgaon", name: "Girgaon / Marine Lines", lat: 18.9543, lng: 72.8178, distanceKm: 25.0, pincodes: ["400002", "400004"], keywords: ["girgaon", "charni road", "marine lines", "opera house", "chowpatty", "walkeshwar", "malabar hill"] },
  { id: "miraroad", name: "Mira Road", lat: 19.2813, lng: 72.8685, distanceKm: 26.0, pincodes: ["401107"], keywords: ["mira road", "mira bhayandar", "shanti nagar mira road", "kanakia mira road", "silver park"] },
  { id: "belapur", name: "CBD Belapur (Navi Mumbai)", lat: 19.0237, lng: 73.0404, distanceKm: 26.5, pincodes: ["400614"], keywords: ["belapur", "cbd belapur", "konkan bhavan"] },
  { id: "southmumbai", name: "South Mumbai / Fort / Colaba", lat: 18.9220, lng: 72.8347, distanceKm: 28.0, pincodes: ["400001", "400005"], keywords: ["fort", "colaba", "cst", "csmt", "nariman point", "cuffe parade", "churchgate", "ballard estate", "marine drive"] },
  { id: "kharghar", name: "Kharghar (Navi Mumbai)", lat: 19.0473, lng: 73.0699, distanceKm: 29.0, pincodes: ["410210"], keywords: ["kharghar", "kharghar sector", "utsav chowk", "central park kharghar"] },
  { id: "bhayandar", name: "Bhayandar", lat: 19.3012, lng: 72.8511, distanceKm: 29.5, pincodes: ["401101"], keywords: ["bhayandar", "bhayandar west", "bhayandar east", "maxus mall bhayandar"] },

  // 30 - 40 km (Outer MMR — Still Eligible <= 40 km)
  { id: "dombivli", name: "Dombivli", lat: 19.2184, lng: 73.0867, distanceKm: 33.0, pincodes: ["421201", "421202", "421204"], keywords: ["dombivli", "dombivli east", "dombivli west", "thakurli", "palava", "lodha palava"] },
  { id: "bhiwandi", name: "Bhiwandi", lat: 19.2813, lng: 73.0483, distanceKm: 34.5, pincodes: ["421302", "421308"], keywords: ["bhiwandi", "mankoli", "kalher", "kasheli"] },
  { id: "panvel", name: "Panvel / Kamothe", lat: 18.9894, lng: 73.1175, distanceKm: 35.0, pincodes: ["410206", "410209"], keywords: ["panvel", "new panvel", "old panvel", "kamothe", "khandeshwar", "kalamboli"] },
  { id: "kalyan", name: "Kalyan", lat: 19.2403, lng: 73.1305, distanceKm: 38.0, pincodes: ["421301", "421306"], keywords: ["kalyan", "kalyan west", "kalyan east", "khadakpada", "shahad"] },

  // > 40 km (Outside 40 km Delivery Radius — NOT ELIGIBLE)
  { id: "ulhasnagar", name: "Ulhasnagar", lat: 19.2215, lng: 73.1645, distanceKm: 42.5, pincodes: ["421001", "421002", "421003", "421004", "421005"], keywords: ["ulhasnagar", "vitthalwadi"] },
  { id: "vasai", name: "Vasai", lat: 19.3919, lng: 72.8397, distanceKm: 44.0, pincodes: ["401201", "401202", "401208"], keywords: ["vasai", "vasai west", "vasai east", "naigaon"] },
  { id: "ambernath", name: "Ambernath", lat: 19.1864, lng: 73.1919, distanceKm: 45.0, pincodes: ["421501", "421505"], keywords: ["ambernath", "ambernath east", "ambernath west"] },
  { id: "titwala", name: "Titwala", lat: 19.2971, lng: 73.2044, distanceKm: 46.5, pincodes: ["421605"], keywords: ["titwala", "ambivli"] },
  { id: "uran", name: "Uran", lat: 18.8779, lng: 72.9277, distanceKm: 47.0, pincodes: ["400702"], keywords: ["uran", "jnpt", "dronagiri"] },
  { id: "nalasopara", name: "Nalasopara", lat: 19.4184, lng: 72.8180, distanceKm: 48.0, pincodes: ["401203", "401209"], keywords: ["nalasopara", "nallasopara", "nalasopara east", "nalasopara west"] },
  { id: "badlapur", name: "Badlapur", lat: 19.1668, lng: 73.2359, distanceKm: 49.5, pincodes: ["421503"], keywords: ["badlapur", "badlapur east", "badlapur west"] },
  { id: "virar", name: "Virar", lat: 19.4564, lng: 72.8115, distanceKm: 53.0, pincodes: ["401303", "401305"], keywords: ["virar", "virar west", "virar east", "arnala"] },
  { id: "karjat", name: "Karjat", lat: 18.9102, lng: 73.3283, distanceKm: 68.0, pincodes: ["410201"], keywords: ["karjat", "neral", "matheran"] },
  { id: "khopoli", name: "Khopoli", lat: 18.7895, lng: 73.3458, distanceKm: 76.0, pincodes: ["410203"], keywords: ["khopoli", "imagica"] },
  { id: "palghar", name: "Palghar", lat: 19.6967, lng: 72.7699, distanceKm: 84.0, pincodes: ["401404"], keywords: ["palghar", "boisar", "dahanu"] },
  { id: "lonavala", name: "Lonavala", lat: 18.7546, lng: 73.4062, distanceKm: 88.0, pincodes: ["410401"], keywords: ["lonavala", "khandala"] },
  { id: "alibaug", name: "Alibaug", lat: 18.6414, lng: 72.8722, distanceKm: 92.0, pincodes: ["402201"], keywords: ["alibaug", "alibag", "mandwa", "murud"] },
  { id: "pune", name: "Pune", lat: 18.5204, lng: 73.8567, distanceKm: 148.0, pincodes: ["411001", "411014", "411038", "411057"], keywords: ["pune", "hinjewadi", "wakad", "kothrud", "viman nagar", "hadapsar", "pimpri", "chinchwad"] },
  { id: "nashik", name: "Nashik", lat: 19.9975, lng: 73.7898, distanceKm: 165.0, pincodes: ["422001", "422003"], keywords: ["nashik", "igatpuri"] }
];

function getDistanceSlabLabel(km) {
  if (km <= 3) return "0–3 km";
  if (km <= 6) return "3–6 km";
  if (km <= 10) return "6–10 km";
  return "Outside 10 km Limit";
}

/**
 * Calculates Borzo 2-Wheeler delivery charge based on km distance
 * Free delivery is configurable: toggleable ON/OFF, customizable threshold & radius
 */
function calculateDeliveryCharge(distanceKm, subtotal = 0, options = {}) {
  const km = Math.max(0.5, Number(distanceKm) || 1);
  let baseCharge = 35;

  if (km <= 3) {
    baseCharge = 35;
  } else if (km <= 6) {
    baseCharge = 50;
  } else if (km <= 10) {
    baseCharge = 75;
  } else if (km <= 15) {
    baseCharge = 120;
  } else if (km <= 20) {
    baseCharge = 150;
  } else if (km <= 25) {
    baseCharge = 185;
  } else if (km <= 30) {
    baseCharge = 220;
  } else if (km <= 40) {
    baseCharge = 260;
  } else {
    baseCharge = Math.round(260 + (km - 40) * 8);
  }

  // Free delivery policy checks
  const freeEnabled = options.freeDeliveryEnabled !== false;
  const threshold = typeof options.freeDeliveryThreshold === "number" ? options.freeDeliveryThreshold : (Number(options.freeDeliveryThreshold) || 499);
  const maxKm = typeof options.freeDeliveryMaxKm === "number" ? options.freeDeliveryMaxKm : (Number(options.freeDeliveryMaxKm) || 6);

  const isFree = freeEnabled && (km <= maxKm) && (subtotal >= threshold);

  return {
    charge: isFree ? 0 : baseCharge,
    standardCharge: baseCharge,
    isFree,
    distanceKm: Math.round(km * 10) / 10,
    slab: getDistanceSlabLabel(km)
  };
}

/**
 * Haversine formula to compute road distance between two coordinates in km
 */
function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371; // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const aerial = R * c;
  // Apply Mumbai road winding factor (1.32x aerial distance)
  return Math.round(aerial * 1.32 * 10) / 10;
}

/**
 * Finds the nearest known locality to a given lat/lng pair
 */
function findNearestLocality(lat, lng) {
  let best = null;
  let bestDist = Infinity;
  for (const loc of MUMBAI_LOCALITIES) {
    if (typeof loc.lat === "number" && typeof loc.lng === "number") {
      const d = haversineDistanceKm(lat, lng, loc.lat, loc.lng);
      if (d < bestDist) {
        bestDist = d;
        best = loc;
      }
    }
  }
  if (best && bestDist <= 6) {
    return best.name;
  }
  if (best && bestDist <= 15) {
    return `Near ${best.name}`;
  }
  return `Map Pin (${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)})`;
}

/**
 * Extracts latitude & longitude from a Google Maps URL or coordinate string
 * Supports:
 * - https://www.google.com/maps?q=19.1176,72.9060
 * - https://maps.google.com/?ll=19.1176,72.9060
 * - https://www.google.com/maps/place/.../@19.1176,72.9060,15z
 * - !3d19.1176!4d72.9060
 * - Raw "19.1176, 72.9060"
 */
function extractCoordsFromText(rawText) {
  if (!rawText || typeof rawText !== "string") return null;
  const str = rawText.trim();

  // 1. Google Maps !3d<lat>!4d<lng> pattern (exact pin in place URLs)
  const bangMatch = str.match(/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/i);
  if (bangMatch) {
    const lat = parseFloat(bangMatch[1]);
    const lng = parseFloat(bangMatch[2]);
    if (lat >= 6 && lat <= 37 && lng >= 68 && lng <= 98) return { lat, lng };
  }

  // 2. Google Maps /@<lat>,<lng> pattern
  const atMatch = str.match(/@(-?\d{1,2}\.\d{3,}),\s*(-?\d{1,3}\.\d{3,})/);
  if (atMatch) {
    const lat = parseFloat(atMatch[1]);
    const lng = parseFloat(atMatch[2]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { lat, lng };
  }

  // 3. Query parameter ?q=<lat>,<lng> or ll=<lat>,<lng> or query=<lat>,<lng> or destination=<lat>,<lng>
  const qMatch = str.match(/(?:q|ll|query|center|destination|saddr|daddr)=(-?\d{1,2}\.\d{3,})(?:%2C|,|\s)+(-?\d{1,3}\.\d{3,})/i);
  if (qMatch) {
    const lat = parseFloat(qMatch[1]);
    const lng = parseFloat(qMatch[2]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { lat, lng };
  }

  // 4. Raw coordinate pair in string, e.g., "19.1176, 72.9060"
  const rawCoordMatch = str.match(/(?:^|[\s(])([12]\d\.\d{3,})\s*,\s*([78]\d\.\d{3,})(?:$|[\s)])/);
  if (rawCoordMatch) {
    const lat = parseFloat(rawCoordMatch[1]);
    const lng = parseFloat(rawCoordMatch[2]);
    return { lat, lng };
  }

  return null;
}

/**
 * Resolves an address string, Google Maps URL, pin code, or GPS location across Mumbai MMR
 * Enforces strict <= 10 km delivery eligibility radius.
 */
function resolveMumbaiLocation(input, subtotal = 0, options = {}) {
  const maxRadiusKm = Number(options.maxDeliveryRadiusKm) || MAX_DELIVERY_RADIUS_KM;

  if (!input) {
    const local = MUMBAI_LOCALITIES[0];
    const del = calculateDeliveryCharge(local.distanceKm, subtotal, options);
    return {
      eligible: true,
      maxRadiusKm,
      locality: local.name,
      distanceKm: local.distanceKm,
      slab: del.slab,
      deliveryCharge: del.charge,
      isFreeDelivery: del.isFree,
      standardCharge: del.standardCharge,
      latitude: local.lat,
      longitude: local.lng,
      address: KITCHEN_COORDS.landmark,
      formattedSummary: `${local.name} (${local.distanceKm} km • Delivery ₹${del.charge})`
    };
  }

  // Case 1: GPS Coordinates object { latitude, longitude } or { lat, lng }
  const objLat = typeof input === "object" ? (input.latitude ?? input.lat) : null;
  const objLng = typeof input === "object" ? (input.longitude ?? input.lng) : null;
  if (objLat !== null && objLat !== undefined && objLng !== null && objLng !== undefined && !isNaN(Number(objLat)) && !isNaN(Number(objLng))) {
    const lat = Number(objLat);
    const lng = Number(objLng);
    const roadKm = haversineDistanceKm(KITCHEN_COORDS.lat, KITCHEN_COORDS.lng, lat, lng);
    const eligible = roadKm <= maxRadiusKm;
    const del = calculateDeliveryCharge(roadKm, subtotal, options);
    const nearestName = input.locality || input.name || findNearestLocality(lat, lng);
    return {
      eligible,
      maxRadiusKm,
      locality: nearestName,
      distanceKm: roadKm,
      slab: del.slab,
      deliveryCharge: eligible ? del.charge : 0,
      isFreeDelivery: eligible ? del.isFree : false,
      standardCharge: del.standardCharge,
      latitude: lat,
      longitude: lng,
      isMapPin: true,
      address: input.address || `${nearestName} (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      formattedSummary: eligible
        ? `✅ Eligible (${roadKm} km <= ${maxRadiusKm} km) • ${nearestName} • Delivery: ${del.isFree ? "FREE" : "₹" + del.charge}`
        : `❌ Not Eligible: ${roadKm} km from Chandivali Kitchen (Exceeds ${maxRadiusKm} km radius by ${(roadKm - maxRadiusKm).toFixed(1)} km)`
    };
  }

  const rawStr = String(input).trim();
  const text = rawStr.toLowerCase();

  // Case 1B: Check if input string is a Google Maps Link or contains lat,lng coordinates
  const extractedCoords = extractCoordsFromText(rawStr);
  if (extractedCoords) {
    const roadKm = haversineDistanceKm(KITCHEN_COORDS.lat, KITCHEN_COORDS.lng, extractedCoords.lat, extractedCoords.lng);
    const eligible = roadKm <= maxRadiusKm;
    const del = calculateDeliveryCharge(roadKm, subtotal, options);
    const nearestName = findNearestLocality(extractedCoords.lat, extractedCoords.lng);
    return {
      eligible,
      maxRadiusKm,
      locality: nearestName,
      distanceKm: roadKm,
      slab: del.slab,
      deliveryCharge: eligible ? del.charge : 0,
      isFreeDelivery: eligible ? del.isFree : false,
      standardCharge: del.standardCharge,
      latitude: extractedCoords.lat,
      longitude: extractedCoords.lng,
      address: rawStr,
      formattedSummary: eligible
        ? `✅ Eligible (${roadKm} km <= ${maxRadiusKm} km) • ${nearestName} • Delivery: ${del.isFree ? "FREE" : "₹" + del.charge}`
        : `❌ Not Eligible: ${roadKm} km from Chandivali Kitchen (Exceeds ${maxRadiusKm} km limit by ${(roadKm - maxRadiusKm).toFixed(1)} km)`
    };
  }

  // Case 2: Out-of-city rejection check
  const OUT_OF_MMR_CITIES = [
    "delhi", "bangalore", "bengaluru", "aurangabad",
    "nagpur", "surat", "ahmedabad", "satara",
    "kolhapur", "goa", "hyderabad", "chennai", "jaipur", "indore", "kolkata"
  ];
  for (const city of OUT_OF_MMR_CITIES) {
    if (text.includes(city)) {
      return {
        eligible: false,
        maxRadiusKm,
        locality: city.charAt(0).toUpperCase() + city.slice(1),
        distanceKm: 180,
        slab: "Outside 10 km Limit",
        deliveryCharge: 0,
        isFreeDelivery: false,
        standardCharge: 0,
        latitude: 18.5204,
        longitude: 73.8567,
        address: rawStr,
        formattedSummary: `❌ ${city.toUpperCase()} is outside our ${maxRadiusKm} km Mumbai delivery radius`
      };
    }
  }

  // Case 3: Extract 6-digit Indian PIN code (e.g. 400028, 400072, 400601, 401303, etc.)
  const pinMatch = text.match(/\b([1-9]\d{5})\b/);
  if (pinMatch) {
    const pin = pinMatch[1];
    const matchByPin = MUMBAI_LOCALITIES.find((l) => l.pincodes.includes(pin));
    if (matchByPin) {
      const eligible = matchByPin.distanceKm <= maxRadiusKm;
      const del = calculateDeliveryCharge(matchByPin.distanceKm, subtotal, options);
      return {
        eligible,
        maxRadiusKm,
        locality: matchByPin.name,
        pincode: pin,
        distanceKm: matchByPin.distanceKm,
        slab: del.slab,
        deliveryCharge: eligible ? del.charge : 0,
        isFreeDelivery: eligible ? del.isFree : false,
        standardCharge: del.standardCharge,
        latitude: matchByPin.lat,
        longitude: matchByPin.lng,
        address: rawStr,
        formattedSummary: eligible
          ? `${matchByPin.name} (Pin ${pin} • ${matchByPin.distanceKm} km • Delivery: ${del.isFree ? "FREE" : "₹" + del.charge})`
          : `❌ ${matchByPin.name} (Pin ${pin} • ${matchByPin.distanceKm} km) is outside our ${maxRadiusKm} km delivery radius`
      };
    }
    // Check if PIN prefix belongs outside 40 km Mumbai MMR
    // 400xxx = Mumbai/Navi Mumbai/Thane, 401101/401107 = Mira-Bhayandar (<=30km), 4012xx/4013xx/4014xx = Vasai-Virar-Palghar (>40km)
    if (pin.startsWith("4012") || pin.startsWith("4013") || pin.startsWith("4014") || pin.startsWith("4215") || pin.startsWith("4216")) {
      return {
        eligible: false,
        maxRadiusKm,
        locality: `Outer MMR (Pincode ${pin})`,
        pincode: pin,
        distanceKm: 48,
        slab: "Outside 10 km Limit",
        deliveryCharge: 0,
        isFreeDelivery: false,
        standardCharge: 0,
        latitude: 19.42,
        longitude: 72.82,
        address: rawStr,
        formattedSummary: `❌ Pincode ${pin} (~48 km) exceeds our ${maxRadiusKm} km delivery radius`
      };
    }
    if (!pin.startsWith("400") && !pin.startsWith("4011") && !pin.startsWith("410206") && !pin.startsWith("410209") && !pin.startsWith("410210") && !pin.startsWith("4212") && !pin.startsWith("4213")) {
      return {
        eligible: false,
        maxRadiusKm,
        locality: `Pincode ${pin}`,
        pincode: pin,
        distanceKm: 120,
        slab: "Outside 10 km Limit",
        deliveryCharge: 0,
        isFreeDelivery: false,
        standardCharge: 0,
        latitude: 18.75,
        longitude: 73.40,
        address: rawStr,
        formattedSummary: `❌ Pincode ${pin} is outside our ${maxRadiusKm} km Mumbai delivery radius`
      };
    }
  }

  // Case 4: Keyword search against Mumbai MMR & Outer localities (longest/most specific keyword wins)
  let bestLocMatch = null;
  let bestKwLen = 0;
  for (const loc of MUMBAI_LOCALITIES) {
    for (const kw of loc.keywords) {
      if (text.includes(kw) && kw.length > bestKwLen) {
        bestLocMatch = loc;
        bestKwLen = kw.length;
      }
    }
  }
  if (bestLocMatch) {
    const loc = bestLocMatch;
    const eligible = loc.distanceKm <= maxRadiusKm;
    const del = calculateDeliveryCharge(loc.distanceKm, subtotal, options);
    return {
      eligible,
      maxRadiusKm,
      locality: loc.name,
      distanceKm: loc.distanceKm,
      slab: del.slab,
      deliveryCharge: eligible ? del.charge : 0,
      isFreeDelivery: eligible ? del.isFree : false,
      standardCharge: del.standardCharge,
      latitude: loc.lat,
      longitude: loc.lng,
      address: rawStr,
      formattedSummary: eligible
        ? `${loc.name} (${loc.distanceKm} km from Chandivali • Delivery: ${del.isFree ? "FREE" : "₹" + del.charge})`
        : `❌ ${loc.name} (${loc.distanceKm} km from Chandivali) is outside our ${maxRadiusKm} km delivery radius`
    };
  }

  // Case 5: Known general keywords (exceeds 10 km radius -> require specific area/pin)
  if (text.includes("mumbai") || text.includes("thane") || text.includes("navi mumbai")) {
    const estKm = 15.0;
    const eligible = estKm <= maxRadiusKm;
    const del = calculateDeliveryCharge(estKm, subtotal, options);
    return {
      eligible,
      maxRadiusKm,
      locality: "Mumbai Region",
      distanceKm: estKm,
      slab: del.slab,
      deliveryCharge: del.charge,
      isFreeDelivery: del.isFree,
      standardCharge: del.standardCharge,
      latitude: 19.0760,
      longitude: 72.8777,
      address: rawStr,
      formattedSummary: `Mumbai Region (~${estKm} km from Chandivali • Delivery ₹${del.charge})`
    };
  }

  // Fallback
  const fallbackKm = 5.0;
  const del = calculateDeliveryCharge(fallbackKm, subtotal, options);
  return {
    eligible: true,
    unrecognized: true,
    maxRadiusKm,
    locality: "Mumbai / Chandivali Region",
    distanceKm: fallbackKm,
    slab: del.slab,
    deliveryCharge: del.charge,
    isFreeDelivery: del.isFree,
    standardCharge: del.standardCharge,
    latitude: 19.1150,
    longitude: 72.9000,
    address: rawStr,
    formattedSummary: `Delivery Address (~${fallbackKm} km • Delivery: ${del.isFree ? "FREE" : "₹" + del.charge})`
  };
}

/**
 * Resolves shortened Google Maps share links (e.g. https://maps.app.goo.gl/... or https://goo.gl/maps/...)
 */
async function resolveShortGoogleMapsUrl(rawText) {
  if (!rawText || typeof rawText !== "string") return null;
  const urlMatch = rawText.match(/https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.com|www\.google\.com\/maps)\/[^\s]+/i);
  if (!urlMatch) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(urlMatch[0], {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; GaavCurryBot/1.0)" }
    });
    clearTimeout(timer);
    const finalUrl = res.url || "";
    const coords = extractCoordsFromText(finalUrl);
    if (coords) return coords;
    const html = await res.text();
    return extractCoordsFromText(html);
  } catch (_) {
    return null;
  }
}

/**
 * Live geocodes an arbitrary address/place using OpenStreetMap Nominatim to get exact lat/lng
 */
async function geocodeAddressNominatim(rawText) {
  if (!rawText || typeof rawText !== "string" || rawText.trim().length < 3) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const q = encodeURIComponent(rawText.trim());
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&q=${q}`, {
      signal: controller.signal,
      headers: { "User-Agent": "GaavCurryRestaurantBot/1.0 (https://gaavcurry.aurafam.in)" }
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const arr = await res.json();
    if (Array.isArray(arr) && arr.length > 0 && arr[0].lat && arr[0].lon) {
      const displayParts = String(arr[0].display_name || "").split(",");
      const shortName = displayParts.slice(0, 2).join(",").trim() || rawText.trim();
      return {
        lat: parseFloat(arr[0].lat),
        lng: parseFloat(arr[0].lon),
        name: shortName
      };
    }
    return null;
  } catch (_) {
    return null;
  }
}

/**
 * Async version of resolveMumbaiLocation that also resolves shortened Google Maps links
 * and live-geocodes unrecognized addresses so 40 km eligibility is always accurate.
 */
async function resolveMumbaiLocationAsync(input, subtotal = 0, options = {}) {
  // 1. Check if input is a shortened Google Maps link
  if (typeof input === "string" && /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(input)) {
    const coords = await resolveShortGoogleMapsUrl(input);
    if (coords) {
      return resolveMumbaiLocation({ latitude: coords.lat, longitude: coords.lng, address: input }, subtotal, options);
    }
  }

  // 2. Run fast synchronous resolution
  const syncResult = resolveMumbaiLocation(input, subtotal, options);
  if (!syncResult.unrecognized) {
    return syncResult;
  }

  // 3. Unrecognized text address: try live Nominatim geocoding to get real coordinates & 40 km check
  if (typeof input === "string") {
    const geocoded = await geocodeAddressNominatim(input);
    if (geocoded) {
      return resolveMumbaiLocation(
        { latitude: geocoded.lat, longitude: geocoded.lng, name: geocoded.name, address: input },
        subtotal,
        options
      );
    }
  }

  // 4. If strictly requiring a verified map location or recognized Mumbai address
  if (options.requireVerifiedLocation) {
    const maxRadiusKm = Number(options.maxDeliveryRadiusKm) || MAX_DELIVERY_RADIUS_KM;
    return {
      eligible: false,
      requiresMapPin: true,
      maxRadiusKm,
      locality: "Unverified Map Location",
      distanceKm: 0,
      slab: "Pin Required",
      deliveryCharge: 0,
      isFreeDelivery: false,
      standardCharge: 0,
      latitude: KITCHEN_COORDS.lat,
      longitude: KITCHEN_COORDS.lng,
      address: String(input || ""),
      formattedSummary: "📍 Please share your Map Location Pin or select your location on the 10 km Map to verify eligibility."
    };
  }

  return syncResult;
}

module.exports = {
  KITCHEN_COORDS,
  MAX_DELIVERY_RADIUS_KM,
  MUMBAI_LOCALITIES,
  calculateDeliveryCharge,
  haversineDistanceKm,
  extractCoordsFromText,
  findNearestLocality,
  resolveMumbaiLocation,
  resolveMumbaiLocationAsync
};
