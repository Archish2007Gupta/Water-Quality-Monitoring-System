# HydroSense Platform Hardware Integration and API Contract

## 1. ESP8266 Sensor Node Pinout

Both `firmware/node_1/node_1.ino` (`NODE_1`) and `firmware/node_2/node_2.ino` (`NODE_2`) use the exact benchtop pin mapping below:

| Signal | NodeMCU / ESP8266 Pin | GPIO | Configuration | Function |
| --- | --- | --- | --- | --- |
| DS18B20 1-Wire Data | `D4` | GPIO2 | OneWire Bus (external 4.7k pull-up to 3V3) | Digital water temperature sensor (`C`), falls back to `25.0 C` if disconnected |
| TDS Probe Power Gate | `D5` | GPIO14 | `OUTPUT` | Switches TDS module supply HIGH only during TDS sampling |
| Turbidity Probe Power Gate | `D6` | GPIO12 | `OUTPUT` | Switches optical turbidity LED module supply HIGH only during turbidity sampling |
| Shared Analog Input | `A0` | ADC0 | Analog Input (0-1023, 1N4148 diode isolation) | Shared ADC input for multiplexed TDS and Turbidity readings (10-sample average, 15 ms spacing, `DIODE_DROP = 0.55 V` compensation when raw ADC > 5) |

## 2. Sequential Power-Gating Timing Window (Brownout Prevention)

On ESP8266 boards, simultaneously powering the optical turbidity LED on `D6` and the TDS probe on `D5` or transmitting over the 2.4 GHz radio can exceed the 3.3 V regulator current budget. Each 3000 ms non-blocking cycle executes strictly non-overlapping power states:

| Phase | Elapsed Window | `D5` (TDS) | `D6` (Turbidity) | 2.4 GHz Radio | Operation |
| --- | --- | --- | --- | --- | --- |
| 1. Temperature Read | `0 ms` to `~750 ms` | `LOW` | `LOW` | Idle / `OFF` (ESP-NOW mode) | Poll DS18B20 on `D4`; fallback `25.0 C` on disconnect |
| 2. TDS Sampling | `+0 ms` to `+450 ms` | `HIGH` | `LOW` | Idle / `OFF` | Wait `300 ms` settle, capture 10 ADC samples (`15 ms` interval) on `A0`, set `D5 LOW`, apply `DIODE_DROP = 0.55 V` when `rawTDS > 5` |
| 3. Turbidity Sampling | `+0 ms` to `+450 ms` | `LOW` | `HIGH` | Idle / `OFF` | Wait `300 ms` IR LED stabilize, capture 10 ADC samples (`15 ms` interval) on `A0`, set `D6 LOW`, apply `DIODE_DROP = 0.55 V` when `rawTurb > 5` |
| 4. Conversion & Guard | Immediate | `LOW` | `LOW` | Idle | Compute temperature-compensated cubic TDS (`VREF = 3.3 V`) and mapped NTU; verify `D5` and `D6` are `LOW`; update local `/data` globals |
| 5. Wireless Transmit | Variable | `LOW` | `LOW` | `ON` (Wi-Fi STA or ESP-NOW) | In direct Wi-Fi mode (`USE_ESPNOW_GATEWAY=false`), serve `GET /data` on port 80 and `POST /api/v1/telemetry` (1 retry); in ESP-NOW mode (`true`), wake radio, transmit packed struct (up to 3 retries), then sleep radio |
| 6. Non-Blocking Service | Remainder of `3000 ms` | `LOW` | `LOW` | STA / `OFF` | Service `localServer.handleClient()` continuously in Wi-Fi STA mode |

## 3. Flashing and Setup Procedure

### Prerequisites
- Arduino IDE with **ESP8266 Board Support Package** installed
- Libraries installed via Library Manager: `OneWire`, `DallasTemperature`

