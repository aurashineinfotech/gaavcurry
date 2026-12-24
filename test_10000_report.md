# Gaav Curry — 10,000+ Test Cases Audit Report
**Generated:** 24/12/2026, 12:37:09 pm IST
**Test Environment:** Isolated Local Server (`PORT=3999`, cloned SQLite DB, mocked WhatsApp/Borzo/Cashfree) + 200 Read-Only Live Checks

## 1. Executive Scorecard
| Metric | Value |
|---|---|
| **Total Test Cases Executed** | **10,000** |
| **Passed** | **9,799** (97.99%) |
| **Failed / Anomalies** | **201** (2.01%) |
| **Unique Issue Patterns Found** | **2** |
| **Latency p50 / p95 / p99** | **17.3 ms** / **87.0 ms** / **108.2 ms** |

## 2. Category Breakdown
| Category | Cases | Passed | Failed | p50 | p95 |
|---|---:|---:|---:|---:|---:|
| 1. Menu & Pricing (1,500) | 1500 | 1500 | 0 | 13.5 ms | 18.9 ms |
| 2. Location & 10km (1,200) | 1200 | 1200 | 0 | 12.1 ms | 14.9 ms |
| 3. Order Creation (2,000) | 2000 | 1799 | 201 | 19.3 ms | 26.2 ms |
| 4. Payment Flow (1,000) | 1000 | 1000 | 0 | 67.7 ms | 110.0 ms |
| 5. Order Lifecycle (1,000) | 1000 | 1000 | 0 | 18.1 ms | 26.3 ms |
| 6. WhatsApp Bot (1,200) | 1200 | 1200 | 0 | 12.3 ms | 17.5 ms |
| 7. Admin Auth & CRUD (800) | 800 | 800 | 0 | 82.0 ms | 106.6 ms |
| 8. Security & Fuzzing (600) | 600 | 600 | 0 | 12.3 ms | 21.1 ms |
| 9. Real-Time & Load (500) | 500 | 500 | 0 | 20.2 ms | 32.4 ms |
| 10. Live Smoke (200) | 200 | 200 | 0 | 30.4 ms | 69.7 ms |

## 3. Observed Issues & Behaviors ("Yeh Karne Pe Aisa Ho Rha Hai")
### 1. [Critical] Invalid order was ACCEPTED (negative qty) *(Occurred 134× in 3. Order Creation)*
- **Kya kiya (Input):** `mode=DINE_IN, phone=9810000017, qty=-3, addr=DINE_IN`
- **Kya hona chahiye (Expected):** HTTP 400 rejection
- **Kya ho raha hai (Actual):** `HTTP 200 orderId=GC-1062, total=220`

### 2. [High] Invalid order was ACCEPTED (bad phone) *(Occurred 67× in 3. Order Creation)*
- **Kya kiya (Input):** `mode=TAKEAWAY, phone=808726726299, qty=1, addr=TAKEAWAY`
- **Kya hona chahiye (Expected):** HTTP 400 rejection
- **Kya ho raha hai (Actual):** `HTTP 200 orderId=GC-1065, total=195`
