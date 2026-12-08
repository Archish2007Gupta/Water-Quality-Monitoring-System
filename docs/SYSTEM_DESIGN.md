# HydroSense Platform System Design and Architectural Blueprint

Document Path: `hydrosense-platform/docs/SYSTEM_DESIGN.md`
System Version: `1.0.0`
Status: Verified Production Baseline

---

## 1. System Overview and Design Goals

### 1.1 Purpose and Operational Scope

The HydroSense Platform is a distributed, wireless drinking water quality monitoring system built to eliminate manual point-in-time water sampling and long analog sensor cabling across separated distribution stages. Three ESP8266 microcontrollers form a two-tier sensing and aggregation topology:

| Node Identifier | Role | Deployment Location | Primary Responsibility |
| --- | --- | --- | --- |
| `NODE_1` | `SENSOR_NODE` | Intake and Treatment Stage | Samples upstream baseline TDS (`ppm`), Turbidity (`NTU`), and Water Temperature (`C`); transmits packed telemetry frames |
| `NODE_2` | `SENSOR_NODE` | Distribution Storage Tank | Samples downstream storage TDS (`ppm`), Turbidity (`NTU`), and Water Temperature (`C`) to detect sediment buildup or solids drift |
| `NODE_3` | `GATEWAY_NODE` | Central Control Hub | Receives wireless ESP-NOW frames from `NODE_1` and `NODE_2`, captures Wi-Fi RSSI, buffers bursts in a 20-slot ring buffer, and forwards JSON packets over HTTP to the Node.js backend |

The backend persists telemetry in an embedded SQLite database, evaluates every measurement against configurable drinking-water thresholds, records and broadcasts threshold violations and node connectivity transitions over WebSockets, and hosts the six-page HydroSense Lab analytical web interface directly on the same origin (`http://localhost:5000`).

### 1.2 Core Architectural Invariants

1. **Brownout-Safe Sequential Sensor Power Gating:** On `NODE_1` and `NODE_2`, the TDS probe (`D5`), optical turbidity probe (`D6`), and 2.4 GHz radio are strictly mutually exclusive. Both `D5` and `D6` are forced `LOW` before waking the ESP8266 radio for ESP-NOW or Wi-Fi transmission so peak current draw never triggers a 3.3 V regulator brownout.
2. **Deterministic Packet Deduplication and Loss Accounting:** Every sensor reading carries a monotonically incrementing `uint32_t sequence_id` starting at `1` on boot. The backend enforces uniqueness on `(node_id, sequence_id, is_simulated)`, returns HTTP `200` with `status: "duplicate_ignored"` on retransmissions so hardware stops retrying, increments `duplicate_packets`, and detects skipped sequences (`sequence_id > last_sequence_id + 1`) to increment `packets_dropped`.
3. **Zero-Daemon Local Persistence:** All relational state persists in a single SQLite file (`server/data/hydrosense.db`) with `WAL` journaling, `PRAGMA foreign_keys = ON`, `PRAGMA synchronous = NORMAL`, and `PRAGMA busy_timeout = 5000`, requiring zero external database servers or cloud accounts.
4. **Real-Time Event-Driven Streaming:** Every telemetry ingestion, node heartbeat transition (`ONLINE -> DEGRADED -> OFFLINE`), alert creation, alert acknowledgement, and threshold update broadcasts a typed JSON frame over `/ws`, keeping all open dashboard pages synchronized without polling overhead.
5. **Strict Hardware-to-Simulator Isolation:** The bench simulator tags every synthetic packet with `is_simulated = 1`, maintains an independent sequence space via `UNIQUE(node_id, sequence_id, is_simulated)`, and never mutates real hardware `packets_received`, `packets_dropped`, `duplicate_packets`, or `last_sequence_id` counters on `nodes`.

---

## 2. Complete Technology Stack and Rationale

| Layer | Technology and Version | Exact Codebase Reference | Role | Engineering Rationale |
| --- | --- | --- | --- | --- |
| Embedded Firmware | ESP8266 Arduino Core (`ESP8266WiFi.h`, `ESP8266WebServer.h`, `ESP8266HTTPClient.h`, `WiFiClient.h`, `espnow.h`, `user_interface.h`), `OneWire.h`, `DallasTemperature.h` | `firmware/node_1/node_1.ino`, `firmware/node_2/node_2.ino`, `firmware/gateway_node_3/gateway_node_3.ino` | Edge ADC sampling, 1-Wire thermometry, power gating, local `/data` HTTP API, HTTP/ESP-NOW TX, gateway RX | Built-in `ESP8266WebServer`, `ESP8266HTTPClient`, and `snprintf` JSON formatting avoid third-party memory-fragmenting JSON libraries on constrained 80 KB RAM ESP8266 MCUs |
| Wireless Transport | Wi-Fi STA HTTP + local `/data` endpoint (default, `USE_ESPNOW_GATEWAY false`) with ESP-NOW Gateway mode (`true`) | `firmware/node_1/node_1.ino`, `firmware/node_2/node_2.ino`, `firmware/gateway_node_3/gateway_node_3.ino` | Direct HTTP push to `/api/v1/telemetry` plus local port-80 JSON inspection, or connectionless ESP-NOW forwarding via `NODE_3` | Supports immediate direct-Wi-Fi bench testing alongside full 3-node ESP-NOW gateway aggregation via one compile-time switch |
| Backend Runtime | Node.js `v22.x` (ES Modules, `"type": "module"`) | `server/package.json`, `server/src/index.js` | Asynchronous HTTP server, WebSocket broker, background heartbeat timer, static host | Native ES Modules across both `server/src/` and `client/js/` unify language and module semantics with low memory overhead |
| HTTP & Middleware | `express` `^4.21.2`, `cors` `^2.8.5`, `dotenv` `^16.4.7` | `server/src/app.js`, `server/src/config/env.js`, `server/src/middleware/errorHandler.js` | REST routing, static frontend hosting, environment loading, centralized error boundary | Battle-tested middleware pipeline with explicit route modularity and zero build-step complexity |
| Schema Validation | `zod` `^3.24.2` | `server/src/middleware/validate.js` | Runtime validation of single/batch telemetry payloads, query parameters, thresholds, and simulator spikes | Declarative type coercion and custom refinements (such as `min_normal < max_normal < max_warning`) reject malformed hardware or client payloads before touching SQLite |
| Database Engine | SQLite 3 via `sqlite3` `^5.1.7` and `sqlite` `^5.1.1` | `server/src/db/connection.js`, `server/src/db/schema.sql`, `server/src/db/seed.js` | Embedded ACID relational store with WAL concurrency and Promise-based async queries | Zero-configuration deployment on any laptop or edge gateway with full SQL relational constraints, indexes, and single-file portability |
| Real-Time Messaging | `ws` `^8.18.0` | `server/src/ws/socketServer.js`, `client/js/realtime.js` | Full-duplex WebSocket server sharing the Express HTTP port on `/ws` | Lightweight RFC 6455 implementation without Socket.IO protocol bloat; integrates directly with native browser `WebSocket` |
| Frontend UI | Vanilla HTML5 + Native ES Modules (`type="module"`) + Inline Scalable Vector Graphics (`<svg>`) | `client/*.html`, `client/js/**/*.js` | Six multi-page analytical views, live SVG trend plots, live SVG topology map, interactive threshold editor | Zero frontend build pipeline or bundler drift; instant static delivery from Express with native `CustomEvent` reactivity |
| Design System | HydroSense Lab (Stitch Design System) via Tailwind CSS CDN (`forms`, `container-queries`) + Google Fonts (`Mona Sans`, `Commissioner`, `Red Hat Mono`, `Material Symbols Outlined`) | `docs/hydrosense_lab_design_system.md`, inline `tailwind-config` in `client/*.html`, `client/css/overrides.css` | Technical Minimalism + Swiss Editorial Grid tokens, Crisp White / Soft Grey themes, `tabular-nums` monospace readouts | Preserves exact laboratory instrument readability, 1 px hairline borders, and non-jittering numeric alignment verbatim from Stitch specifications |

