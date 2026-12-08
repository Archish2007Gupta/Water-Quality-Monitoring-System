import { Router } from 'express';
import {
  getPollerStatus,
  startPoller,
  stopPoller,
  updatePollerConfig,
} from '../services/hardwarePollerService.js';
import { validateBody, pollerConfigSchema } from '../middleware/validate.js';

const router = Router();

router.get('/status', (_req, res) => {
  return res.json(getPollerStatus());
});

router.post('/start', async (_req, res, next) => {
  try {
    const status = await startPoller();
    return res.json({ status: 'started', poller: status });
  } catch (error) {
    return next(error);
  }
});

router.post('/stop', (_req, res) => {
  const status = stopPoller();
  return res.json({ status: 'stopped', poller: status });
});

router.put('/config', validateBody(pollerConfigSchema), (req, res) => {
  const status = updatePollerConfig(req.validatedBody);
  return res.json({ status: 'updated', poller: status });
});

export default router;
