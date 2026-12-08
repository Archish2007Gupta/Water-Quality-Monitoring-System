import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { env } from '../config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

let dbPromise = null;

export async function initDatabase() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const dbDir = path.dirname(env.dbPath);
      if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
      }
      const db = await open({
        filename: env.dbPath,
        driver: sqlite3.Database,
      });
      await db.exec('PRAGMA foreign_keys = ON;');
      await db.exec('PRAGMA journal_mode = WAL;');
      await db.exec('PRAGMA synchronous = NORMAL;');
      await db.exec('PRAGMA busy_timeout = 5000;');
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