---

## 3. Repository Structure and Placement Rationale

### 3.1 Complete Directory Tree

```text
hydrosense-platform/
├── README.md
├── .planning/
│   └── AUDIT_REPORT.md
├── client/
│   ├── index.html
│   ├── nodes.html
│   ├── analytics.html
│   ├── alerts.html
│   ├── architecture.html
│   ├── about.html
│   ├── css/
│   │   └── overrides.css
│   └── js/
│       ├── config.js
│       ├── api.js
│       ├── realtime.js
│       └── pages/
│           ├── overview.js
│           ├── nodes.js
│           ├── analytics.js
│           ├── alerts.js
│           └── architecture.js
├── server/
│   ├── package.json
│   ├── package-lock.json
│   ├── .env.example
│   ├── data/
│   │   └── hydrosense.db
│   └── src/
│       ├── index.js
│       ├── app.js
│       ├── config/
│       │   └── env.js
│       ├── db/
│       │   ├── connection.js
│       │   ├── schema.sql
│       │   └── seed.js
│       ├── middleware/
│       │   ├── errorHandler.js
│       │   └── validate.js
│       ├── services/
│       │   ├── telemetryService.js
│       │   ├── thresholdService.js
│       │   ├── alertService.js
│       │   ├── nodeMonitorService.js
│       │   ├── simulatorService.js
│       │   └── hardwarePollerService.js
│       ├── routes/
│       │   ├── telemetryRoutes.js
│       │   ├── overviewRoutes.js
│       │   ├── nodeRoutes.js
│       │   ├── analyticsRoutes.js
│       │   ├── alertRoutes.js
│       │   ├── architectureRoutes.js
│       │   ├── simulatorRoutes.js
│       │   └── pollerRoutes.js
│       └── ws/
│           └── socketServer.js
├── firmware/
│   ├── node_1/
│   │   └── node_1.ino
│   ├── node_2/
│   │   └── node_2.ino
│   └── gateway_node_3/
│       └── gateway_node_3.ino
└── docs/
    ├── hydrosense_lab_design_system.md
    ├── api_contract.md
    └── SYSTEM_DESIGN.md
```

### 3.2 Placement Rationale by Layer

1. **`client/` — Static Views, Shared Core Modules, and Page Controllers**
   - Six standalone HTML documents (`index.html`, `nodes.html`, `analytics.html`, `alerts.html`, `architecture.html`, `about.html`) live directly at `client/` root so Express serves them at clean root paths (`/`, `/nodes.html`, `/analytics.html`, `/alerts.html`, `/architecture.html`, `/about.html`).
   - Shared browser logic is isolated into three core ES modules under `client/js/`: `config.js` (dynamic `window.location`-derived `API_BASE_URL` and `WS_URL`), `api.js` (typed `fetch` wrappers for all `/api/v1/*` endpoints), and `realtime.js` (auto-reconnecting WebSocket client dispatching native DOM `CustomEvent`s, shared header live-stream badge, theme toggle persistence, and UTC/relative formatters).
   - Page-specific DOM hydration and SVG plotting live in `client/js/pages/*.js` so each HTML route loads only the controller it needs without global namespace collisions.
   - `client/css/overrides.css` is linked by all six pages as a clean extension point that keeps Stitch's inline Tailwind design tokens untouched.
   - Express serves `client/` directly via `express.static(env.clientDir)` in `server/src/app.js`, placing the HTML views, `/api/v1/*` REST API, and `/ws` WebSocket endpoint on one origin (`http://localhost:5000`). This eliminates cross-origin preflight latency, third-party dev-server port sprawl, and CORS drift between local and LAN deployments.

2. **`server/src/` — Strict Layered Backend Architecture**
   - `config/env.js`: Single configuration boundary loading `server/.env` via `dotenv`, resolving `DB_PATH` relative to `server/`, and guarding numeric settings (`PORT`, `NODE_OFFLINE_TIMEOUT_SEC`, `NODE_DEGRADED_TIMEOUT_SEC`) with `parsePositiveNumber()` so invalid values never produce `NaN`.
   - `db/`: Separates declarative DDL (`schema.sql`), SQLite lifecycle and WAL/busy_timeout/migration management (`connection.js`), and idempotent bootstrap data (`seed.js`).
   - `middleware/`: Enforces cross-cutting concerns (`validate.js` for `x-api-key` verification and Zod body/query parsing; `errorHandler.js` for `/api/*` 404 responses, malformed JSON handling, and centralized error serialization).
   - `services/`: Encapsulates domain rules independent of Express transport (`telemetryService.js` for deduplication, gap tracking, persistence, and broadcasts; `thresholdService.js` for bound evaluation and updates; `alertService.js` for alert creation, summaries, and single/bulk acknowledgement; `nodeMonitorService.js` for 5-second heartbeat state transitions; `simulatorService.js` for isolated 3-second synthetic traffic and spike injection).
   - `routes/`: Thin HTTP adapter modules mapping URL paths to middleware and services, including streamed CSV export in `analyticsRoutes.js` and threshold router export in `alertRoutes.js`.
   - `ws/socketServer.js`: Dedicated WebSocket hub owning the `WebSocketServer` lifecycle, typed event constants (`WS_EVENTS`), per-client send error isolation, and connection counting.
   - `app.js` and `index.js`: Separate Express app construction (testable in isolation without binding a port) from process bootstrap, database seeding, timer startup, and idempotent `SIGINT`/`SIGTERM` shutdown.

