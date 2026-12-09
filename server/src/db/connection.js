import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');
const require = createRequire(import.meta.url);

let dbPromise = null;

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
        await db.exec('PRAGMA foreign_keys = ON;');
      } else {
        try {
          db = await openNativeSqlite(env.dbPath);
        } catch (_nativeErr) {
          db = await openSqlJsAdapter(env.dbPath);
          await db.exec('PRAGMA foreign_keys = ON;');
        }
      }

      const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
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

export async function getDb() {
  return initDatabase();
}

export async function closeDatabase() {
  if (!dbPromise) return;
  const db = await dbPromise;
  await db.close();
  dbPromise = null;
}
