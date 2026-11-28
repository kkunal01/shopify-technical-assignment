import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { loadEnv } from './config/env.js';
import { createDatabase } from './db/database.js';
import { attachRequestId, errorHandler } from './middleware/errorHandler.js';
import { createStoresRouter } from './routes/stores.js';
import { createWebhooksRouter } from './routes/webhooks.js';
import { createActivitiesRouter } from './routes/activities.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

/**
 * Builds the Part 3 centralized audit log server with injectable SQLite DB.
 */
export function createApp({ config = loadEnv(), db = createDatabase(config.dbPath) } = {}) {
  const app = express();

  app.use(attachRequestId);

  // Mount raw-body Shopify webhook route BEFORE express.json().
  app.use('/api/webhooks', createWebhooksRouter({ db }));

  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(PUBLIC_DIR));

  app.get('/health', (_req, res) => {
    const storeCount = db.prepare('SELECT COUNT(*) AS count FROM stores').get()?.count ?? 0;
    const eventCount = db.prepare('SELECT COUNT(*) AS count FROM activity_logs').get()?.count ?? 0;
    res.json({
      status: 'ok',
      service: 'part-3-master-logs',
      timezone: config.displayTimezone,
      storesConnected: Number(storeCount),
      eventsStored: Number(eventCount),
      timestampUtc: new Date().toISOString(),
    });
  });

  app.use('/api/stores', createStoresRouter({ db }));
  app.use('/api/activities', createActivitiesRouter({ db }));

  app.use('/api', (req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: `API route ${req.method} ${req.originalUrl} was not found`,
        requestId: req.requestId,
      },
    });
  });

  app.use(errorHandler);
  return { app, db };
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const config = loadEnv();
  const { app } = createApp({ config });
  app.listen(config.port, () => {
    console.log(
      `Part 3 Master Audit Logs listening on http://localhost:${config.port} (DB: ${config.dbPath}, TZ: ${config.displayTimezone})`
    );
  });
}