3. **`firmware/` — Isolated Per-Board Arduino Sketch Directories**
   - Arduino IDE requires each `.ino` sketch to reside inside a folder matching its filename (`node_1/node_1.ino`, `node_2/node_2.ino`, `gateway_node_3/gateway_node_3.ino`).
   - Splitting sensor nodes and the gateway into three self-contained sketches avoids conditional compilation accidents where `NODE_1` and `NODE_2` accidentally ship identical `NODE_ID` strings or pull gateway `WIFI_AP_STA` code onto battery/power-sensitive sensor boards.

4. **`docs/` and `.planning/` — Architecture, Contracts, and Audit Governance**
   - `docs/hydrosense_lab_design_system.md` preserves the authoritative Stitch visual specification.
   - `docs/api_contract.md` documents the wire-level ESP8266 pinout, flashing order, and HTTP/WebSocket payload schemas.
   - `docs/SYSTEM_DESIGN.md` serves as the unified architectural blueprint and system tracking register.
   - `.planning/AUDIT_REPORT.md` records the full-stack defect log and remediation verification evidence.

---

## 4. Hardware Architecture and Pin-Level Engineering

### 4.1 ESP8266 Sensor Node Pinout (`NODE_1` and `NODE_2`)

Both `firmware/node_1/node_1.ino` and `firmware/node_2/node_2.ino` implement the identical verified benchtop wiring:

| Hardware Signal | NodeMCU Label | ESP8266 GPIO | Pin Mode | Electrical and Functional Purpose |
| --- | --- | --- | --- | --- |
| DS18B20 1-Wire Data | `D4` | GPIO2 | `OneWire` Bus | Digital temperature probe (`C`) with external `4.7 kOhm` pull-up resistor to `3V3`; falls back to `25.0 C` if `DEVICE_DISCONNECTED_C` or `< -50.0` |
| TDS Module Power Gate | `D5` | GPIO14 | `OUTPUT` | Switches TDS analog board supply `HIGH` exclusively during the TDS measurement window |
| Turbidity Module Power Gate | `D6` | GPIO12 | `OUTPUT` | Switches optical turbidity IR LED/photodiode board `HIGH` exclusively during the turbidity window |
| Shared Analog Input | `A0` | ADC0 | Analog Input (`0-1023`) | Single 10-bit ADC channel time-shared between TDS and Turbidity probes with `1N4148` diode isolation (`DIODE_DROP = 0.55 V`) |

### 4.2 Time-Division Multiplexing and Brownout Prevention

Because the ESP8266 provides only one analog input (`A0`) and a constrained 3.3 V power rail, every `3000 ms` non-blocking cycle enforces strictly non-overlapping sensor power states and drives both `D5` and `D6` `LOW` prior to wireless transmission:

| Step | Timing Window | `D5` (TDS) | `D6` (Turbidity) | 2.4 GHz Radio | Activity |
| --- | --- | --- | --- | --- | --- |
| 1 | `t = 0 ms` | `LOW` | `LOW` | Idle / `WIFI_OFF` (ESP-NOW) | `ensureSensorsPoweredOff()`; request DS18B20 temperature on `D4` |
| 2 | `300 ms` settle + `150 ms` ADC | `HIGH` | `LOW` | Idle / `WIFI_OFF` | Power TDS probe via `D5`, wait `300 ms`, capture 10-sample average on `A0` (`15 ms` per sample), drive `D5 LOW` |
| 3 | `300 ms` settle + `150 ms` ADC | `LOW` | `HIGH` | Idle / `WIFI_OFF` | Power turbidity LED via `D6`, wait `300 ms` for IR LED stabilization, capture 10-sample average on `A0` (`15 ms` per sample), drive `D6 LOW` |
| 4 | Immediate | `LOW` | `LOW` | Idle | Execute `ensureSensorsPoweredOff()`, apply `DIODE_DROP = 0.55 V` compensation (when raw ADC > 5), compute calibrated values, update `/data` globals, pack `TelemetryPacket` |
| 5 | Variable TX window | `LOW` | `LOW` | `WIFI_STA` (HTTP or ESP-NOW) | In direct Wi-Fi mode (`USE_ESPNOW_GATEWAY false`), POST JSON to `/api/v1/telemetry` (1 retry); in ESP-NOW mode (`true`), wake radio, send packed struct (up to 3 retries), then sleep radio |
| 6 | Remainder of `3000 ms` | `LOW` | `LOW` | STA / `WIFI_OFF` | Continuously service `localServer.handleClient()` for `GET /data` requests in direct Wi-Fi mode |

In `setup()`, `WiFi.persistent(false)` is called prior to configuring Wi-Fi so flash wear is eliminated across resets.

### 4.3 Sensor Calibration Formulas

1. **ADC Averaging (`readAveragedADC()`):**
   Captures 10 consecutive `analogRead(A0)` readings spaced `15 ms` apart and returns the integer mean in `[0, 1023]`.
2. **Temperature-Compensated Cubic TDS Formula (`VREF = 3.3`, `DIODE_DROP = 0.55`):**
   - `tdsVoltage = (rawTDS / 1023.0) * 3.3`
   - `if (rawTDS > 5) tdsVoltage += 0.55` (compensates 1N4148 isolation diode drop; set `DIODE_DROP = 0.0` if diodes are absent)
   - `compensationCoeff = 1.0 + 0.02 * (temperatureC - 25.0)`
   - `compensatedVoltage = tdsVoltage / compensationCoeff`
   - `tdsValue = (133.42 * compensatedVoltage^3 - 255.86 * compensatedVoltage^2 + 857.39 * compensatedVoltage) * 0.5`
   - Clamped at minimum `0.0` (`if (tdsValue < 0.0) tdsValue = 0.0`).
3. **Inverted Linear Turbidity Mapping (`NTU`, `DIODE_DROP = 0.55`):**
   - `turbVoltage = (rawTurb / 1023.0) * 3.3`; `if (rawTurb > 5) turbVoltage += 0.55`
   - `turbidityNTU = map(constrain(rawTurb, 0, 1023), 0, 1023, 1000, 0) / 100.0`
   - Maps clear water (`1023` ADC, highest light transmission) to `0.00 NTU` and opaque water (`0` ADC) to `10.00 NTU`.

### 4.4 Binary ESP-NOW Struct Layout

Identical `__attribute__((packed))` 32-byte payload across `node_1.ino`, `node_2.ino`, and `gateway_node_3.ino`:

