# Gaav Curry — 100,000+ Test Cases Audit Report
**Generated:** 24/12/2026, 1:15:07 pm IST
**Test Environment:** Isolated Local Server (`PORT=3999`, cloned SQLite DB, mocked WhatsApp/Borzo/Cashfree) + 200 Read-Only Live Checks

## 1. Executive Scorecard
| Metric | Value |
|---|---|
| **Total Test Cases Executed** | **1,14,400** |
| **Passed** | **1,14,400** (100.00%) |
| **Failed / Anomalies** | **0** (0.00%) |
| **Unique Issue Patterns Found** | **0** |
| **Latency p50 / p95 / p99** | **46.9 ms** / **174.8 ms** / **216.2 ms** |

## 2. Category Breakdown
| Category | Cases | Passed | Failed | p50 | p95 |
|---|---:|---:|---:|---:|---:|
| 1. Menu & Pricing (1,500) | 15000 | 15000 | 0 | 27.2 ms | 46.3 ms |
| 2. Location & 10km (1,200) | 12000 | 12000 | 0 | 23.7 ms | 55.0 ms |
| 3. Order Creation (2,000) | 36200 | 36200 | 0 | 110.6 ms | 188.6 ms |
| 4. Payment Flow (1,000) | 10000 | 10000 | 0 | 123.9 ms | 223.7 ms |
| 5. Order Lifecycle (1,000) | 10000 | 10000 | 0 | 113.5 ms | 131.2 ms |
| 6. WhatsApp Bot (1,200) | 12000 | 12000 | 0 | 25.6 ms | 51.3 ms |
| 7. Admin Auth & CRUD (800) | 8000 | 8000 | 0 | 16.9 ms | 37.6 ms |
| 8. Security & Fuzzing (600) | 6000 | 6000 | 0 | 25.4 ms | 56.7 ms |
| 9. Real-Time & Load (500) | 5000 | 5000 | 0 | 24.5 ms | 38.2 ms |
| 10. Live Smoke (200) | 200 | 200 | 0 | 28.7 ms | 69.9 ms |

## 3. Observed Issues & Behaviors ("Yeh Karne Pe Aisa Ho Rha Hai")
No failures recorded across 114400 test cases.