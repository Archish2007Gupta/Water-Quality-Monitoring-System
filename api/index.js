import express from 'express';
import { initDatabase } from '../server/src/db/connection.js';
import { seedDatabase } from '../server/src/db/seed.js';
import { createApp } from '../server/src/app.js';

let readyPromise = null;

function ensureInitialized() {
  if (!readyPromise) {
    readyPromise = (async () => {
      const db = await initDatabase();
      await seedDatabase(db);
    })().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

const app = express();

app.use(async (_req, res, next) => {
  try {
    await ensureInitialized();
    next();
  } catch (error) {
    res.status(500).json({
      error: error && error.message ? error.message : 'Server initialization failed',
    });
  }
});

app.use(createApp());

export default app;