| Field | C Type | Size (Bytes) | Description |
| --- | --- | --- | --- |
| `node_id` | `char[12]` | 12 | Null-terminated ASCII node identifier (`"NODE_1"` or `"NODE_2"`) |
| `sequence_id` | `uint32_t` | 4 | Monotonic packet counter starting at `1` on boot |
| `tds_ppm` | `float` | 4 | Calibrated TDS reading in `ppm` |
| `turbidity_ntu` | `float` | 4 | Calibrated turbidity reading in `NTU` |
| `temperature_c` | `float` | 4 | DS18B20 temperature in `C` |
| `raw_tds_adc` | `uint16_t` | 2 | Averaged raw `A0` ADC count for TDS (`0-1023`) |
| `raw_turb_adc` | `uint16_t` | 2 | Averaged raw `A0` ADC count for turbidity (`0-1023`) |

---

## 5. End-to-End Runtime Workflow (Step-by-Step Data Lifecycle)

1. **Edge Acquisition (`firmware/node_1/node_1.ino` and `firmware/node_2/node_2.ino`):**
   Every `3000 ms`, the node reads DS18B20 temperature on `D4` (4.7 kOhm external pull-up), power-gates `D5` for `300 ms` to sample `raw_tds_adc`, power-gates `D6` for `300 ms` to sample `raw_turb_adc`, drives both `D5` and `D6` `LOW`, applies `DIODE_DROP = 0.55 V` when raw ADC > 5, computes calibrated `tds_ppm` and `turbidity_ntu`, updates local `/data` globals, increments `sequenceId`, and populates `TelemetryPacket`.
2. **Wireless Transmission:**
   - When `USE_ESPNOW_GATEWAY` is `true`, the node wakes Wi-Fi in `WIFI_STA`, tunes `wifi_set_channel(WIFI_CHANNEL)`, sends the packed 32-byte `TelemetryPacket` to `GATEWAY_MAC` with up to 3 automatic retries on delivery failure, and returns the radio to force sleep.
   - When `USE_ESPNOW_GATEWAY` is `false`, the node joins `WIFI_SSID`, sends JSON directly to `http://SERVER_IP:5000/api/v1/telemetry` with `x-api-key`, retries once on non-200/201 response, and powers the radio off.
3. **Gateway Reception and Queuing (`firmware/gateway_node_3/gateway_node_3.ino`):**
   `NODE_3` operates in `WIFI_AP_STA` mode locked to the router's Wi-Fi channel. Upon boot, it prints `STA_MAC`, `SOFTAP_MAC`, `WIFI_CHANNEL`, and `LOCAL_IP`. When `onEspNowRecv()` fires, it validates `len == sizeof(TelemetryPacket)`, copies the struct and `WiFi.RSSI()` into a 20-slot circular ring buffer (`ringBuffer[20]`) without performing blocking I/O in callback context.
4. **HTTP Ingestion and Validation (`server/src/routes/telemetryRoutes.js` and `server/src/middleware/validate.js`):**
   In `loop()`, `NODE_3` dequeues each slot under `noInterrupts()`/`interrupts()`, formats a JSON payload including `gateway_id: "NODE_3"`, `raw_tds_adc`, `raw_turb_adc`, and `rssi_dbm`, and sends `POST /api/v1/telemetry` with header `x-api-key: hydrosense-dev-key`. Express executes `validateApiKey` (`401` on mismatch) followed by `validateTelemetryPayload` using Zod (`400` on invalid types or unknown `node_id`), supporting both single objects and batch arrays.
5. **Deduplication, Gap Detection, and Threshold Evaluation (`server/src/services/telemetryService.js` and `server/src/services/thresholdService.js`):**
   - Checks `telemetry_readings` for existing `(node_id, sequence_id, is_simulated)`. If found, increments `nodes.duplicate_packets`, inserts a `DUPLICATE_PACKET` record in `system_events`, and returns HTTP `200` with `{ "status": "duplicate_ignored" }` so `NODE_3` stops retrying.
   - For real hardware (`is_simulated = 0`), compares `sequence_id` against `nodes.last_sequence_id`. If `sequence_id > last_sequence_id + 1`, computes `droppedDelta = sequence_id - last_sequence_id - 1`, increments `nodes.packets_dropped`, and logs `PACKET_GAP_DETECTED`.
   - Evaluates `tds_ppm`, `turbidity_ntu`, and `temperature_c` against the live `thresholds` table to compute `quality_status` (`NORMAL`, `WARNING`, or `CRITICAL`) and generate breach descriptors.
6. **SQLite Persistence and Alert Generation (`server/src/services/alertService.js`):**
   Inserts the reading into `telemetry_readings`, sets the sensor node's `status = 'ONLINE'`, `rssi_dbm`, `last_seen_at = now`, and (for real hardware) updates `packets_received`, `packets_dropped`, and `last_sequence_id`. If `gateway_id` is present (`NODE_3`), marks `NODE_3` `ONLINE` and updates its `last_seen_at` and forwarding count. Inserts any `WARNING`/`CRITICAL` breaches into `alerts` and logs status changes in `system_events`.
7. **Real-Time WebSocket Broadcast and Reactive UI Hydration (`server/src/ws/socketServer.js` and `client/js/`):**
   Broadcasts `NODE_STATUS_CHANGE` (on state transitions), `TELEMETRY_UPDATE`, and `ALERT_CREATED` over `/ws`. Each open client page receives the frame in `client/js/realtime.js`, dispatches a native `window` `CustomEvent`, and triggers debounced view updates across cards, tables, SVG charts, and topology links.
8. **Background Heartbeat Supervision (`server/src/services/nodeMonitorService.js`):**
   Every `5000 ms`, `checkNodeHeartbeats()` computes elapsed seconds since `last_seen_at` for `NODE_1`, `NODE_2`, and `NODE_3`. Nodes transition `ONLINE -> DEGRADED` after `NODE_DEGRADED_TIMEOUT_SEC` (`15 s`) and `DEGRADED -> OFFLINE` after `NODE_OFFLINE_TIMEOUT_SEC` (`30 s`), logging `NODE_STATUS_CHANGED` in `system_events` and broadcasting `NODE_STATUS_CHANGE` over `/ws`.

---

## 6. Database Architecture and Storage Specification

### 6.1 Embedded Relational Engine and Concurrency Tuning

HydroSense uses **SQLite 3** via `sqlite3` (`^5.1.7`) wrapped by `sqlite` (`^5.1.1`) for native async/await queries. For an edge-gateway telemetry platform receiving periodic 3-to-5 second packets from two sensor stations, an embedded relational engine eliminates database daemon administration, network round-trips, and credential sprawl while still enforcing strict `FOREIGN KEY`, `CHECK`, and `UNIQUE` integrity constraints.

