import { getDb } from '../db/connection.js';
import { broadcast, WS_EVENTS } from '../ws/socketServer.js';

export async function getAllThresholds() {
  const db = await getDb();
  return db.all(
    `SELECT parameter, unit, min_normal, max_normal, max_warning, updated_at
     FROM thresholds
     ORDER BY parameter ASC`
  );
}

export async function getThresholdMap() {
  const rows = await getAllThresholds();
  const map = {};
  for (const row of rows) {
    map[row.parameter] = row;
  }
  return map;
}

export async function updateThresholds(updates) {
  const db = await getDb();
  const list = Array.isArray(updates)
    ? updates
    : updates && Array.isArray(updates.thresholds)
      ? updates.thresholds
      : [updates];
  const now = new Date().toISOString();

  for (const item of list) {
    await db.run(
      `UPDATE thresholds
       SET min_normal = ?, max_normal = ?, max_warning = ?, updated_at = ?
       WHERE parameter = ?`,
      [item.min_normal, item.max_normal, item.max_warning, now, item.parameter]
    );
  }

  await db.run(
    `INSERT INTO system_events (source_node_id, event_type, details, created_at)
     VALUES (NULL, 'THRESHOLDS_UPDATED', ?, ?)`,
    [
      `Updated thresholds for: ${list.map((i) => i.parameter).join(', ')}`,
      now,
    ]
  );

  const thresholds = await getAllThresholds();
  broadcast(WS_EVENTS.THRESHOLDS_UPDATED, {
    thresholds,
    updated_parameters: list.map((i) => i.parameter),
    updated_at: now,
  });

  return thresholds;
}

export async function evaluateTelemetryThresholds(values) {
  const thresholdMap = await getThresholdMap();
  const parameters = ['tds_ppm', 'turbidity_ntu', 'temperature_c'];
  const breaches = [];

  for (const param of parameters) {
    const threshold = thresholdMap[param];
    const measured = values[param];
    if (!threshold || typeof measured !== 'number') continue;

    if (measured > threshold.max_warning) {
      breaches.push({
        parameter: param,
        measured_value: measured,
        threshold_value: threshold.max_warning,
        severity: 'CRITICAL',
        message: `${param} (${measured} ${threshold.unit}) exceeded critical limit of ${threshold.max_warning} ${threshold.unit}`,
      });
    } else if (measured > threshold.max_normal) {
      breaches.push({
        parameter: param,
        measured_value: measured,
        threshold_value: threshold.max_normal,
        severity: 'WARNING',
        message: `${param} (${measured} ${threshold.unit}) exceeded normal upper limit of ${threshold.max_normal} ${threshold.unit}`,
      });
    } else if (measured < threshold.min_normal) {
      breaches.push({
        parameter: param,
        measured_value: measured,
        threshold_value: threshold.min_normal,
        severity: 'WARNING',
        message: `${param} (${measured} ${threshold.unit}) fell below normal lower limit of ${threshold.min_normal} ${threshold.unit}`,
      });
    }
  }

  let qualityStatus = 'NORMAL';
  if (breaches.some((b) => b.severity === 'CRITICAL')) {
    qualityStatus = 'CRITICAL';
  } else if (breaches.length > 0) {
    qualityStatus = 'WARNING';
  }

  return {
    quality_status: qualityStatus,
    breaches,
  };
}
