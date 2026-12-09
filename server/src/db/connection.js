import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');
const require = createRequire(import.meta.url);

const FALLBACK_SCHEMA_SQL = `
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
`;

let dbPromise = null;
let activeEngine = 'uninitialized';

function loadSchemaSql() {
  const candidates = [
    SCHEMA_PATH,
    path.resolve(env.serverRoot, 'src/db/schema.sql'),
    path.resolve(process.cwd(), 'server/src/db/schema.sql'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, 'utf8');
    }
  }
  return FALLBACK_SCHEMA_SQL;
}

function resolveSqlJsWasmPath(file) {
  if (file === 'sql-wasm.wasm') {
    try {
      const resolved = require.resolve('sql.js/dist/sql-wasm.wasm');
      if (fs.existsSync(resolved)) {
        return resolved;
      }
    } catch (_e) {}
  }
  const candidates = [
    path.resolve(process.cwd(), 'node_modules/sql.js/dist', file),
    path.resolve(env.serverRoot, '../node_modules/sql.js/dist', file),
    path.resolve(env.serverRoot, 'node_modules/sql.js/dist', file),
  ];
  try {
    candidates.unshift(path.join(path.dirname(require.resolve('sql.js')), file));
  } catch (_e) {}
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return file;
}

function normalizeParams(params) {
  if (!Array.isArray(params)) return [];
  return params.map((v) => (v === undefined ? null : v));
}

async function openSqlJsAdapter(dbPath) {
  const sqlJsModule = await import('sql.js');
  const initSqlJs = sqlJsModule.default || sqlJsModule;
  const wasmPath = resolveSqlJsWasmPath('sql-wasm.wasm');
  const wasmBinary = fs.existsSync(wasmPath) ? fs.readFileSync(wasmPath) : undefined;
  const SQL = await initSqlJs(
    wasmBinary
      ? { wasmBinary }
      : { locateFile: (file) => resolveSqlJsWasmPath(file) }
  );

  const dbDir = path.dirname(dbPath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  let initialBuffer = null;
  if (fs.existsSync(dbPath)) {
    try {
      initialBuffer = fs.readFileSync(dbPath);
    } catch (_e) {
      initialBuffer = null;
    }
  }

  const rawDb = initialBuffer ? new SQL.Database(initialBuffer) : new SQL.Database();

  function persistToDisk() {
    try {
      const data = rawDb.export();
      fs.writeFileSync(dbPath, Buffer.from(data));
    } catch (_e) {}
  }

  function wrapSqliteError(err) {
    if (err && typeof err.message === 'string' && err.message.includes('UNIQUE constraint failed')) {
      err.code = 'SQLITE_CONSTRAINT';
    }
    return err;
  }

  return {
    async exec(sql) {
      try {
        rawDb.exec(sql);
        persistToDisk();
      } catch (err) {
        throw wrapSqliteError(err);
      }
    },
    async run(sql, params = []) {
      try {
        rawDb.run(sql, normalizeParams(params));
        const meta = rawDb.exec('SELECT last_insert_rowid() AS lastID, changes() AS changes');
        const values = meta && meta[0] && meta[0].values && meta[0].values[0] ? meta[0].values[0] : [0, 0];
        persistToDisk();
        return {
          lastID: Number(values[0] || 0),
          changes: Number(values[1] || 0),
        };
      } catch (err) {
        throw wrapSqliteError(err);
      }
    },
    async get(sql, params = []) {
      const stmt = rawDb.prepare(sql);
      try {
        stmt.bind(normalizeParams(params));
        if (!stmt.step()) return undefined;
        return stmt.getAsObject();
      } catch (err) {
        throw wrapSqliteError(err);
      } finally {
        stmt.free();
      }
    },
    async all(sql, params = []) {
      const stmt = rawDb.prepare(sql);
      const rows = [];
      try {
        stmt.bind(normalizeParams(params));
        while (stmt.step()) {
          rows.push(stmt.getAsObject());
        }
        return rows;
      } catch (err) {
        throw wrapSqliteError(err);
      } finally {
        stmt.free();
      }
    },
    async close() {
      persistToDisk();
      rawDb.close();
    },
  };
}

async function openNativeSqlite(dbPath) {
  const nativeDriverName = 'sqlite3';
  const wrapperPkgName = 'sqlite';
  const sqlite3Mod = await import(nativeDriverName);
  const sqliteMod = await import(wrapperPkgName);
  const sqlite3 = sqlite3Mod.default || sqlite3Mod;
  const open = sqliteMod.open;

  const dbDir = path.dirname(dbPath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  const db = await open({
    filename: dbPath,
    driver: sqlite3.Database,
  });
  await db.exec('PRAGMA foreign_keys = ON;');
  await db.exec('PRAGMA journal_mode = WAL;');
  await db.exec('PRAGMA synchronous = NORMAL;');
  await db.exec('PRAGMA busy_timeout = 5000;');
  return db;
}

export async function initDatabase() {
  if (!dbPromise) {
    dbPromise = (async () => {
      let db;
      if (env.isVercel) {
        db = await openSqlJsAdapter(env.dbPath);
        activeEngine = 'sql.js';
        await db.exec('PRAGMA foreign_keys = ON;');
      } else {
        try {
          db = await openNativeSqlite(env.dbPath);
          activeEngine = 'sqlite3';
        } catch (_nativeErr) {
          db = await openSqlJsAdapter(env.dbPath);
          activeEngine = 'sql.js';
          await db.exec('PRAGMA foreign_keys = ON;');
        }
      }

      const schemaSql = loadSchemaSql();
      await db.exec(schemaSql);
      const columns = await db.all('PRAGMA table_info(telemetry_readings)');
      const colNames = new Set(columns.map((c) => c.name));
      if (!colNames.has('raw_tds_adc')) {
        await db.exec('ALTER TABLE telemetry_readings ADD COLUMN raw_tds_adc INTEGER;');
      }
      if (!colNames.has('raw_turb_adc')) {
        await db.exec('ALTER TABLE telemetry_readings ADD COLUMN raw_turb_adc INTEGER;');
      }
      return db;
    })();
  }
  return dbPromise;
}

export function getDatabaseEngine() {
  return activeEngine;
}

export async function getDb() {
  return initDatabase();
}

export async function closeDatabase() {
  if (!dbPromise) return;
  const db = await dbPromise;
  await db.close();
  dbPromise = null;
  activeEngine = 'uninitialized';
}