On initialization (`server/src/db/connection.js`), four SQLite pragmas are enforced:
- `PRAGMA foreign_keys = ON;` — enforces referential integrity across `nodes`, `telemetry_readings`, and `alerts`.
- `PRAGMA journal_mode = WAL;` — enables concurrent dashboard reads alongside hardware ingestion writes.
- `PRAGMA synchronous = NORMAL;` — balances durability and write throughput under WAL mode.
- `PRAGMA busy_timeout = 5000;` — prevents transient `SQLITE_BUSY` errors during overlapping gateway bursts and heartbeat monitor writes.

### 6.2 Physical Storage Path and Auto-Provisioning

- **Default Disk Path:** `hydrosense-platform/server/data/hydrosense.db` (resolved from `DB_PATH=./data/hydrosense.db` in `server/.env` relative to `server/`).
- **Auxiliary WAL Files:** `hydrosense.db-wal` and `hydrosense.db-shm` are created automatically during active operation and checkpointed cleanly on shutdown.
- **Auto-Provisioning on Boot:** `initDatabase()` automatically creates the `server/data/` directory if absent, opens or creates `hydrosense.db`, applies `server/src/db/schema.sql` (`CREATE TABLE IF NOT EXISTS`), checks `PRAGMA table_info(telemetry_readings)` to auto-migrate `raw_tds_adc` and `raw_turb_adc` on legacy files, and invokes `seedDatabase()` (`INSERT OR IGNORE`) to guarantee `NODE_1`, `NODE_2`, `NODE_3`, and default thresholds exist. All persisted rows survive server restarts.

### 6.3 Relational Schema Reference

