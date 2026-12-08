import { getDb } from '../db/connection.js';
import { broadcast, WS_EVENTS } from '../ws/socketServer.js';

export async function createAlertsForBreaches(nodeId, breaches, createdAt) {
  if (!breaches.length) return [];
  const db = await getDb();
  const inserted = [];

  for (const breach of breaches) {
    const result = await db.run(
      `INSERT INTO alerts (
        node_id, parameter, measured_value, threshold_value, severity, message, acknowledged, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      [
        nodeId,
        breach.parameter,
        breach.measured_value,
        breach.threshold_value,
        breach.severity,
        breach.message,
        createdAt,
      ]
    );

    const row = await db.get('SELECT * FROM alerts WHERE id = ?', [result.lastID]);
    inserted.push(row);
  }

  return inserted;
}

export async function getAlertSummary() {
  const db = await getDb();
  const row = await db.get(
    `SELECT
       COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN acknowledged = 0 THEN 1 ELSE 0 END), 0) AS unacknowledged,
       COALESCE(SUM(CASE WHEN acknowledged = 1 THEN 1 ELSE 0 END), 0) AS acknowledged,
       COALESCE(SUM(CASE WHEN severity = 'CRITICAL' THEN 1 ELSE 0 END), 0) AS critical,
       COALESCE(SUM(CASE WHEN severity = 'WARNING' THEN 1 ELSE 0 END), 0) AS warning,
       COALESCE(SUM(CASE WHEN severity = 'CRITICAL' AND acknowledged = 0 THEN 1 ELSE 0 END), 0) AS active_critical,
       COALESCE(SUM(CASE WHEN severity = 'WARNING' AND acknowledged = 0 THEN 1 ELSE 0 END), 0) AS active_warning
     FROM alerts`
  );
  return row;
}

export async function listAlerts({
  nodeId,
  severity,
  acknowledged,
  limit = 100,
  offset = 0,
} = {}) {
  const db = await getDb();
  const clauses = [];
  const params = [];

  if (nodeId) {
    clauses.push('node_id = ?');
    params.push(nodeId);
  }
  if (severity) {
    clauses.push('severity = ?');
    params.push(severity);
  }
  if (acknowledged !== undefined && acknowledged !== '') {
    const normalized =
      acknowledged === true || acknowledged === 'true' || acknowledged === '1' || acknowledged === 1
        ? 1
        : 0;
    clauses.push('acknowledged = ?');
    params.push(normalized);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 1000));
  const safeOffset = Math.max(0, Number(offset) || 0);
  params.push(safeLimit, safeOffset);

  return db.all(
    `SELECT * FROM alerts ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    params
  );
}

export async function acknowledgeAlert(alertId) {
  const db = await getDb();
  const existing = await db.get('SELECT * FROM alerts WHERE id = ?', [alertId]);
  if (!existing) return null;

  const acknowledgedAt = existing.acknowledged
    ? existing.acknowledged_at
    : new Date().toISOString();

  if (!existing.acknowledged) {
    await db.run(
      'UPDATE alerts SET acknowledged = 1, acknowledged_at = ? WHERE id = ?',
      [acknowledgedAt, alertId]
    );
    await db.run(
      `INSERT INTO system_events (source_node_id, event_type, details, created_at)
       VALUES (?, 'ALERT_ACKNOWLEDGED', ?, ?)`,
      [existing.node_id, `Alert #${alertId} acknowledged`, acknowledgedAt]
    );
  }

  const updated = await db.get('SELECT * FROM alerts WHERE id = ?', [alertId]);
  if (!existing.acknowledged) {
    broadcast(WS_EVENTS.ALERT_ACKNOWLEDGED, {
      all: false,
      alert: updated,
    });
  }

  return updated;
}

export async function acknowledgeAllAlerts() {
  const db = await getDb();
  const now = new Date().toISOString();
  const activeRows = await db.all('SELECT id FROM alerts WHERE acknowledged = 0');
  const ids = activeRows.map((row) => row.id);

  if (ids.length > 0) {
    await db.run(
      'UPDATE alerts SET acknowledged = 1, acknowledged_at = ? WHERE acknowledged = 0',
      [now]
    );
    await db.run(
      `INSERT INTO system_events (source_node_id, event_type, details, created_at)
       VALUES (NULL, 'ALERT_ACKNOWLEDGED_ALL', ?, ?)`,
      [`Acknowledged ${ids.length} active alert(s)`, now]
    );
  }

  const result = {
    all: true,
    acknowledged_count: ids.length,
    alert_ids: ids,
    acknowledged_at: now,
  };

  broadcast(WS_EVENTS.ALERT_ACKNOWLEDGED, result);
  return result;
}
