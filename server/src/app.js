import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import { getDb, getDatabaseEngine } from './db/connection.js';
import { getConnectedClientCount } from './ws/socketServer.js';
import { getSimulatorStatus } from './services/simulatorService.js';
import { getPollerStatus } from './services/hardwarePollerService.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import telemetryRoutes from './routes/telemetryRoutes.js';
import overviewRoutes from './routes/overviewRoutes.js';
import nodeRoutes from './routes/nodeRoutes.js';
import analyticsRoutes from './routes/analyticsRoutes.js';
import alertRoutes, { thresholdRouter } from './routes/alertRoutes.js';
import architectureRoutes from './routes/architectureRoutes.js';
import simulatorRoutes from './routes/simulatorRoutes.js';
import pollerRoutes from './routes/pollerRoutes.js';

export function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '512kb' }));
  app.use(express.static(env.clientDir));

  app.get('/api/v1/health', async (_req, res) => {
    let dbConnected = false;
    try {
      const db = await getDb();
      await db.get('SELECT 1 AS ok');
      dbConnected = true;
    } catch (_err) {
      dbConnected = false;
    }

    return res.json({
      status: dbConnected ? 'ok' : 'degraded',
      uptime_sec: Number(process.uptime().toFixed(2)),
      database: {
        connected: dbConnected,
        engine: getDatabaseEngine(),
        ephemeral: env.isVercel,
      },
      websocket_clients: getConnectedClientCount(),
      simulator: getSimulatorStatus(),
      poller: getPollerStatus(),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/v1/telemetry', telemetryRoutes);
  app.use('/api/v1/overview', overviewRoutes);
  app.use('/api/v1/nodes', nodeRoutes);
  app.use('/api/v1/analytics', analyticsRoutes);
  app.use('/api/v1/alerts', alertRoutes);
  app.use('/api/v1/thresholds', thresholdRouter);
  app.use('/api/v1/architecture', architectureRoutes);
  app.use('/api/v1/simulator', simulatorRoutes);
  app.use('/api/v1/poller', pollerRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
