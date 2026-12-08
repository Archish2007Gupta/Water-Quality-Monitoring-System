import { Router } from 'express';
import { getDb } from '../db/connection.js';
import { getAllThresholds } from '../services/thresholdService.js';
import { getAlertSummary } from '../services/alertService.js';

const router = Router();

function roundDelta(value) {
  return Number(value.toFixed(3));
}

function computeOverallWaterStatus(reading1, reading2) {
  const statuses = [reading1?.quality_status, reading2?.quality_status].filter(Boolean);
  if (statuses.includes('CRITICAL')) return 'CRITICAL';
  if (statuses.includes('WARNING')) return 'WARNING';
  if (statuses.length > 0) return 'NORMAL';
  return 'NO_DATA';
}

router.get('/', async (_req, res, next) => {
  try {
    const db = await getDb();
    const nodes = await db.all('SELECT * FROM nodes ORDER BY id ASC');

    const latestNode1 = await db.get(
      `SELECT * FROM telemetry_readings
       WHERE node_id = 'NODE_1'
       ORDER BY recorded_at DESC, id DESC
       LIMIT 1`
    );
    const latestNode2 = await db.get(
      `SELECT * FROM telemetry_readings
       WHERE node_id = 'NODE_2'
       ORDER BY recorded_at DESC, id DESC
       LIMIT 1`
    );

    const comparativeDelta =
      latestNode1 && latestNode2
        ? {
            tds_ppm: roundDelta(latestNode2.tds_ppm - latestNode1.tds_ppm),
            turbidity_ntu: roundDelta(
              latestNode2.turbidity_ntu - latestNode1.turbidity_ntu
            ),
            temperature_c: roundDelta(
              latestNode2.temperature_c - latestNode1.temperature_c
            ),
          }
        : null;

    const alertSummary = await getAlertSummary();
    const onlineNodeCount = nodes.filter((n) => n.status === 'ONLINE').length;
    const recentSystemEvents = await db.all(
      'SELECT * FROM system_events ORDER BY created_at DESC, id DESC LIMIT 15'
    );
    const thresholds = await getAllThresholds();

    return res.json({
      latest_readings: {
        NODE_1: latestNode1 || null,
        NODE_2: latestNode2 || null,
      },
      comparative_delta: comparativeDelta,
      overall_water_status: computeOverallWaterStatus(latestNode1, latestNode2),
      active_unacknowledged_alert_count: alertSummary.unacknowledged,
      online_node_count: onlineNodeCount,
      total_node_count: nodes.length,
      nodes,
      thresholds,
      recent_system_events: recentSystemEvents,
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