| Table | Column | Type & Constraints | Purpose |
| --- | --- | --- | --- |
| `nodes` | `id` | `TEXT PRIMARY KEY` | Canonical identifier (`NODE_1`, `NODE_2`, `NODE_3`) |
| `nodes` | `name` | `TEXT NOT NULL` | Human-readable station title |
| `nodes` | `role` | `TEXT NOT NULL CHECK(role IN ('SENSOR_NODE', 'GATEWAY_NODE'))` | Distinguishes sensing stations from the gateway |
| `nodes` | `location` | `TEXT NOT NULL` | Physical distribution stage description |
| `nodes` | `hardware_type` | `TEXT NOT NULL DEFAULT 'ESP8266'` | Microcontroller platform metadata |
| `nodes` | `sensors_attached` | `TEXT NOT NULL` | Comma-separated sensor inventory (`DS18B20, Turbidity, TDS` or `Wireless Aggregator`) |
| `nodes` | `status` | `TEXT NOT NULL DEFAULT 'OFFLINE' CHECK(status IN ('ONLINE', 'DEGRADED', 'OFFLINE'))` | Live heartbeat state |
| `nodes` | `rssi_dbm` | `INTEGER` | Most recent wireless signal strength in dBm |
| `nodes` | `packets_received` | `INTEGER NOT NULL DEFAULT 0` | Cumulative accepted real hardware packets |
| `nodes` | `packets_dropped` | `INTEGER NOT NULL DEFAULT 0` | Cumulative sequence gaps detected on real hardware |
| `nodes` | `duplicate_packets` | `INTEGER NOT NULL DEFAULT 0` | Cumulative duplicate `(node_id, sequence_id)` retries ignored |
| `nodes` | `last_sequence_id` | `INTEGER` | Highest real hardware `sequence_id` ingested |
| `nodes` | `last_seen_at` | `TEXT` | Server UTC ISO-8601 timestamp of latest received packet |
| `nodes` | `created_at` | `TEXT NOT NULL` | Record creation UTC timestamp |
| `telemetry_readings` | `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | Monotonic reading primary key |
| `telemetry_readings` | `node_id` | `TEXT NOT NULL` (`FK -> nodes.id`) | Originating sensor node (`NODE_1` or `NODE_2`) |
| `telemetry_readings` | `gateway_id` | `TEXT` | Forwarding gateway identifier (`NODE_3` or `NULL` in direct mode) |
| `telemetry_readings` | `sequence_id` | `INTEGER NOT NULL` | Node-generated packet counter |
| `telemetry_readings` | `tds_ppm` | `REAL NOT NULL` | Total Dissolved Solids in ppm |
| `telemetry_readings` | `turbidity_ntu` | `REAL NOT NULL` | Turbidity in NTU |
| `telemetry_readings` | `temperature_c` | `REAL NOT NULL` | Water temperature in degrees Celsius |
| `telemetry_readings` | `raw_tds_adc` | `INTEGER` | Raw averaged `A0` ADC reading for TDS (`0-1023`, nullable) |
| `telemetry_readings` | `raw_turb_adc` | `INTEGER` | Raw averaged `A0` ADC reading for turbidity (`0-1023`, nullable) |
| `telemetry_readings` | `rssi_dbm` | `INTEGER` | Captured RSSI at reception time |
| `telemetry_readings` | `quality_status` | `TEXT NOT NULL CHECK(quality_status IN ('NORMAL', 'WARNING', 'CRITICAL'))` | Overall reading evaluation |
| `telemetry_readings` | `is_simulated` | `INTEGER NOT NULL DEFAULT 0` | `0` for physical ESP8266 packets, `1` for simulator packets |
| `telemetry_readings` | `recorded_at` | `TEXT NOT NULL` | ISO-8601 UTC timestamp |
| `telemetry_readings` | Constraints & Indexes | `UNIQUE(node_id, sequence_id, is_simulated)`, `idx_telemetry_node_recorded (node_id, recorded_at DESC)` | Enforces strict per-source deduplication and fast time-range queries |
| `thresholds` | `parameter` | `TEXT PRIMARY KEY CHECK(parameter IN ('tds_ppm', 'turbidity_ntu', 'temperature_c'))` | Monitored parameter key |
| `thresholds` | `unit` | `TEXT NOT NULL` | Measurement unit (`ppm`, `NTU`, `C`) |
| `thresholds` | `min_normal` | `REAL NOT NULL` | Lower normal bound (`50`, `0`, `10`) |
| `thresholds` | `max_normal` | `REAL NOT NULL` | Upper normal bound / warning start (`300`, `1.0`, `25`) |
| `thresholds` | `max_warning` | `REAL NOT NULL` | Upper warning bound / critical above (`500`, `5.0`, `35.0`) |
| `thresholds` | `updated_at` | `TEXT NOT NULL` | Last update UTC timestamp |
| `alerts` | `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | Alert primary key |
| `alerts` | `node_id` | `TEXT NOT NULL` (`FK -> nodes.id`) | Affected sensor node |
| `alerts` | `parameter` | `TEXT NOT NULL` | Breached parameter key |
| `alerts` | `measured_value` | `REAL NOT NULL` | Recorded value that triggered the alert |
| `alerts` | `threshold_value` | `REAL NOT NULL` | Configured limit crossed |
| `alerts` | `severity` | `TEXT NOT NULL CHECK(severity IN ('WARNING', 'CRITICAL'))` | Alert severity tier |
| `alerts` | `message` | `TEXT NOT NULL` | Human-readable alert explanation |
| `alerts` | `acknowledged` | `INTEGER NOT NULL DEFAULT 0` | `0` active, `1` acknowledged |
| `alerts` | `acknowledged_at` | `TEXT` | UTC acknowledgement timestamp |
| `alerts` | `created_at` | `TEXT NOT NULL`, `idx_alerts_created_at (created_at DESC)` | Creation UTC timestamp |
| `system_events` | `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | Audit log primary key |
| `system_events` | `source_node_id` | `TEXT` | Associated node ID or `NULL` for global events |
| `system_events` | `event_type` | `TEXT NOT NULL` | Event code (`NODE_STATUS_CHANGED`, `DUPLICATE_PACKET`, `PACKET_GAP_DETECTED`, `ALERT_ACKNOWLEDGED`, `ALERT_ACKNOWLEDGED_ALL`, `THRESHOLDS_UPDATED`) |
| `system_events` | `details` | `TEXT NOT NULL` | Event summary text |
| `system_events` | `created_at` | `TEXT NOT NULL`, `idx_system_events_created_at (created_at DESC)` | Creation UTC timestamp |

### 6.4 Operational Database Maintenance Commands

Execute from `hydrosense-platform/server/` with the server stopped before modifying or copying files directly:

1. **Inspect Record Counts and Node Status:**
```bash
node -e "import('./src/db/connection.js').then(async ({ initDatabase, closeDatabase }) => { const db = await initDatabase(); console.log(await db.all('SELECT id, status, packets_received, packets_dropped, duplicate_packets, last_sequence_id FROM nodes')); console.log(await db.get('SELECT COUNT(*) AS readings FROM telemetry_readings')); await closeDatabase(); });"
```

2. **Purge Simulated Readings Only (Preserve Real Hardware Logs):**
```bash
node -e "import('./src/db/connection.js').then(async ({ initDatabase, closeDatabase }) => { const db = await initDatabase(); await db.run('DELETE FROM telemetry_readings WHERE is_simulated = 1'); await closeDatabase(); });"
```

3. **Full Clean Reset for Physical Hardware Commissioning (Purge Telemetry/Alerts/Events and Reset Node Counters):**
```bash
node -e "import('./src/db/connection.js').then(async ({ initDatabase, closeDatabase }) => { const db = await initDatabase(); await db.exec('DELETE FROM alerts; DELETE FROM telemetry_readings; DELETE FROM system_events; DELETE FROM thresholds; DELETE FROM nodes;'); await closeDatabase(); });"
npm run seed
```

4. **Point-in-Time Backup (PowerShell):**
```powershell
Copy-Item .\data\hydrosense.db ".\data\hydrosense-backup-$(Get-Date -Format 'yyyyMMdd-HHmmss').db"
```

---

## 7. API and Real-Time Event Reference

### 7.1 REST Endpoints (`/api/v1`)

| Method | Endpoint | Auth | Query / Body Parameters | Success Codes | Response Payload Summary |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/api/v1/health` | None | None | `200` | `status`, `uptime_sec`, `database.connected`, `websocket_clients`, `simulator`, `timestamp` |
| `POST` | `/api/v1/telemetry` | `x-api-key` (when `API_INGEST_KEY` set) | Single packet or non-empty batch array (`node_id`, `gateway_id?`, `sequence_id`, `tds_ppm`, `turbidity_ntu`, `temperature_c`, `raw_tds_adc?`, `raw_turb_adc?`, `rssi_dbm?`, `timestamp?`) | `201`, `200` (`duplicate_ignored`) | Ingested reading, `packets_dropped_delta`, generated `alerts`; or `duplicate_ignored` status |
| `GET` | `/api/v1/telemetry` | None | `node_id?`, `since?`, `limit?` | `200` | `count`, `readings[]` ordered newest first |
| `GET` | `/api/v1/overview` | None | None | `200` | `latest_readings.{NODE_1,NODE_2}`, `comparative_delta`, `overall_water_status`, `active_unacknowledged_alert_count`, `online_node_count`, `total_node_count`, `nodes[]`, `thresholds[]`, `recent_system_events[]` |
| `GET` | `/api/v1/nodes` | None | None | `200` | `count`, `nodes[]` with `sensors_list`, `packet_stats` (`received`, `dropped`, `duplicates`, `delivery_ratio_pct`), `rssi_dbm`, `last_seen_at`, `latest_reading` |
| `GET` | `/api/v1/nodes/:id` | None | Path `:id` (`NODE_1`, `NODE_2`, `NODE_3`) | `200`, `404` | Single enriched `node` and `latest_reading` |
| `GET` | `/api/v1/nodes/:id/history` | None | `limit` (`1..1000`, default `50`), `offset` (`>=0`), `range` (`1h\|6h\|24h\|7d`, default `24h`), `is_simulated` (`0\|1`) | `200`, `400`, `404` | `node_id`, `range`, `since`, `pagination` (`limit`, `offset`, `total`, `has_more`), `readings[]` |
| `GET` | `/api/v1/analytics` | None | `range` (`1h\|24h\|7d\|30d`, default `24h`), `is_simulated` (`0\|1`) | `200`, `400` | `range`, `since`, `bucket_interval_ms`, `thresholds[]`, `nodes.{NODE_1,NODE_2}` containing bucketed `series[]` and `summary.{tds_ppm,turbidity_ntu,temperature_c}` (`count`, `min`, `max`, `avg`, `std_dev`) |
| `GET` | `/api/v1/analytics/export` | None | `range?`, `node_id?`, `is_simulated?`, `limit?` | `200`, `400` | Streamed `text/csv` attachment (`hydrosense-telemetry-export.csv`) with columns `id,node_id,gateway_id,sequence_id,tds_ppm,turbidity_ntu,temperature_c,raw_tds_adc,raw_turb_adc,rssi_dbm,quality_status,is_simulated,recorded_at` |
| `GET` | `/api/v1/alerts` | None | `severity?` (`WARNING\|CRITICAL`), `node_id?`, `acknowledged?` (`true\|false\|0\|1`), `limit?`, `offset?` | `200`, `400` | `count`, `summary` (`total`, `unacknowledged`, `acknowledged`, `critical`, `warning`, `active_critical`, `active_warning`), `alerts[]` |
| `PATCH` | `/api/v1/alerts/:id/acknowledge` | None | Path `:id` (positive integer) | `200`, `400`, `404` | Updated `alert` with `acknowledged = 1` and `acknowledged_at` |
| `PATCH` | `/api/v1/alerts/acknowledge-all` | None | None | `200` | `all: true`, `acknowledged_count`, `alert_ids[]`, `acknowledged_at` |
| `GET` | `/api/v1/thresholds` | None | None | `200` | `count`, `thresholds[]` |
| `PUT` | `/api/v1/thresholds` | None | Single object, array, or `{ thresholds: [...] }`; validates `min_normal < max_normal < max_warning` | `200`, `400` | `status: "updated"`, `count`, updated `thresholds[]` |
| `GET` | `/api/v1/architecture` | None | None | `200` | `topology.{sensor_nodes,gateway_node,data_flow_links}`, `gateway_metrics`, `packet_reliability`, `websocket_clients`, `recent_system_events[]` |
| `GET` | `/api/v1/simulator/status` | None | None | `200` | `running`, `interval_ms`, `sequences`, `active_spikes` |
| `POST` | `/api/v1/simulator/start` | None | None | `200` | Starts 3-second isolated simulator loop (`is_simulated = 1`) |
| `POST` | `/api/v1/simulator/stop` | None | None | `200` | Stops simulator loop |
| `POST` | `/api/v1/simulator/spike` | None | `node_id` (`NODE_1\|NODE_2`), `parameter` (`turbidity_ntu\|tds_ppm\|both`), `severity` (`WARNING\|CRITICAL`), `duration_ticks` (`1..20`) | `201`, `400` | Immediately injects a simulated breach reading and returns `{ status: "spike_injected", spike, ingestion }` |
| `GET` | `/api/v1/poller/status` | None | None | `200` | Global poller `running`, `intervalMs`, `timeoutMs`, and per-node endpoint metrics (`NODE_1`, `NODE_2`) |
| `POST` | `/api/v1/poller/start` | None | None | `200` | Starts non-overlapping concurrent polling of `NODE_1` and `NODE_2` |
| `POST` | `/api/v1/poller/stop` | None | None | `200` | Stops hardware poller cleanly |
| `PUT` | `/api/v1/poller/config` | None | `node1Url?`, `node2Url?`, `intervalMs?` (`1000..60000`) | `200`, `400` | Updates target URLs or poll interval at runtime without restarting the server |

