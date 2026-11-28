import express from 'express';
import { AppError } from '../middleware/errorHandler.js';
import { verifyShopifyHmac } from '../webhooks/hmac.js';
import { createIdempotencyStore } from '../webhooks/idempotencyStore.js';

/**
 * Registers raw-body Shopify webhook endpoints and delivery inspection route.
 * Must be mounted BEFORE global express.json() so signature verification uses exact raw bytes.
 */
export function createWebhooksRouter({ config, idempotencyStore = createIdempotencyStore() }) {
  const router = express.Router();

  router.get('/events', (_req, res) => {
    res.json({
      data: idempotencyStore.listEvents(),
      meta: {
        processedCount: idempotencyStore.size(),
      },
    });
  });

  router.post(
    '/products-update',
    express.raw({ type: 'application/json', limit: '2mb' }),
    (req, res, next) => {
      try {
        if (!config.shopifyWebhookSecret) {
          throw new AppError(
            503,
            'WEBHOOK_SECRET_NOT_CONFIGURED',
            'SHOPIFY_WEBHOOK_SECRET must be configured in .env to verify Shopify webhooks.'
          );
        }

        const hmacHeader = req.get('X-Shopify-Hmac-Sha256');
        if (!hmacHeader) {
          throw new AppError(
            401,
            'MISSING_WEBHOOK_SIGNATURE',
            'Missing X-Shopify-Hmac-Sha256 header.'
          );
        }

        const rawBody = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(typeof req.body === 'string' ? req.body : '', 'utf8');

        if (!verifyShopifyHmac(rawBody, hmacHeader, config.shopifyWebhookSecret)) {
          throw new AppError(
            401,
            'INVALID_WEBHOOK_SIGNATURE',
            'Invalid X-Shopify-Hmac-Sha256 webhook signature.'
          );
        }

        let payload;
        try {
          payload = JSON.parse(rawBody.toString('utf8'));
        } catch {
          throw new AppError(
            400,
            'INVALID_WEBHOOK_PAYLOAD',
            'Webhook body must be valid UTF-8 JSON.'
          );
        }

        const webhookId = req.get('X-Shopify-Webhook-Id') || null;
        const topic = req.get('X-Shopify-Topic') || 'products/update';
        const shopDomain = req.get('X-Shopify-Shop-Domain') || config.shopifyStoreDomain || 'unknown';
        const apiVersion = req.get('X-Shopify-API-Version') || config.shopifyApiVersion;

        if (webhookId && idempotencyStore.has(webhookId)) {
          return res.status(200).json({
            status: 'duplicate_ignored',
            webhookId,
            topic,
            shopDomain,
          });
        }

        const summary = {
          webhookId,
          topic,
          shopDomain,
          apiVersion,
          productId: payload?.admin_graphql_api_id || (payload?.id ? `gid://shopify/Product/${payload.id}` : null),
          legacyProductId: payload?.id ?? null,
          title: payload?.title ?? null,
          handle: payload?.handle ?? null,
          status: payload?.status ?? null,
          variantCount: Array.isArray(payload?.variants) ? payload.variants.length : 0,
          updatedAt: payload?.updated_at ?? null,
          receivedAt: new Date().toISOString(),
        };

        idempotencyStore.record(webhookId, summary);
        console.log(
          `[webhook] verified ${topic} from ${shopDomain} (webhookId=${webhookId || 'none'}, product=${summary.productId || 'unknown'})`
        );

        return res.status(200).json({
          status: 'processed',
          event: summary,
        });
      } catch (err) {
        return next(err);
      }
    }
  );

  return router;
}

