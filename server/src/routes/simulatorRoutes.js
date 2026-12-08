import { Router } from 'express';
import {
  getSimulatorStatus,
  startSimulator,
  stopSimulator,
  injectSpike,
} from '../services/simulatorService.js';
import { validateBody, simulatorSpikeSchema } from '../middleware/validate.js';

const router = Router();

router.get('/status', (_req, res) => {
  return res.json(getSimulatorStatus());
});

router.post('/start', async (_req, res, next) => {
  try {
    const status = await startSimulator(3000);
    return res.json({ status: 'started', simulator: status });
  } catch (error) {
    return next(error);
  }
});

router.post('/stop', (_req, res) => {
  const status = stopSimulator();
  return res.json({ status: 'stopped', simulator: status });
});

router.post(
  '/spike',
  validateBody(simulatorSpikeSchema),
  async (req, res, next) => {
    try {
      const result = await injectSpike(req.validatedBody);
      return res.status(201).json(result);
    } catch (error) {
      return next(error);
    }
  }
);

export default router;
