import express from 'express';
import http from 'node:http';
import { env } from './config/env.js';
import { initDatabase, closeDatabase } from './db/connection.js';
import { seedDatabase } from './db/seed.js';
import { createApp } from './app.js';
import { initSocketServer, closeSocketServer } from './ws/socketServer.js';
import { startNodeMonitor, stopNodeMonitor } from './services/nodeMonitorService.js';
import { startSimulator, stopSimulator } from './services/simulatorService.js';
import { startPoller, stopPoller } from './services/hardwarePollerService.js';

async function bootstrap() {
  const db = await initDatabase();
  await seedDatabase(db);

  const app = createApp();
  const server = http.createServer(app);

  initSocketServer(server);
  startNodeMonitor(5000);

  if (env.enableHardwarePoller) {
    await startPoller();
  }

  if (env.enableSimulator) {
    await startSimulator(3000);
  }

  server.listen(env.port, () => {
    console.log(`HydroSense server listening on http://localhost:${env.port}`);
  });

  let isShuttingDown = false;
  const shutdown = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    stopPoller();
    stopNodeMonitor();
    stopSimulator();
    await closeSocketServer();
    await new Promise((resolve) => server.close(resolve));
    await closeDatabase();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

let serverlessReadyPromise = null;

function ensureServerlessInitialized() {
  if (!serverlessReadyPromise) {
    serverlessReadyPromise = (async () => {
      const db = await initDatabase();
      await seedDatabase(db);
    })().catch((err) => {
      serverlessReadyPromise = null;
      throw err;
    });
  }
  return serverlessReadyPromise;
}

const serverlessApp = express();

serverlessApp.use(async (_req, res, next) => {
  try {
    await ensureServerlessInitialized();
    next();
  } catch (error) {
    res.status(500).json({
      error: error && error.message ? error.message : 'Server initialization failed',
    });
  }
});

serverlessApp.use(createApp());

if (!env.isVercel) {
  bootstrap().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

export default serverlessApp;
