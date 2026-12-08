# HydroSense Platform Full-Stack Audit Report

## Reconnaissance Scope
- `client/`: 6 HTML pages, 1 stylesheet (`overrides.css`), 8 ES module JS files
- `server/`: `package.json`, `.env.example`, 19 ES module JS files, `schema.sql`
- `firmware/`: `node_1/node_1.ino`, `node_2/node_2.ino`, `gateway_node_3/gateway_node_3.ino`
- `docs/`: `api_contract.md`, `hydrosense_lab_design_system.md`

## Root-Cause Defect Log and Remediation (Ordered by Dependency Layer)

### Layer 1: Database Schema, Seed Data, and Environment Configuration
- **L1-01 (SQLite Lock Contention Risk) — FIXED:** Added `PRAGMA busy_timeout = 5000;` and `PRAGMA synchronous = NORMAL;` alongside WAL mode and foreign keys in `server/src/db/connection.js`.
- **L1-02 (Unvalidated Numeric Env Parsing) — FIXED:** Added `parsePositiveNumber()` validation helper in `server/src/config/env.js` so malformed `.env` numbers never resolve to `NaN` or silently disable heartbeat timeouts.

### Layer 2: Backend Validation, Services, REST Routes, and WebSocket Server
- **L2-01 (WebSocket Broadcast Resilience & Socket Error Handling) — FIXED:** Added per-connection `socket.on('error', () => {})` and isolated per-client `try/catch` around `client.send()` in `server/src/ws/socketServer.js`.
- **L2-02 (Idempotent Alert Acknowledgement Broadcast Noise) — FIXED:** Scoped `WS_EVENTS.ALERT_ACKNOWLEDGED` broadcast in `server/src/services/alertService.js` to actual state transitions (`acknowledged: 0 -> 1`).
- **L2-03 (CSV Export Stream Error Boundary) — FIXED:** Attached `stream.on('error', next)` on the `Readable` stream in `server/src/routes/analyticsRoutes.js`.
- **L2-04 (Server Lifecycle & Background Interval Noise) — FIXED:** Added double-shutdown guard (`isShuttingDown`) in `server/src/index.js` and removed raw `console.error` noise from background intervals in `nodeMonitorService.js` and `simulatorService.js`.

### Layer 3: Frontend API Client, Realtime Listener, and Page DOM Bindings
- **L3-01 (Missing SVG Y-Axis ID in Analytics Page) — FIXED:** Added `#ntu-y-mid` inside the Turbidity SVG in `client/analytics.html` so `client/js/pages/analytics.js` binds all chart labels cleanly (`0` missing DOM IDs across all 5 dynamic pages).
- **L3-02 (Unlinked Stylesheet & Leftover Comment) — FIXED:** Cleared the comment from `client/css/overrides.css` and linked `/css/overrides.css` in all six HTML pages (`index.html`, `nodes.html`, `analytics.html`, `alerts.html`, `architecture.html`, `about.html`).
- **L3-03 (Initial Boot Placeholder Flash & Optional Chaining) — FIXED:** Replaced static sample numbers in `client/analytics.html` and `client/alerts.html` with clean zero-data initial states (`—`, `0 Alerts`) and added optional chaining on `n1.summary?.tds_ppm` / `n2.summary?.tds_ppm` in `client/js/pages/analytics.js`.
- **L3-04 (Client Console Noise & Offline Reconnect Hook) — FIXED:** Removed bare `console.error` calls across all 5 client page controllers and added a browser `online` listener in `client/js/realtime.js` for immediate WebSocket recovery.

### Layer 4: ESP8266 Sensor Node and Gateway Firmware + Docs
- **L4-01 (Gateway `WIFI_AP_STA` Mode Disabled by `softAPdisconnect(true)`) — FIXED:** Removed `WiFi.softAPdisconnect(true)` from `firmware/gateway_node_3/gateway_node_3.ino` so `NODE_3` genuinely remains in `WIFI_AP_STA` mode on the router's channel.
- **L4-02 (ESP8266 Boot Flash Wear Risk) — FIXED:** Added `WiFi.persistent(false)` in `setup()` prior to `powerOffRadio()` in `firmware/node_1/node_1.ino` and `firmware/node_2/node_2.ino`.
- **L4-03 (Struct & Contract Verification) — VERIFIED:** Confirmed identical 215-character `__attribute__((packed))` `TelemetryPacket` layout across `node_1.ino`, `node_2.ino`, and `gateway_node_3.ino`, exact pinout/calibration preservation, and strict JSON alignment with `docs/api_contract.md`.

## Stage 4 Verification Results
- **Static & Hygiene Audit:** `0` broken ES module imports, `0` missing DOM IDs across all 5 page controllers, `0` broken local asset links, `0` comments and `0` emojis across 33 code/config files.
- **Live Server & API Verification:**
  - `GET /api/v1/health`: HTTP `200`, `database.connected: true`, active WebSocket client tracked.
  - Static UI & Assets: All `6` HTML routes (`/`, `/nodes.html`, `/analytics.html`, `/alerts.html`, `/architecture.html`, `/about.html`) and all `11` linked local JS/CSS assets returned HTTP `200`.
  - `POST /api/v1/telemetry`: Verified `201` normal ingestion with `raw_tds_adc` & `raw_turb_adc`, `200 duplicate_ignored` on duplicate `sequence_id`, sequence-gap drop counting (`3` dropped), and `WARNING`/`CRITICAL` alert creation.
  - REST Endpoints: Verified `/api/v1/overview`, `/api/v1/nodes`, `/api/v1/nodes/NODE_1/history`, `/api/v1/analytics`, `/api/v1/analytics/export` (CSV including `raw_tds_adc,raw_turb_adc`), `/api/v1/alerts`, `/api/v1/alerts/:id/acknowledge`, `/api/v1/alerts/acknowledge-all`, and `/api/v1/architecture`.
  - WebSocket `/ws`: Verified live broadcasts for `CONNECTED`, `NODE_STATUS_CHANGE`, `TELEMETRY_UPDATE`, `ALERT_CREATED`, and `ALERT_ACKNOWLEDGED`.
- **Clean Hardware-Ready Database State:** Purged all synthetic test records and re-ran `npm run seed` -> `nodes: 3` (`OFFLINE`), `thresholds: 3` (`tds_ppm` 50/300/500, `turbidity_ntu` 0/1.0/5.0, `temperature_c` 10/25/35.0), `readings: 0`, `alerts: 0`, `events: 0`.
