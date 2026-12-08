import { Readable } from 'node:stream';
import { Router } from 'express';
import { getDb } from '../db/connection.js';
import { getAllThresholds } from '../services/thresholdService.js';
import {
  validateQuery,
  analyticsQuerySchema,
  analyticsExportQuerySchema,
} from '../middleware/validate.js';

const router = Router();

const ANALYTICS_RANGES = {
  '1h': { windowMs: 60 * 60 * 1000, bucketMs: 2 * 60 * 1000 },
  '24h': { windowMs: 24 * 60 * 60 * 1000, bucketMs: 30 * 60 * 1000 },
  '7d': { windowMs: 7 * 24 * 60 * 60 * 1000, bucketMs: 3 * 60 * 60 * 1000 },
  '30d': { windowMs: 30 * 24 * 60 * 60 * 1000, bucketMs: 12 * 60 * 60 * 1000 },
};

function computeStats(values) {
  if (!values.length) {
    return { count: 0, min: null, max: null, avg: null, std_dev: null };
  }
  let min = values[0];
  let max = values[0];
  let sum = 0;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  const avg = sum / values.length;
  let varianceSum = 0;
  for (const v of values) {
    const diff = v - avg;
    varianceSum += diff * diff;
  }
  const stdDev = Math.sqrt(varianceSum / values.length);
  return {
    count: values.length,
    min: Number(min.toFixed(3)),
    max: Number(max.toFixed(3)),
    avg: Number(avg.toFixed(3)),
    std_dev: Number(stdDev.toFixed(3)),
  };
}

function buildNodeAnalytics(rows, bucketMs) {
  const buckets = new Map();
  const tdsVals = [];
  const turbVals = [];
  const tempVals = [];

  for (const row of rows) {
    tdsVals.push(row.tds_ppm);
    turbVals.push(row.turbidity_ntu);
    tempVals.push(row.temperature_c);

    const ts = Date.parse(row.recorded_at);
    const bucketKey = Math.floor(ts / bucketMs) * bucketMs;
    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        bucket_start: new Date(bucketKey).toISOString(),
        tds_sum: 0,
        turb_sum: 0,
        temp_sum: 0,
        count: 0,
      };
      buckets.set(bucketKey, bucket);
    }
    bucket.tds_sum += row.tds_ppm;
    bucket.turb_sum += row.turbidity_ntu;
    bucket.temp_sum += row.temperature_c;
    bucket.count += 1;
  }

  const series = Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, b]) => ({
      bucket_start: b.bucket_start,
      sample_count: b.count,
      tds_ppm: Number((b.tds_sum / b.count).toFixed(3)),
      turbidity_ntu: Number((b.turb_sum / b.count).toFixed(3)),
      temperature_c: Number((b.temp_sum / b.count).toFixed(3)),
    }));

  return {
    sample_count: rows.length,
    series,
    summary: {
      tds_ppm: computeStats(tdsVals),
      turbidity_ntu: computeStats(turbVals),
      temperature_c: computeStats(tempVals),
    },
  };
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (text.includes(',') || text.includes('"') || text.includes('\n')) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

router.get(
  '/export',
  validateQuery(analyticsExportQuerySchema),
  async (req, res, next) => {
    try {
      const db = await getDb();
      const { range, node_id, is_simulated, limit } = req.validatedQuery;
      const clauses = ["node_id IN ('NODE_1', 'NODE_2')"];
      const params = [];

      if (node_id) {
        clauses.push('node_id = ?');
        params.push(node_id);
      }
      if (range) {
        const since = new Date(
          Date.now() - ANALYTICS_RANGES[range].windowMs
        ).toISOString();
        clauses.push('recorded_at >= ?');
        params.push(since);
      }
      if (is_simulated !== undefined) {
        clauses.push('is_simulated = ?');
        params.push(Number(is_simulated));
      }

      const rows = await db.all(
        `SELECT id, node_id, gateway_id, sequence_id, tds_ppm, turbidity_ntu,
                temperature_c, raw_tds_adc, raw_turb_adc, rssi_dbm, quality_status, is_simulated, recorded_at
         FROM telemetry_readings
         WHERE ${clauses.join(' AND ')}
         ORDER BY recorded_at ASC, id ASC
         LIMIT ?`,
        [...params, limit]
      );

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="hydrosense-telemetry-export.csv"'
      );

      const columns = [
        'id',
        'node_id',
        'gateway_id',
        'sequence_id',
        'tds_ppm',
        'turbidity_ntu',
        'temperature_c',
        'raw_tds_adc',
        'raw_turb_adc',
        'rssi_dbm',
        'quality_status',
        'is_simulated',
        'recorded_at',
      ];

      function* generateCsvLines() {
        yield `${columns.join(',')}\n`;
        for (const row of rows) {
          const line = columns.map((col) => escapeCsvCell(row[col])).join(',');
          yield `${line}\n`;
        }
      }

      const stream = Readable.from(generateCsvLines());
      stream.on('error', next);
      stream.pipe(res);
    } catch (error) {
      return next(error);
    }
  }
);

router.get('/', validateQuery(analyticsQuerySchema), async (req, res, next) => {
  try {
    const db = await getDb();
    const { range, is_simulated } = req.validatedQuery;
    const { windowMs, bucketMs } = ANALYTICS_RANGES[range];
    const since = new Date(Date.now() - windowMs).toISOString();

    const clauses = ["node_id IN ('NODE_1', 'NODE_2')", 'recorded_at >= ?'];
    const params = [since];
    if (is_simulated !== undefined) {
      clauses.push('is_simulated = ?');
      params.push(Number(is_simulated));
    }

    const rows = await db.all(
      `SELECT node_id, tds_ppm, turbidity_ntu, temperature_c, recorded_at
       FROM telemetry_readings
       WHERE ${clauses.join(' AND ')}
       ORDER BY recorded_at ASC, id ASC`,
      params
    );

    const node1Rows = rows.filter((r) => r.node_id === 'NODE_1');
    const node2Rows = rows.filter((r) => r.node_id === 'NODE_2');
    const thresholds = await getAllThresholds();

    return res.json({
      range,
      since,
      bucket_interval_ms: bucketMs,
      thresholds,
      nodes: {
        NODE_1: buildNodeAnalytics(node1Rows, bucketMs),
        NODE_2: buildNodeAnalytics(node2Rows, bucketMs),
      },
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
