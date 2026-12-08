CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('SENSOR_NODE', 'GATEWAY_NODE')),
  location TEXT NOT NULL,
  hardware_type TEXT NOT NULL DEFAULT 'ESP8266',
  sensors_attached TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OFFLINE' CHECK(status IN ('ONLINE', 'DEGRADED', 'OFFLINE')),
  rssi_dbm INTEGER,
  packets_received INTEGER NOT NULL DEFAULT 0,
  packets_dropped INTEGER NOT NULL DEFAULT 0,
  duplicate_packets INTEGER NOT NULL DEFAULT 0,
  last_sequence_id INTEGER,
  last_seen_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS telemetry_readings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id TEXT NOT NULL,
  gateway_id TEXT,
  sequence_id INTEGER NOT NULL,
  tds_ppm REAL NOT NULL,
  turbidity_ntu REAL NOT NULL,
  temperature_c REAL NOT NULL,
  raw_tds_adc INTEGER,
  raw_turb_adc INTEGER,
  rssi_dbm INTEGER,
  quality_status TEXT NOT NULL CHECK(quality_status IN ('NORMAL', 'WARNING', 'CRITICAL')),
  is_simulated INTEGER NOT NULL DEFAULT 0,
  recorded_at TEXT NOT NULL,
  FOREIGN KEY (node_id) REFERENCES nodes(id),
  UNIQUE(node_id, sequence_id, is_simulated)
);

CREATE INDEX IF NOT EXISTS idx_telemetry_node_recorded
  ON telemetry_readings (node_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS thresholds (
  parameter TEXT PRIMARY KEY CHECK(parameter IN ('tds_ppm', 'turbidity_ntu', 'temperature_c')),
  unit TEXT NOT NULL,
  min_normal REAL NOT NULL,
  max_normal REAL NOT NULL,
  max_warning REAL NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id TEXT NOT NULL,
  parameter TEXT NOT NULL,
  measured_value REAL NOT NULL,
  threshold_value REAL NOT NULL,
  severity TEXT NOT NULL CHECK(severity IN ('WARNING', 'CRITICAL')),
  message TEXT NOT NULL,
  acknowledged INTEGER NOT NULL DEFAULT 0,
  acknowledged_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (node_id) REFERENCES nodes(id)
);

CREATE INDEX IF NOT EXISTS idx_alerts_created_at
  ON alerts (created_at DESC);

CREATE TABLE IF NOT EXISTS system_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_node_id TEXT,
  event_type TEXT NOT NULL,
  details TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_system_events_created_at
  ON system_events (created_at DESC);