### 7.2 WebSocket Stream (`/ws`)

Every WebSocket frame uses the uniform envelope `{ "type": "<EVENT_TYPE>", "data": { ... }, "timestamp": "<ISO-8601>" }`:

| Event Type | Emitter | Payload Contents | Client Reaction |
| --- | --- | --- | --- |
| `CONNECTED` | `socketServer.js` | `connected_at`, supported `events[]` | Confirms socket handshake |
| `TELEMETRY_UPDATE` | `telemetryService.js` | `reading`, `quality_status`, `alerts[]` | Refreshes Overview cards/mini-chart, Nodes table/ADC, Analytics series, Architecture metrics |
| `NODE_STATUS_CHANGE` | `telemetryService.js`, `nodeMonitorService.js` | `node_id`, `previous_status`, `status`, `last_seen_at`, `elapsed_sec?` | Updates status badges across Overview, Nodes, and SVG link colors on Architecture |
| `ALERT_CREATED` | `telemetryService.js` | Full inserted `alerts` row | Updates active alert counters on Overview and prepends live rows on Alerts |
| `ALERT_ACKNOWLEDGED` | `alertService.js` | `{ all: false, alert }` or `{ all: true, acknowledged_count, alert_ids, acknowledged_at }` | Synchronizes alert badges and acknowledgement states across open tabs |
| `THRESHOLDS_UPDATED` | `thresholdService.js` | `thresholds[]`, `updated_parameters[]`, `updated_at` | Updates threshold reference lines on SVG charts and repopulates Alerts threshold inputs |

---

## 8. Frontend Architecture, Design System Invariants, and Page Bindings

### 8.1 Design System Preservation

All six HTML pages strictly preserve the HydroSense Lab Stitch design system defined in `docs/hydrosense_lab_design_system.md`:
- **Typography:** `Mona Sans` headlines, `Commissioner` body/labels, `Red Hat Mono` with `tabular-nums` for all live sensor values, timestamps, RSSI, and packet counters.
- **Themes:** Crisp White (`#FFFFFF` to `#E9ECF0`) and Soft Grey (`#F2F4F7` to `#D3D8E0`, toggled via `html.dark` and persisted in `localStorage` under `hydrosense-theme`).
- **Semantic Accents:** Success (`#274E3D`), Warning (`#8A5100`), Error (`#B02D2C`), always paired with text labels and status dots.
- **Empty-Database Resilience:** Every page renders deterministic zero-data states (`—`, `Waiting`, `No samples in window`, `No alerts recorded`) when `telemetry_readings` is empty, avoiding `NaN`, `undefined`, or collapsed SVG charts.

### 8.2 Page-to-Controller Binding Matrix

| Route | HTML File | Controller | Primary API Endpoints | Subscribed WS Events |
| --- | --- | --- | --- | --- |
| `/` | `client/index.html` | `client/js/pages/overview.js` | `GET /overview`, `GET /analytics?range=24h`, `GET /analytics/export` | All 5 typed events |
| `/nodes.html` | `client/nodes.html` | `client/js/pages/nodes.js` | `GET /nodes` | `TELEMETRY_UPDATE`, `NODE_STATUS_CHANGE` |
| `/analytics.html` | `client/analytics.html` | `client/js/pages/analytics.js` | `GET /analytics`, `GET /analytics/export` | `TELEMETRY_UPDATE`, `THRESHOLDS_UPDATED` |
| `/alerts.html` | `client/alerts.html` | `client/js/pages/alerts.js` | `GET /alerts`, `PATCH /alerts/:id/acknowledge`, `PATCH /alerts/acknowledge-all`, `GET/PUT /thresholds` | `ALERT_CREATED`, `ALERT_ACKNOWLEDGED`, `THRESHOLDS_UPDATED` |
| `/architecture.html` | `client/architecture.html` | `client/js/pages/architecture.js` | `GET /architecture` | All 5 typed events |
| `/about.html` | `client/about.html` | Inline module importing `client/js/realtime.js` | None (static documentation + live header badge) | `WS_STATE_CHANGE` |

