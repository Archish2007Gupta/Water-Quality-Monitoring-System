import { Router } from 'express';
import {
  listAlerts,
  getAlertSummary,
  acknowledgeAlert,
  acknowledgeAllAlerts,
} from '../services/alertService.js';
import {
  getAllThresholds,
  updateThresholds,
} from '../services/thresholdService.js';
import {
  validateQuery,
  validateBody,
  alertsQuerySchema,
  thresholdsUpdateSchema,
} from '../middleware/validate.js';

const router = Router();

router.get('/', validateQuery(alertsQuerySchema), async (req, res, next) => {
  try {
    const { severity, node_id, acknowledged, limit, offset } = req.validatedQuery;
    const [alerts, summary] = await Promise.all([
      listAlerts({
        severity,
        nodeId: node_id,
        acknowledged,
        limit,
        offset,
      }),
      getAlertSummary(),
    ]);
    return res.json({
      count: alerts.length,
      summary,
      alerts,
    });
  } catch (error) {
    return next(error);
  }
});

router.patch('/acknowledge-all', async (_req, res, next) => {
  try {
    const result = await acknowledgeAllAlerts();
    return res.json(result);
  } catch (error) {
    return next(error);
  }
});

router.patch('/:id/acknowledge', async (req, res, next) => {
  try {
    const alertId = Number(req.params.id);
    if (!Number.isInteger(alertId) || alertId <= 0) {
      return res.status(400).json({ error: 'Invalid alert id' });
    }
    const updated = await acknowledgeAlert(alertId);
    if (!updated) {
      return res.status(404).json({ error: `Alert not found: ${alertId}` });
    }
    return res.json({ alert: updated });
  } catch (error) {
    return next(error);
  }
});

export const thresholdRouter = Router();

thresholdRouter.get('/', async (_req, res, next) => {
  try {
    const thresholds = await getAllThresholds();
    return res.json({ count: thresholds.length, thresholds });
  } catch (error) {
    return next(error);
  }
});

thresholdRouter.put(
  '/',
  validateBody(thresholdsUpdateSchema),
  async (req, res, next) => {
    try {
      const thresholds = await updateThresholds(req.validatedBody);
      return res.json({
        status: 'updated',
        count: thresholds.length,
        thresholds,
      });
    } catch (error) {
      return next(error);
    }
  }
);

export default router;
