import { env } from '../config/env.js';
import { getDb } from '../db/connection.js';
import { ingestTelemetry } from './telemetryService.js';

const REQUEST_TIMEOUT_MS = 2500;

let running = false;
let pollTimer = null;
let cycleToken = 0;
let intervalMs = env.hardwarePollIntervalMs;
let sequencesInitialized = false;

const sequenceCounters = {
  NODE_1: 0,
  NODE_2: 0,
};

const endpoints = {
  NODE_1: {
    nodeId: 'NODE_1',
    targetUrl: env.node1PollUrl,
    isReachable: false,
    lastFetchAt: null,
    lastSuccessAt: null,
    lastError: null,
    consecutiveFailures: 0,
    totalPollsSucceeded: 0,
  },
  NODE_2: {
    nodeId: 'NODE_2',
    targetUrl: env.node2PollUrl,
    isReachable: false,
    lastFetchAt: null,
    lastSuccessAt: null,
    lastError: null,
    consecutiveFailures: 0,
    totalPollsSucceeded: 0,
  },
};

function parseFiniteFloat(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = typeof value === 'number' ? value : parseFloat(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseOptionalInt(value) {
  const parsed = parseFiniteFloat(value);
  return parsed !== null ? Math.round(parsed) : null;
}

async function ensureSequencesInitialized() {
  if (sequencesInitialized) return;
  const db = await getDb();
  for (const nodeId of ['NODE_1', 'NODE_2']) {
    const row = await db.get(
      `SELECT MAX(sequence_id) AS max_seq
       FROM telemetry_readings
       WHERE node_id = ? AND is_simulated = 0`,
      [nodeId]
    );
    sequenceCounters[nodeId] = row && row.max_seq !== null ? Number(row.max_seq) : 0;
  }
  sequencesInitialized = true;
}

function computeTdsFromRawAdc(rawTdsAdc, temperatureC) {
  const clamped = Math.max(0, Math.min(1023, rawTdsAdc));
  const voltage = (clamped / 1023) * 3.3;
  const compensationCoeff = 1.0 + 0.02 * (temperatureC - 25.0);
  const compensatedVoltage = voltage / compensationCoeff;
  const tds =
    (133.42 * compensatedVoltage ** 3 -
      255.86 * compensatedVoltage ** 2 +
      857.39 * compensatedVoltage) *
    0.5;
  return Number(Math.max(0, tds).toFixed(1));
}

function computeTurbidityFromRawAdc(rawTurbAdc) {
  const clamped = Math.max(0, Math.min(1023, rawTurbAdc));
  return Number((((1023 - clamped) / 1023) * 10.0).toFixed(2));
}

function normalizeHardwarePayload(nodeId, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid JSON object payload');
  }

  const temperatureC = parseFiniteFloat(raw.temperature_c ?? raw.temperature ?? raw.temp);
  const rawTdsAdc = parseOptionalInt(
    raw.raw_tds_adc ?? raw.raw_tds ?? raw.tds_raw ?? raw.rawTdsAdc
  );
  const rawTurbAdc = parseOptionalInt(
    raw.raw_turb_adc ?? raw.raw_turb ?? raw.turbidity_raw ?? raw.rawTurbAdc
  );

  let tdsPpm = parseFiniteFloat(raw.tds_ppm ?? raw.tds);
  let turbidityNtu = parseFiniteFloat(raw.turbidity_ntu ?? raw.turbidity);

  if (tdsPpm === null && rawTdsAdc !== null && temperatureC !== null) {
    tdsPpm = computeTdsFromRawAdc(rawTdsAdc, temperatureC);
  }
  if (turbidityNtu === null && rawTurbAdc !== null) {
    turbidityNtu = computeTurbidityFromRawAdc(rawTurbAdc);
  }

  if (tdsPpm === null || turbidityNtu === null || temperatureC === null) {
    throw new Error('Missing numeric tds, turbidity, or temperature field');
  }

  const explicitSeq = parseOptionalInt(raw.sequence_id ?? raw.sequenceId);
  let sequenceId;
  if (explicitSeq !== null && explicitSeq >= 0) {
    sequenceId = explicitSeq;
    if (sequenceId > sequenceCounters[nodeId]) {
      sequenceCounters[nodeId] = sequenceId;
    }
  } else {
    sequenceCounters[nodeId] += 1;
    sequenceId = sequenceCounters[nodeId];
  }

  const rssiDbm = parseOptionalInt(raw.rssi_dbm ?? raw.rssi);

  return {
    node_id: nodeId,
    gateway_id: null,
    sequence_id: sequenceId,
    tds_ppm: tdsPpm,
    turbidity_ntu: turbidityNtu,
    temperature_c: temperatureC,
    raw_tds_adc: rawTdsAdc !== null && rawTdsAdc >= 0 ? rawTdsAdc : null,
    raw_turb_adc: rawTurbAdc !== null && rawTurbAdc >= 0 ? rawTurbAdc : null,
    rssi_dbm: rssiDbm,
    is_simulated: false,
  };
}

async function pollSingleEndpoint(nodeId) {
  const state = endpoints[nodeId];
  const url = state.targetUrl;
  const fetchTime = new Date().toISOString();
  state.lastFetchAt = fetchTime;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const rawBody = await response.json();
    const packet = normalizeHardwarePayload(nodeId, rawBody);
    await ingestTelemetry(packet);

    state.isReachable = true;
    state.lastSuccessAt = new Date().toISOString();
    state.lastError = null;
    state.consecutiveFailures = 0;
    state.totalPollsSucceeded += 1;
    return { nodeId, ok: true };
  } catch (err) {
    const reason =
      err && err.name === 'AbortError'
        ? `Timeout after ${REQUEST_TIMEOUT_MS}ms`
        : err && err.message
          ? err.message
          : 'Poll failed';
    state.isReachable = false;
    state.lastError = reason;
    state.consecutiveFailures += 1;
    return { nodeId, ok: false, error: reason };
  } finally {
    clearTimeout(timeout);
  }
}

