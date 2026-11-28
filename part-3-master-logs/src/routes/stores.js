import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { formatIstTimestamp } from '../utils/time.js';

const connectStoreSchema = z.object({
  shopDomain: z
    .string()
    .trim()
    .transform((val) => val.replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase())
    .pipe(
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/, 'shopDomain must be a valid *.myshopify.com hostname')
    ),
  displayName: z.string().trim().min(1).max(120).optional(),
  environment: z.enum(['development', 'staging', 'production']).default('production'),
  apiVersion: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/)
    .default('2026-10'),
  webhookSecret: z.string().trim().min(8, 'webhookSecret must be at least 8 characters'),
  scopes: z
    .union([
      z.string(),
      z.array(z.string().trim().min(1)),
    ])
    .optional(),
});

function formatStoreRow(row) {
  return {
    id: row.id,
    shopDomain: row.shop_domain,
    displayName: row.display_name,
    environment: row.environment,
    apiVersion: row.api_version,
    secretConfigured: Boolean(row.webhook_secret),
    scopes: row.scopes ? row.scopes.split(',').map((s) => s.trim()).filter(Boolean) : [],
    status: row.status,
    eventCount: Number(row.event_count ?? 0),
    lastEventAtUtc: row.last_event_at || null,
    lastEventAtIst: row.last_event_at ? formatIstTimestamp(row.last_event_at) : null,
    createdAtUtc: row.created_at,
    updatedAtUtc: row.updated_at,
  };
}

/**
 * Registers multi-store onboarding and listing endpoints.
 */
export function createStoresRouter({ db }) {
  const router = express.Router();

  router.get('/', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT s.*, COUNT(a.id) AS event_count
         FROM stores s
         LEFT JOIN activity_logs a ON a.store_id = s.id
         GROUP BY s.id
         ORDER BY s.created_at DESC`
      )
      .all();

    res.json({
      data: rows.map(formatStoreRow),
      meta: { total: rows.length },
    });
  });

  router.post('/connect', (req, res, next) => {
    try {
      const body = connectStoreSchema.parse(req.body);
      const now = new Date().toISOString();
      const scopesCsv = Array.isArray(body.scopes)
        ? body.scopes.join(',')
        : (body.scopes || 'read_products,read_inventory,read_orders');
      const displayName = body.displayName || body.shopDomain.replace('.myshopify.com', '');

      const existing = db
        .prepare('SELECT * FROM stores WHERE shop_domain = ?')
        .get(body.shopDomain);

      if (existing) {
        db.prepare(
          `UPDATE stores
           SET display_name = ?, environment = ?, api_version = ?, webhook_secret = ?, scopes = ?, status = 'active', updated_at = ?
           WHERE id = ?`
        ).run(
          displayName,
          body.environment,
          body.apiVersion,
          body.webhookSecret,
          scopesCsv,
          now,
          existing.id
        );

        const updated = db
          .prepare(
            `SELECT s.*, COUNT(a.id) AS event_count
             FROM stores s
             LEFT JOIN activity_logs a ON a.store_id = s.id
             WHERE s.id = ?
             GROUP BY s.id`
          )
          .get(existing.id);

        return res.status(200).json({
          status: 'updated',
          data: formatStoreRow(updated),
        });
      }

      const id = crypto.randomUUID();
      db.prepare(
        `INSERT INTO stores (id, shop_domain, display_name, environment, api_version, webhook_secret, scopes, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
      ).run(
        id,
        body.shopDomain,
        displayName,
        body.environment,
        body.apiVersion,
        body.webhookSecret,
        scopesCsv,
        now,
        now
      );

      const created = db
        .prepare('SELECT s.*, 0 AS event_count FROM stores s WHERE s.id = ?')
        .get(id);

      return res.status(201).json({
        status: 'connected',
        data: formatStoreRow(created),
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

