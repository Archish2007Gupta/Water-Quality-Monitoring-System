import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDatabase, closeDatabase } from './connection.js';

export const SEED_NODES = [
  {
    id: 'NODE_1',
    name: 'Water Quality Node 1',
    role: 'SENSOR_NODE',
    location: 'Intake and Treatment Stage',
    hardware_type: 'ESP8266',
    sensors_attached: 'DS18B20, Turbidity, TDS',
  },
  {
    id: 'NODE_2',
    name: 'Water Quality Node 2',
    role: 'SENSOR_NODE',
    location: 'Distribution Storage Tank',
    hardware_type: 'ESP8266',
    sensors_attached: 'DS18B20, Turbidity, TDS',
  },
  {
    id: 'NODE_3',
    name: 'Central Receiver Gateway',
    role: 'GATEWAY_NODE',
    location: 'Central Control Hub',
    hardware_type: 'ESP8266',
    sensors_attached: 'Wireless Aggregator',
  },
];

export const SEED_THRESHOLDS = [
  {
    parameter: 'tds_ppm',
    unit: 'ppm',
    min_normal: 50,
    max_normal: 300,
    max_warning: 500,
  },
  {
    parameter: 'turbidity_ntu',
    unit: 'NTU',
    min_normal: 0,
    max_normal: 1.0,
    max_warning: 5.0,
  },
  {
    parameter: 'temperature_c',
    unit: 'C',
    min_normal: 10,
    max_normal: 25,
    max_warning: 35.0,
  },
];

export async function seedDatabase(existingDb = null) {
  const db = existingDb || (await initDatabase());
  const now = new Date().toISOString();

  for (const node of SEED_NODES) {
    await db.run(
      `INSERT OR IGNORE INTO nodes (
        id, name, role, location, hardware_type, sensors_attached, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'OFFLINE', ?)`,
      [
        node.id,
        node.name,
        node.role,
        node.location,
        node.hardware_type,
        node.sensors_attached,
        now,
      ]
    );
  }

  for (const threshold of SEED_THRESHOLDS) {
    await db.run(
      `INSERT OR IGNORE INTO thresholds (
        parameter, unit, min_normal, max_normal, max_warning, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        threshold.parameter,
        threshold.unit,
        threshold.min_normal,
        threshold.max_normal,
        threshold.max_warning,
        now,
      ]
    );
  }

  return {
    nodesSeeded: SEED_NODES.length,
    thresholdsSeeded: SEED_THRESHOLDS.length,
  };
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  seedDatabase()
    .then(async (result) => {
      console.log(JSON.stringify({ status: 'seeded', ...result }));
      await closeDatabase();
    })
    .catch(async (error) => {
      console.error(error);
      await closeDatabase();
      process.exit(1);
    });
}