### Mode A: Direct Wi-Fi STA + Local `/data` Endpoint (Default: `USE_ESPNOW_GATEWAY false`)
1. Open `firmware/node_1/node_1.ino` and `firmware/node_2/node_2.ino`.
2. Confirm `WIFI_SSID` (`"One"`), `WIFI_PASSWORD` (`"1029384756"`), and set `SERVER_IP` to your host machine LAN IPv4 address (port `5000`, `API_INGEST_KEY = "hydrosense-dev-key"`).
3. Set `DIODE_DROP = 0.55f` if using 1N4148 diodes on `A0`, or `0.0f` if omitted.
4. Flash `node_1.ino` to Node 1 and `node_2.ino` to Node 2. Each board serves `GET http://<NODE_IP>/data` locally and pushes live readings to `POST /api/v1/telemetry` every 3 seconds.

### Mode B: ESP-NOW Gateway Forwarding (`USE_ESPNOW_GATEWAY true`)
1. Open `firmware/gateway_node_3/gateway_node_3.ino`, verify `WIFI_SSID`, `WIFI_PASSWORD`, and `SERVER_IP`, upload to `NODE_3`, and read `STA_MAC` and `WIFI_CHANNEL` from Serial Monitor (`115200` baud).
2. Set `#define USE_ESPNOW_GATEWAY true`, paste `STA_MAC` into `GATEWAY_MAC[6]`, and set `WIFI_CHANNEL` in `node_1.ino` and `node_2.ino`, then flash both nodes.

### Step 3: Start the HydroSense Server
```bash
cd hydrosense-platform/server
npm start
```
The dashboard and API are served together on `http://localhost:5000`.

## 4. Telemetry Ingestion Contract (`POST /api/v1/telemetry`)

### Authentication Header
When `API_INGEST_KEY` is configured in `server/.env` (default `hydrosense-dev-key`), requests must include:
```http
Content-Type: application/json
x-api-key: hydrosense-dev-key
```

### Request Body (Single Packet)
```json
{
  "node_id": "NODE_1",
  "gateway_id": "NODE_3",
  "sequence_id": 1,
  "tds_ppm": 142.5,
  "turbidity_ntu": 1.2,
  "temperature_c": 26.4,
  "raw_tds_adc": 310,
  "raw_turb_adc": 900,
  "rssi_dbm": -58,
  "timestamp": "2026-12-08T14:00:00.000Z"
}
```

Field rules:
- `node_id` (required): `"NODE_1"` or `"NODE_2"`
- `gateway_id` (optional, nullable): `"NODE_3"` when forwarded by gateway
- `sequence_id` (required): non-negative integer starting at `1` on node boot
- `tds_ppm` (required): finite float in ppm
- `turbidity_ntu` (required): finite float in NTU
- `temperature_c` (required): finite float in degrees Celsius
- `raw_tds_adc` (optional, nullable): non-negative integer (`0..1023`)
- `raw_turb_adc` (optional, nullable): non-negative integer (`0..1023`)
- `rssi_dbm` (optional, nullable): integer Wi-Fi RSSI in dBm
- `timestamp` (optional): ISO-8601 UTC string; defaults to server UTC timestamp

### Request Body (Batch Array)
An array of one or more single-packet objects is also accepted and processed sequentially in array order.

### Responses

#### `201 Created` (New Telemetry Reading Ingested)
```json
{
  "status": "ingested",
  "reading": {
    "id": 1,
    "node_id": "NODE_1",
    "gateway_id": "NODE_3",
    "sequence_id": 1,
    "tds_ppm": 142.5,
    "turbidity_ntu": 1.2,
    "temperature_c": 26.4,
    "raw_tds_adc": 310,
    "raw_turb_adc": 900,
    "rssi_dbm": -58,
    "quality_status": "WARNING",
    "is_simulated": 0,
    "recorded_at": "2026-12-08T14:00:00.000Z"
  },
  "packets_dropped_delta": 0,
  "alerts": [
    {
      "id": 1,
      "node_id": "NODE_1",
      "parameter": "turbidity_ntu",
      "measured_value": 1.2,
      "threshold_value": 1,
      "severity": "WARNING",
      "message": "turbidity_ntu (1.2 NTU) exceeded normal upper limit of 1 NTU",
      "acknowledged": 0,
      "acknowledged_at": null,
      "created_at": "2026-12-08T14:00:00.000Z"
    }
  ]
}
```

