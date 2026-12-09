import { env } from '../config/env.js';
import { getDb } from '../db/connection.js';
import { ingestPacket } from './telemetryService.js';

const SIMULATOR_INTERVAL_MS = 3000;

let simulatorInterval = null;
let serverlessActive = false;
let sequencesInitialized = false;
const sequenceCounters = {
  NODE_1: 0,
  NODE_2: 0,
};

const activeSpikes = {
  NODE_1: null,
  NODE_2: null,
};

const NODE_PROFILES = {
  NODE_1: { baseTds: 142, baseTurb: 0.48, baseTemp: 21.2, baseRssi: -62 },
  NODE_2: { baseTds: 168, baseTurb: 0.82, baseTemp: 22.1, baseRssi: -69 },
};

async function ensureSequencesInitialized() {
  if (sequencesInitialized) return;
  const db = await getDb();
  for (const nodeId of ['NODE_1', 'NODE_2']) {
    const row = await db.get(
      `SELECT MAX(sequence_id) AS max_seq
       FROM telemetry_readings
       WHERE node_id = ? AND is_simulated = 1`,
      [nodeId]
    );
    sequenceCounters[nodeId] = row && row.max_seq !== null ? row.max_seq : 0;
  }
  sequencesInitialized = true;
}

function buildReadingForNode(nodeId) {
  const profile = NODE_PROFILES[nodeId];
  let tdsPpm = Number((profile.baseTds + (Math.random() - 0.5) * 14).toFixed(1));
  let turbidityNtu = Number(
    Math.max(0.05, profile.baseTurb + (Math.random() - 0.5) * 0.22).toFixed(2)
  );
  const temperatureC = Number(
    (profile.baseTemp + (Math.random() - 0.5) * 0.8).toFixed(1)
  );
  const rssiDbm = Math.round(profile.baseRssi + (Math.random() - 0.5) * 6);

  const spike = activeSpikes[nodeId];
  if (spike && spike.remaining_ticks > 0) {
    if (spike.parameter === 'turbidity_ntu' || spike.parameter === 'both') {
      turbidityNtu =
        spike.severity === 'CRITICAL'
          ? Number((6.2 + Math.random() * 1.4).toFixed(2))
          : Number((2.4 + Math.random() * 0.9).toFixed(2));
    }
    if (spike.parameter === 'tds_ppm' || spike.parameter === 'both') {
      tdsPpm =
        spike.severity === 'CRITICAL'
          ? Number((560 + Math.random() * 65).toFixed(1))
          : Number((360 + Math.random() * 45).toFixed(1));
    }
    spike.remaining_ticks -= 1;
    if (spike.remaining_ticks <= 0) {
      activeSpikes[nodeId] = null;
    }
  }

  sequenceCounters[nodeId] += 1;

  return {
    node_id: nodeId,
    gateway_id: 'NODE_3',
    sequence_id: sequenceCounters[nodeId],
    tds_ppm: tdsPpm,
    turbidity_ntu: turbidityNtu,
    temperature_c: temperatureC,
    rssi_dbm: rssiDbm,
    is_simulated: true,
  };
}

async function emitSimulatedTick() {
  await ensureSequencesInitialized();
  const outcomes = [];
  for (const nodeId of ['NODE_1', 'NODE_2']) {
    const packet = buildReadingForNode(nodeId);
    const outcome = await ingestPacket(packet);
    outcomes.push(outcome);
  }
  return outcomes;
}

export function getSimulatorStatus() {
  return {
    running: Boolean(simulatorInterval) || serverlessActive,
    interval_ms: SIMULATOR_INTERVAL_MS,
    sequences: { ...sequenceCounters },
    active_spikes: {
      NODE_1: activeSpikes.NODE_1 ? { ...activeSpikes.NODE_1 } : null,
      NODE_2: activeSpikes.NODE_2 ? { ...activeSpikes.NODE_2 } : null,
    },
  };
}

export async function startSimulator(intervalMs = SIMULATOR_INTERVAL_MS) {
  if (env.isVercel) {
    serverlessActive = true;
    await ensureSequencesInitialized();
    await emitSimulatedTick();
    return getSimulatorStatus();
  }
  if (simulatorInterval) return getSimulatorStatus();
  await ensureSequencesInitialized();
  await emitSimulatedTick();
  simulatorInterval = setInterval(() => {
    emitSimulatedTick().catch(() => {});
  }, intervalMs);
  if (typeof simulatorInterval.unref === 'function') {
    simulatorInterval.unref();
  }
  return getSimulatorStatus();
}

export function stopSimulator() {
  serverlessActive = false;
  if (simulatorInterval) {
    clearInterval(simulatorInterval);
    simulatorInterval = null;
  }
  return getSimulatorStatus();
}

export async function injectSpike({
  node_id = 'NODE_2',
  parameter = 'turbidity_ntu',
  severity = 'CRITICAL',
  duration_ticks = 3,
} = {}) {
  await ensureSequencesInitialized();
  activeSpikes[node_id] = {
    node_id,
    parameter,
    severity,
    remaining_ticks: duration_ticks,
    injected_at: new Date().toISOString(),
  };

  const immediatePacket = buildReadingForNode(node_id);
  const ingestionResult = await ingestPacket(immediatePacket);

  return {
    status: 'spike_injected',
    spike: {
      node_id,
      parameter,
      severity,
      duration_ticks,
      remaining_ticks: activeSpikes[node_id] ? activeSpikes[node_id].remaining_ticks : 0,
    },
    ingestion: ingestionResult,
  };
}
