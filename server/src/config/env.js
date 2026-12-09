import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '../..');
const CLIENT_DIR = path.resolve(SERVER_ROOT, '../client');

dotenv.config({ path: path.join(SERVER_ROOT, '.env') });

function parsePositiveNumber(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseBoolean(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }
  return String(raw).trim().toLowerCase() === 'true';
}

const isVercel = Boolean(process.env.VERCEL);

const defaultDbPath = isVercel
  ? path.join(os.tmpdir(), 'hydrosense.db')
  : './data/hydrosense.db';
const rawDbPath = process.env.DB_PATH || defaultDbPath;
const resolvedDbPath = path.isAbsolute(rawDbPath)
  ? rawDbPath
  : path.resolve(SERVER_ROOT, rawDbPath);

const rawApiKey =
  process.env.API_INGEST_KEY !== undefined
    ? process.env.API_INGEST_KEY
    : 'hydrosense-dev-key';

export const env = Object.freeze({
  isVercel,
  port: parsePositiveNumber(process.env.PORT, 5000),
  dbPath: resolvedDbPath,
  nodeOfflineTimeoutSec: parsePositiveNumber(process.env.NODE_OFFLINE_TIMEOUT_SEC, 30),
  nodeDegradedTimeoutSec: parsePositiveNumber(process.env.NODE_DEGRADED_TIMEOUT_SEC, 15),
  apiIngestKey: rawApiKey.trim(),
  enableSimulator: parseBoolean(process.env.ENABLE_SIMULATOR, false),
  node1PollUrl: (process.env.NODE_1_POLL_URL || 'http://10.247.199.12/api/readings').trim(),
  node2PollUrl: (process.env.NODE_2_POLL_URL || 'http://10.247.199.132/api/readings').trim(),
  hardwarePollIntervalMs: parsePositiveNumber(process.env.HARDWARE_POLL_INTERVAL_MS, 3000),
  enableHardwarePoller: parseBoolean(process.env.ENABLE_HARDWARE_POLLER, !isVercel),
  serverRoot: SERVER_ROOT,
  clientDir: CLIENT_DIR,
});