---

## 9. Deployment, Hardware Commissioning, and Operations Runbook

### 9.1 Environment Variables (`server/.env.example`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `5000` | Express HTTP and WebSocket listening port |
| `DB_PATH` | `./data/hydrosense.db` | SQLite database file path relative to `server/` |
| `NODE_OFFLINE_TIMEOUT_SEC` | `30` | Elapsed seconds without packets before transitioning to `OFFLINE` |
| `NODE_DEGRADED_TIMEOUT_SEC` | `15` | Elapsed seconds without packets before transitioning to `DEGRADED` |
| `API_INGEST_KEY` | `hydrosense-dev-key` | Shared secret checked against `x-api-key` on `POST /api/v1/telemetry` (leave blank to disable key check) |
| `ENABLE_SIMULATOR` | `false` | Set `true` only for hardware-free bench demonstrations |
| `NODE_1_POLL_URL` | `http://10.99.13.132/data` | Local HTTP JSON endpoint polled for `NODE_1` |
| `NODE_2_POLL_URL` | `http://10.99.13.12/data` | Local HTTP JSON endpoint polled for `NODE_2` |
| `HARDWARE_POLL_INTERVAL_MS` | `3000` | Non-overlapping delay between concurrent poll cycles |
| `ENABLE_HARDWARE_POLLER` | `true` | Auto-starts `hardwarePollerService.js` on server boot |

### 9.2 Commissioning Sequence

1. **Install and Boot Backend:**
   ```bash
   cd hydrosense-platform/server
   cp .env.example .env
   npm install
   npm start
   ```
   Verify `GET http://localhost:5000/api/v1/health` returns `{ "status": "ok", "database": { "connected": true } }`.
2. **Flash Gateway `NODE_3` First:**
   Edit `WIFI_SSID`, `WIFI_PASSWORD`, `SERVER_IP` (host LAN IPv4), and `API_INGEST_KEY` in `firmware/gateway_node_3/gateway_node_3.ino`. Flash `NODE_3`, open Serial Monitor at `115200` baud, and record `STA_MAC` and `WIFI_CHANNEL`.
3. **Configure and Flash `NODE_1` and `NODE_2`:**
   Paste `NODE_3`'s `STA_MAC` bytes into `GATEWAY_MAC[6]` and set `WIFI_CHANNEL` in `firmware/node_1/node_1.ino` and `firmware/node_2/node_2.ino`. Flash both sensor boards.
4. **Verify Live Telemetry:**
   Open `http://localhost:5000/` and `http://localhost:5000/nodes.html`. Confirm `NODE_1`, `NODE_2`, and `NODE_3` transition from `OFFLINE` to `ONLINE`, live `raw_tds_adc` and `raw_turb_adc` counts populate, and WebSocket header badge shows `LIVE STREAM`.

### 9.3 Operational Troubleshooting Matrix

| Symptom | Likely Root Cause | Remediation |
| --- | --- | --- |
| `NODE_1` / `NODE_2` report `TX=FAIL` on Serial | `WIFI_CHANNEL` or `GATEWAY_MAC` mismatch against router-assigned channel on `NODE_3` | Check `WIFI_CHANNEL` and `STA_MAC` printed by `NODE_3` Serial Monitor and re-flash matching values into sensor nodes |
| `NODE_3` logs `HTTP=401` | `API_INGEST_KEY` mismatch between `gateway_node_3.ino` and `server/.env` | Align `API_INGEST_KEY` on both sides and restart server |
| `NODE_3` logs `HTTP=-1` | Host firewall blocking inbound TCP `5000` or incorrect `SERVER_IP` | Verify host IPv4 via `ipconfig` and allow inbound TCP port `5000` on private LAN |
| Temperature reads `25.0 C` constantly | DS18B20 disconnected or missing external `4.7 kOhm` pull-up resistor | Verify `D4` (GPIO2) probe wiring and `4.7 kOhm` pull-up resistor to `3V3` |
| ESP8266 resets during turbidity read | External power supply drop or probe short on `D6` | Confirm stable 5 V USB / regulated 3.3 V supply and verify `D5`/`D6` power-gating wiring |

---

## 10. System Tracking Register and Verification Ledger

### 10.1 Component Ownership and Readiness Matrix

| Subsystem | Source Files | Verification Status | Readiness Notes |
| --- | --- | --- | --- |
| Database & Seed | `server/src/db/{schema.sql,connection.js,seed.js}` | Verified PASS | WAL + `busy_timeout = 5000`; clean seeded baseline (`0` telemetry/alerts/events, `3` `OFFLINE` nodes, hardware-aligned thresholds) |
| Telemetry & Alert Pipeline | `server/src/services/{telemetryService,thresholdService,alertService,nodeMonitorService,simulatorService}.js` | Verified PASS | Deduplication (`200 duplicate_ignored`), gap counting, `WARNING`/`CRITICAL` alerts, heartbeat state machine, isolated simulator (`is_simulated = 1`) |
| REST API & WebSocket | `server/src/{app.js,index.js}`, `server/src/routes/*.js`, `server/src/middleware/*.js`, `server/src/ws/socketServer.js` | Verified PASS | All `/api/v1/*` endpoints, streamed CSV export, per-client WS broadcast isolation |
| Frontend Dashboard | `client/*.html`, `client/css/overrides.css`, `client/js/**/*.js` | Verified PASS | All 6 routes and 11 linked local assets return HTTP `200`; `0` missing DOM selectors; Stitch design system preserved verbatim |
| ESP8266 Firmware | `firmware/node_1/node_1.ino`, `firmware/node_2/node_2.ino`, `firmware/gateway_node_3/gateway_node_3.ino` | Verified PASS | Identical 32-byte packed struct, brownout-safe `D5`/`D6` gating, `WIFI_AP_STA` gateway with 20-slot ring buffer, direct HTTP compile switch |
| Documentation & Governance | `README.md`, `docs/api_contract.md`, `docs/hydrosense_lab_design_system.md`, `docs/SYSTEM_DESIGN.md`, `.planning/AUDIT_REPORT.md` | Verified PASS | Single source of truth synchronized with implementation |

### 10.2 Known Scope Boundaries and Roadmap

- **Potability Boundary:** Physical monitoring of TDS (`ppm`), turbidity (`NTU`), and water temperature (`C`) detects dissolved solids drift and particulate spikes but does not certify microbiological or chemical potability (which requires pH, free chlorine, heavy metal, and pathogen lab assays).
- **Planned Hardware Extensions:** Multi-point probe calibration storage per node, optional pH and dissolved oxygen analog/I2C channels, and deep-sleep battery power budgeting for remote solar-powered stations.