#### `200 OK` (Duplicate Packet Ignored)
Returned when `(node_id, sequence_id)` already exists so the ESP8266 stops retrying. Increments `nodes.duplicate_packets` and logs a `DUPLICATE_PACKET` system event.
```json
{
  "status": "duplicate_ignored",
  "node_id": "NODE_1",
  "sequence_id": 1
}
```

#### `400 Bad Request` (Zod Validation Failure)
```json
{
  "error": "Validation failed",
  "details": []
}
```

#### `401 Unauthorized` (Missing or Invalid API Key)
```json
{
  "error": "Unauthorized: invalid or missing x-api-key header"
}
```

## 5. Additional REST Endpoints and WebSocket Stream

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Server uptime, database status, active WebSocket clients, and simulator state |
| `GET` | `/api/v1/overview` | Latest `NODE_1` and `NODE_2` readings, comparative delta, overall water status, active alert count, online node count, and recent events |
| `GET` | `/api/v1/nodes` | Live metadata, sensors, packet statistics, delivery ratio, RSSI, `last_seen_at`, and latest readings including `raw_tds_adc` and `raw_turb_adc` |
| `GET` | `/api/v1/nodes/:id/history` | Paginated historical readings (`limit`, `offset`, `range=1h\|6h\|24h\|7d`) |
| `GET` | `/api/v1/analytics` | Time-bucketed series and summary stats (`min`, `max`, `avg`, `std_dev`) grouped by `NODE_1` and `NODE_2` (`range=1h\|24h\|7d\|30d`) |
| `GET` | `/api/v1/analytics/export` | Streamed CSV download of filtered readings including raw ADC columns |
| `GET` | `/api/v1/alerts` | Filterable alert list (`severity`, `node_id`, `acknowledged`) plus summary counts |
| `PATCH` | `/api/v1/alerts/:id/acknowledge` | Acknowledge a single alert and broadcast `ALERT_ACKNOWLEDGED` |
| `PATCH` | `/api/v1/alerts/acknowledge-all` | Acknowledge all active alerts and broadcast `ALERT_ACKNOWLEDGED` |
| `GET` | `/api/v1/thresholds` | Retrieve active drinking-water thresholds |
| `PUT` | `/api/v1/thresholds` | Update thresholds (`min_normal < max_normal < max_warning`) and broadcast `THRESHOLDS_UPDATED` |
| `GET` | `/api/v1/architecture` | Live `NODE_1 -> NODE_3 -> BACKEND` and `NODE_2 -> NODE_3 -> BACKEND` topology, forwarding metrics, packet reliability, and `system_events` |
| `POST` | `/api/v1/simulator/start` | Start isolated 3-second simulator (`is_simulated=1`) |
| `POST` | `/api/v1/simulator/stop` | Stop simulator |
| `POST` | `/api/v1/simulator/spike` | Inject a temporary turbidity or TDS spike on `NODE_1` or `NODE_2` |

### WebSocket Endpoint (`ws://<HOST>:5000/ws`)
Broadcasts typed JSON frames `{ "type": "<EVENT>", "data": { ... }, "timestamp": "<ISO>" }`:
- `TELEMETRY_UPDATE`
- `NODE_STATUS_CHANGE`
- `ALERT_CREATED`
- `ALERT_ACKNOWLEDGED`
- `THRESHOLDS_UPDATED`

## 6. Default Drinking-Water Thresholds

| Parameter | Unit | `min_normal` | `max_normal` | `max_warning` (Critical Above) |
| --- | --- | --- | --- | --- |
| `tds_ppm` | `ppm` | `50` | `300` | `500` |
| `turbidity_ntu` | `NTU` | `0` | `1.0` | `5.0` |
| `temperature_c` | `C` | `10` | `25` | `35.0` |