async function runPollCycle(activeToken) {
  if (!running || activeToken !== cycleToken) return;

  try {
    await ensureSequencesInitialized();
    await Promise.allSettled([
      pollSingleEndpoint('NODE_1'),
      pollSingleEndpoint('NODE_2'),
    ]);
  } catch (_err) {}

  if (!running || activeToken !== cycleToken) return;

  pollTimer = setTimeout(() => {
    pollTimer = null;
    runPollCycle(activeToken);
  }, intervalMs);

  if (typeof pollTimer.unref === 'function') {
    pollTimer.unref();
  }
}

export function getPollerStatus() {
  return {
    running,
    cloudDisabled: env.isVercel && !env.enableHardwarePoller,
    intervalMs,
    timeoutMs: REQUEST_TIMEOUT_MS,
    endpoints: {
      NODE_1: { ...endpoints.NODE_1 },
      NODE_2: { ...endpoints.NODE_2 },
    },
  };
}

export async function startPoller() {
  if (env.isVercel && !env.enableHardwarePoller) {
    return getPollerStatus();
  }
  if (running) return getPollerStatus();
  running = true;
  cycleToken += 1;
  const token = cycleToken;
  await ensureSequencesInitialized();
  runPollCycle(token);
  return getPollerStatus();
}

export function stopPoller() {
  running = false;
  cycleToken += 1;
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  return getPollerStatus();
}

export function updatePollerConfig({ node1Url, node2Url, intervalMs: nextIntervalMs } = {}) {
  if (node1Url !== undefined) {
    endpoints.NODE_1.targetUrl = node1Url.trim();
    endpoints.NODE_1.lastError = null;
  }
  if (node2Url !== undefined) {
    endpoints.NODE_2.targetUrl = node2Url.trim();
    endpoints.NODE_2.lastError = null;
  }
  if (nextIntervalMs !== undefined) {
    intervalMs = nextIntervalMs;
  }
  return getPollerStatus();
}

export function resetPollerSequences() {
  sequencesInitialized = false;
  sequenceCounters.NODE_1 = 0;
  sequenceCounters.NODE_2 = 0;
}
