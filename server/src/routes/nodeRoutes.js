import { Router } from 'express';
import { getDb } from '../db/connection.js';
import { validateQuery, nodeHistoryQuerySchema } from '../middleware/validate.js';

const router = Router();

const HISTORY_RANGE_MS = {
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

function computeDeliveryRatioPct(received, dropped) {
  const total = received + dropped;
  if (total <= 0) return 0;
  return Number(((received / total) * 100).toFixed(2));
}

router.get('/', async (_req, res, next) => {
  try {
    const db = await getDb();
    const nodes = await db.all('SELECT * FROM nodes ORDER BY id ASC');
    const latestRows = await db.all(
      `SELECT tr.*
       FROM telemetry_readings tr
       INNER JOIN (
         SELECT node_id, MAX(id) AS max_id
         FROM telemetry_readings
         GROUP BY node_id
       ) latest ON tr.id = latest.max_id`
    );

    const latestByNode = new Map(latestRows.map((row) => [row.node_id, row]));

    const enrichedNodes = nodes.map((node) => ({
      ...node,
      sensors_list: node.sensors_attached
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      packet_stats: {
        received: node.packets_received,
        dropped: node.packets_dropped,
        duplicates: node.duplicate_packets,
        delivery_ratio_pct: computeDeliveryRatioPct(
          node.packets_received,
          node.packets_dropped
        ),
      },
      latest_reading:
        node.role === 'SENSOR_NODE' ? latestByNode.get(node.id) || null : null,
    }));

    return res.json({
      count: enrichedNodes.length,
      nodes: enrichedNodes,
    });
  } catch (error) {
    return next(error);
  }
});

router.get(
  '/:id/history',
  validateQuery(nodeHistoryQuerySchema),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const node = await db.get('SELECT id, name, role FROM nodes WHERE id = ?', [
        req.params.id,
      ]);
      if (!node) {
        return res.status(404).json({ error: `Node not found: ${req.params.id}` });
      }

      const { limit, offset, range, is_simulated } = req.validatedQuery;
      const since = new Date(Date.now() - HISTORY_RANGE_MS[range]).toISOString();

      const clauses = ['node_id = ?', 'recorded_at >= ?'];
      const params = [node.id, since];

      if (is_simulated !== undefined) {
        clauses.push('is_simulated = ?');
        params.push(Number(is_simulated));
      }

      const whereSql = clauses.join(' AND ');
      const countRow = await db.get(
        `SELECT COUNT(*) AS total FROM telemetry_readings WHERE ${whereSql}`,
        params
      );
      const total = countRow ? countRow.total : 0;

      const readings = await db.all(
        `SELECT * FROM telemetry_readings
         WHERE ${whereSql}
         ORDER BY recorded_at DESC, id DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );

      return res.json({
        node_id: node.id,
        range,
        since,
        pagination: {
          limit,
          offset,
          total,
          has_more: offset + readings.length < total,
        },
        readings,
      });
    } catch (error) {
      return next(error);
    }
  }
);

router.get('/:id', async (req, res, next) => {
  try {
    const db = await getDb();
    const node = await db.get('SELECT * FROM nodes WHERE id = ?', [req.params.id]);
    if (!node) {
      return res.status(404).json({ error: `Node not found: ${req.params.id}` });
    }
    const latestReading = await db.get(
      `SELECT * FROM telemetry_readings
       WHERE node_id = ?
       ORDER BY recorded_at DESC, id DESC
       LIMIT 1`,
      [req.params.id]
    );
    return res.json({
      node: {
        ...node,
        packet_stats: {
          received: node.packets_received,
          dropped: node.packets_dropped,
          duplicates: node.duplicate_packets,
          delivery_ratio_pct: computeDeliveryRatioPct(
            node.packets_received,
            node.packets_dropped
          ),
        },
      },
      latest_reading: latestReading || null,
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
