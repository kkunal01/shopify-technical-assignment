import crypto from 'node:crypto';
import express from 'express';
import { AppError } from '../middleware/errorHandler.js';
import { verifyShopifyHmac } from '../utils/hmac.js';
import { formatIstTimestamp } from '../utils/time.js';
import { resolveActor } from '../services/actorResolver.js';
import { computeSnapshotDiff } from '../services/snapshotDiff.js';
import { normalizeShopifyEvent, sanitizeRawPayload } from '../services/eventNormalizer.js';

/**
 * Ingests, verifies, deduplicates, diffs, and stores multi-store Shopify webhooks.
 */
export function ingestShopifyWebhook({ db, rawBodyBuffer, headers }) {
  const shopDomainRaw = headers['x-shopify-shop-domain'];
  const hmacHeader = headers['x-shopify-hmac-sha256'];
  const topic = headers['x-shopify-topic'] || 'unknown';
  const webhookId = headers['x-shopify-webhook-id'] || null;
  const apiVersion = headers['x-shopify-api-version'] || null;
  const triggeredAt = headers['x-shopify-triggered-at'] || null;

  if (!shopDomainRaw) {
    throw new AppError(400, 'MISSING_SHOP_DOMAIN', 'Missing X-Shopify-Shop-Domain header.');
  }

  const shopDomain = String(shopDomainRaw).trim().toLowerCase();
  const store = db.prepare('SELECT * FROM stores WHERE shop_domain = ?').get(shopDomain);
  if (!store) {
    throw new AppError(
      404,
      'STORE_NOT_REGISTERED',
      `Store "${shopDomain}" is not connected. Register it via POST /api/stores/connect first.`
    );
  }
  if (store.status !== 'active') {
    throw new AppError(403, 'STORE_PAUSED', `Store "${shopDomain}" ingestion is currently paused.`);
  }

  if (!hmacHeader) {
    throw new AppError(401, 'MISSING_WEBHOOK_SIGNATURE', 'Missing X-Shopify-Hmac-Sha256 header.');
  }
  if (!verifyShopifyHmac(rawBodyBuffer, hmacHeader, store.webhook_secret)) {
    throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid X-Shopify-Hmac-Sha256 webhook signature.');
  }

  let payload;
  try {
    payload = JSON.parse(rawBodyBuffer.toString('utf8'));
  } catch {
    throw new AppError(400, 'INVALID_WEBHOOK_PAYLOAD', 'Webhook body must be valid UTF-8 JSON.');
  }

  if (webhookId) {
    const existing = db
      .prepare('SELECT id FROM activity_logs WHERE shop_domain = ? AND webhook_id = ?')
      .get(shopDomain, webhookId);
    if (existing) {
      return {
        status: 'duplicate_ignored',
        webhookId,
        activityId: existing.id,
        shopDomain,
        topic,
      };
    }
  }

  const normalized = normalizeShopifyEvent({
    topic,
    payload,
    triggeredAtHeader: triggeredAt,
  });
  const actor = resolveActor({
    topic: normalized.eventTopic,
    payload,
    headers,
  });

  const receivedAtUtc = new Date().toISOString();
  const occurredAtIst = formatIstTimestamp(normalized.occurredAtUtc);
  const receivedAtIst = formatIstTimestamp(receivedAtUtc);
  const safeRawPayload = sanitizeRawPayload(payload);

  const activityId = crypto.randomUUID();
  let diffs = null;
  let diffStatus = 'unavailable';

  db.exec('BEGIN IMMEDIATE');
  try {
    if (normalized.resourceId && normalized.snapshot) {
      const priorRow = db
        .prepare(
          `SELECT snapshot_json FROM resource_snapshots
           WHERE store_id = ? AND resource_type = ? AND resource_id = ?`
        )
        .get(store.id, normalized.resourceType, normalized.resourceId);

      if (priorRow) {
        const beforeSnapshot = JSON.parse(priorRow.snapshot_json);
        diffs = computeSnapshotDiff(beforeSnapshot, normalized.snapshot);
        diffStatus = diffs.length > 0 ? 'computed' : 'no_changes';
      } else {
        diffs = [];
        diffStatus = 'initial_snapshot';
      }

      db.prepare(
        `INSERT INTO resource_snapshots (store_id, resource_type, resource_id, snapshot_json, updated_at_utc)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(store_id, resource_type, resource_id)
         DO UPDATE SET snapshot_json = excluded.snapshot_json, updated_at_utc = excluded.updated_at_utc`
      ).run(
        store.id,
        normalized.resourceType,
        normalized.resourceId,
        JSON.stringify(normalized.snapshot),
        normalized.occurredAtUtc
      );
    }

    const summary =
      diffStatus === 'computed' && diffs.length > 0
        ? `${normalized.summary} (${diffs.length} field change${diffs.length === 1 ? '' : 's'})`
        : normalized.summary;

    const metadata = {
      storeDisplayName: store.display_name,
      environment: store.environment,
      apiVersion: apiVersion || store.api_version,
      webhookId,
    };

    db.prepare(
      `INSERT INTO activity_logs (
        id, store_id, shop_domain, webhook_id, event_topic, category, action,
        resource_type, resource_id, resource_title,
        actor_type, actor_name, actor_id, actor_attribution_confidence, actor_attribution_note,
        occurred_at_utc, received_at_utc, occurred_at_ist, received_at_ist,
        summary, diff_json, diff_status, raw_payload_json, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      activityId,
      store.id,
      shopDomain,
      webhookId,
      normalized.eventTopic,
      normalized.category,
      normalized.action,
      normalized.resourceType,
      normalized.resourceId,
      normalized.resourceTitle,
      actor.actorType,
      actor.actorName,
      actor.actorId,
      actor.confidence,
      actor.note,
      normalized.occurredAtUtc,
      receivedAtUtc,
      occurredAtIst,
      receivedAtIst,
      summary,
      diffs !== null ? JSON.stringify(diffs) : null,
      diffStatus,
      JSON.stringify(safeRawPayload),
      JSON.stringify(metadata)
    );

    db.prepare('UPDATE stores SET last_event_at = ?, updated_at = ? WHERE id = ?').run(
      normalized.occurredAtUtc,
      receivedAtUtc,
      store.id
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    status: 'recorded',
    activityId,
    storeId: store.id,
    shopDomain,
    topic: normalized.eventTopic,
    diffStatus,
    diffCount: diffs?.length ?? 0,
    actorType: actor.actorType,
    actorName: actor.actorName,
    occurredAtIst,
  };
}

/**
 * Registers multi-store raw-body webhook ingestion route.
 */
export function createWebhooksRouter({ db }) {
  const router = express.Router();

  router.post(
    '/shopify',
    express.raw({ type: 'application/json', limit: '2mb' }),
    (req, res, next) => {
      try {
        const rawBodyBuffer = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(typeof req.body === 'string' ? req.body : '', 'utf8');

        const lowerHeaders = Object.fromEntries(
          Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : v])
        );

        const result = ingestShopifyWebhook({
          db,
          rawBodyBuffer,
          headers: lowerHeaders,
        });

        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

