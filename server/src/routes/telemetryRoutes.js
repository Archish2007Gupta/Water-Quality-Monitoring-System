import { Router } from 'express';
import { validateApiKey, validateTelemetryPayload } from '../middleware/validate.js';
import {
  ingestPacket,
  ingestBatch,
  getTelemetryReadings,
} from '../services/telemetryService.js';

const router = Router();

router.post('/', validateApiKey, validateTelemetryPayload, async (req, res, next) => {
  try {
    const payload = req.validatedTelemetry;
    if (Array.isArray(payload)) {
      const result = await ingestBatch(payload);
      const statusCode = result.status === 'duplicate_ignored' ? 200 : 201;
      return res.status(statusCode).json(result);
    }

    const result = await ingestPacket(payload);
    const statusCode = result.status === 'duplicate_ignored' ? 200 : 201;
    return res.status(statusCode).json(result);
  } catch (error) {
    return next(error);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const readings = await getTelemetryReadings({
      nodeId: req.query.node_id,
      since: req.query.since,
      limit: req.query.limit,
    });
    return res.json({ count: readings.length, readings });
  } catch (error) {
    return next(error);
  }
});

export default router;
