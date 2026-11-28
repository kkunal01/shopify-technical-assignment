import express from 'express';
import { pathToFileURL } from 'node:url';
import { loadEnv } from './config/env.js';
import { attachRequestId, errorHandler } from './middleware/errorHandler.js';
import { createShopifyGraphQLClient } from './shopify/graphqlClient.js';
import { createProductsRouter } from './routes/products.js';
import { createWebhooksRouter } from './routes/webhooks.js';
import { createIdempotencyStore } from './webhooks/idempotencyStore.js';

/**
 * Builds the Express application with injectable dependencies for testing.
 */
export function createApp({
  config = loadEnv(),
  shopifyClient,
  webhookIdempotencyStore = createIdempotencyStore(),
} = {}) {
  const app = express();
  const client = shopifyClient || createShopifyGraphQLClient(config);

  app.use(attachRequestId);

  // Mount webhooks BEFORE express.json() so HMAC verification reads exact raw bytes.
  app.use(
    '/api/webhooks',
    createWebhooksRouter({ config, idempotencyStore: webhookIdempotencyStore })
  );

  app.use(express.json({ limit: '1mb' }));

  app.get('/', (_req, res) => {
    res.json({
      service: 'part-2-backend',
      status: 'running',
      endpoints: [
        '/health',
        '/api/products',
        '/api/products/:id',
        '/api/webhooks/products-update',
        '/api/webhooks/events',
      ],
    });
  });

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'part-2-backend',
      storeDomain: config.shopifyStoreDomain || null,
      apiVersion: config.shopifyApiVersion,
      authMode: config.authMode,
      webhookSecretConfigured: Boolean(config.shopifyWebhookSecret),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/products', createProductsRouter({ shopifyClient: client, config }));

  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: `Route ${req.method} ${req.originalUrl} was not found`,
        requestId: req.requestId,
      },
    });
  });

  app.use(errorHandler);
  return app;
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const config = loadEnv();
  const app = createApp({ config });
  app.listen(config.port, () => {
    console.log(
      `Part 2 Shopify backend listening on http://localhost:${config.port} (store: ${config.shopifyStoreDomain || 'unconfigured'}, API: ${config.shopifyApiVersion}, auth: ${config.authMode})`
    );
  });
}
