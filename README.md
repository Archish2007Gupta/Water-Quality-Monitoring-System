# HydroSense Platform

Modular full-stack platform for the Wireless Drinking Water Quality Monitoring System tracking Total Dissolved Solids (`ppm`), Turbidity (`NTU`), and Water Temperature (`C`) across two ESP8266 sensor nodes (`NODE_1` and `NODE_2`), with automatic concurrent LAN HTTP polling (`http://10.99.13.132/data` and `http://10.99.13.12/data`), optional ESP-NOW gateway forwarding (`NODE_3`), SQLite persistence, real-time WebSocket streaming, and the HydroSense Lab web dashboard.

## System Capabilities

- **Dual-Node Live Hardware Poller:** Concurrently polls `NODE_1` (`http://10.99.13.132/data`) and `NODE_2` (`http://10.99.13.12/data`) every `3000 ms` with independent `2500 ms` timeouts, deterministic node-to-URL mapping, flexible key normalization, and SQLite-backed monotonic sequence counters.
- **Push Ingestion Support:** Accepts single or batch `POST /api/v1/telemetry` packets with `x-api-key` verification from direct Wi-Fi ESP8266 nodes or the `NODE_3` ESP-NOW gateway.
- **Threshold Evaluation & Alerting:** Evaluates incoming readings against configurable SQLite thresholds (`tds_ppm` 50-300/500, `turbidity_ntu` 0-1.0/5.0, `temperature_c` 10-25/35.0) and generates `WARNING`/`CRITICAL` alerts with single and bulk acknowledgement.
- **Real-Time WebSocket Dashboard:** Serves six HydroSense Lab pages directly from Express on port `5000` and streams live updates over `/ws` (`TELEMETRY_UPDATE`, `NODE_STATUS_CHANGE`, `ALERT_CREATED`, `ALERT_ACKNOWLEDGED`, `THRESHOLDS_UPDATED`).
- **Isolated Bench Simulator:** Generates `is_simulated = 1` telemetry and spike injections without polluting physical hardware packet counters or `is_simulated = 0` analytics.

## Directory Structure

```text
hydrosense-platform/
├── README.md
├── client/
│   ├── index.html
│   ├── nodes.html
│   ├── analytics.html
│   ├── alerts.html
│   ├── architecture.html
│   ├── about.html
│   ├── css/overrides.css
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
│   ├── .env.example
│   ├── data/hydrosense.db
│   └── src/
│       ├── index.js
│       ├── app.js
│       ├── config/env.js
│       ├── db/{connection.js,schema.sql,seed.js}
│       ├── middleware/{errorHandler.js,validate.js}
│       ├── services/{telemetryService.js,thresholdService.js,alertService.js,nodeMonitorService.js,simulatorService.js,hardwarePollerService.js}
│       ├── routes/{telemetryRoutes.js,overviewRoutes.js,nodeRoutes.js,analyticsRoutes.js,alertRoutes.js,architectureRoutes.js,simulatorRoutes.js,pollerRoutes.js}
│       └── ws/socketServer.js
├── firmware/
│   ├── node_1/node_1.ino
│   ├── node_2/node_2.ino
│   └── gateway_node_3/gateway_node_3.ino
└── docs/
    ├── hydrosense_lab_design_system.md
    ├── api_contract.md
    └── SYSTEM_DESIGN.md
```

## Client Routes

| Page | URL | Source File |
| --- | --- | --- |
| Water Quality Overview | `http://localhost:5000/` | `client/index.html` |
| Monitoring Nodes | `http://localhost:5000/nodes.html` | `client/nodes.html` |
| Historical Analytics | `http://localhost:5000/analytics.html` | `client/analytics.html` |
| Alerts & Thresholds | `http://localhost:5000/alerts.html` | `client/alerts.html` |
| System Architecture | `http://localhost:5000/architecture.html` | `client/architecture.html` |
| About the Project | `http://localhost:5000/about.html` | `client/about.html` |

## Hardware Pinout (`NODE_1` and `NODE_2`)

| Signal | ESP8266 Pin | GPIO | Details |
| --- | --- | --- | --- |
| DS18B20 Data | `D4` | GPIO2 | External 4.7 kOhm pull-up to 3V3 |
| TDS Power Gate | `D5` | GPIO14 | Sequential `300 ms` settle, forced `LOW` before TX |
| Turbidity Power Gate | `D6` | GPIO12 | Sequential `300 ms` settle, forced `LOW` before TX |
| Shared Analog Input | `A0` | ADC0 | 10-sample average, `1N4148` diode compensation (`DIODE_DROP = 0.55 V`) |

## Quick Start

```bash
cd hydrosense-platform/server
cp .env.example .env
npm install
npm start
```

Open `http://localhost:5000/` in your browser. Use `GET /api/v1/health` and `GET /api/v1/poller/status` to verify live hardware polling.

## Documentation

- `docs/SYSTEM_DESIGN.md` — Complete 10-section architectural blueprint, database schema, data lifecycle, and operations runbook.
- `docs/api_contract.md` — Hardware pinout, flashing order, REST JSON contracts, and WebSocket event schemas.
- `docs/hydrosense_lab_design_system.md` — HydroSense Lab visual design tokens and typography specification.
