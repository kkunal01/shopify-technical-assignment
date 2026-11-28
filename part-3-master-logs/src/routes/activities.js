import express from 'express';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';
import { formatIstTimestamp } from '../utils/time.js';

const listActivitiesQuerySchema = z.object({
  storeId: z.string().trim().min(1).optional(),
  shopDomain: z.string().trim().min(1).optional(),
  topic: z.string().trim().min(1).optional(),
  category: z.string().trim().min(1).optional(),
  actorType: z.string().trim().min(1).optional(),
  diffStatus: z.string().trim().min(1).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

function formatActivityRow(row, { includePayloads = false } = {}) {
  const diffs = row.diff_json ? JSON.parse(row.diff_json) : null;
  const metadata = row.metadata_json ? JSON.parse(row.metadata_json) : null;

  const base = {
    id: row.id,
    storeId: row.store_id,
    shopDomain: row.shop_domain,
    storeDisplayName: row.store_display_name || row.shop_domain,
    environment: row.store_environment || metadata?.environment || 'production',
    webhookId: row.webhook_id,
    eventTopic: row.event_topic,
    category: row.category,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    resourceTitle: row.resource_title,
    actor: {
      type: row.actor_type,
      name: row.actor_name,
      id: row.actor_id,
      confidence: row.actor_attribution_confidence,
      note: row.actor_attribution_note,
    },
    occurredAtUtc: row.occurred_at_utc,
    receivedAtUtc: row.received_at_utc,
    occurredAtIst: row.occurred_at_ist,
    receivedAtIst: row.received_at_ist,
    summary: row.summary,
    diffStatus: row.diff_status,
    diffCount: Array.isArray(diffs) ? diffs.length : 0,
    diffs,
  };

  if (includePayloads) {
    base.metadata = metadata;
    base.rawPayload = row.raw_payload_json ? JSON.parse(row.raw_payload_json) : null;
  }

  return base;
}

/**
 * Registers audit log query, summary KPI, and single-event detail endpoints.
 */
export function createActivitiesRouter({ db }) {
  const router = express.Router();

  router.get('/summary', (_req, res) => {
    const totals = db
      .prepare(
        `SELECT
           COUNT(*) AS total_events,
           COUNT(DISTINCT store_id) AS active_stores_with_events,
           SUM(CASE WHEN actor_type = 'unknown' THEN 1 ELSE 0 END) AS unknown_actor_events,
           SUM(CASE WHEN diff_status = 'computed' THEN 1 ELSE 0 END) AS diff_computed_events,
           MAX(occurred_at_utc) AS latest_event_utc
         FROM activity_logs`
      )
      .get();

    const storeCountRow = db.prepare('SELECT COUNT(*) AS connected_stores FROM stores').get();

    const byStore = db
      .prepare(
        `SELECT s.id AS store_id, s.shop_domain, s.display_name, s.environment, COUNT(a.id) AS count
         FROM stores s
         LEFT JOIN activity_logs a ON a.store_id = s.id
         GROUP BY s.id
         ORDER BY count DESC, s.display_name ASC`
      )
      .all();

    const byCategory = db
      .prepare('SELECT category, COUNT(*) AS count FROM activity_logs GROUP BY category ORDER BY count DESC')
      .all();

    const byTopic = db
      .prepare('SELECT event_topic AS topic, COUNT(*) AS count FROM activity_logs GROUP BY event_topic ORDER BY count DESC')
      .all();

    const byActorType = db
      .prepare('SELECT actor_type AS actorType, COUNT(*) AS count FROM activity_logs GROUP BY actor_type ORDER BY count DESC')
      .all();

    res.json({
      data: {
        totalEvents: Number(totals?.total_events ?? 0),
        connectedStores: Number(storeCountRow?.connected_stores ?? 0),
        activeStoresWithEvents: Number(totals?.active_stores_with_events ?? 0),
        unknownActorEvents: Number(totals?.unknown_actor_events ?? 0),
        diffComputedEvents: Number(totals?.diff_computed_events ?? 0),
        latestEventUtc: totals?.latest_event_utc || null,
        latestEventIst: totals?.latest_event_utc
          ? formatIstTimestamp(totals.latest_event_utc)
          : null,
        timezone: 'Asia/Kolkata (IST)',
        byStore,
        byCategory,
        byTopic,
        byActorType,
      },
    });
  });

  router.get('/', (req, res, next) => {
    try {
      const filters = listActivitiesQuerySchema.parse(req.query);
      const clauses = [];
      const params = [];

      if (filters.storeId) {
        clauses.push('a.store_id = ?');
        params.push(filters.storeId);
      }
      if (filters.shopDomain) {
        clauses.push('a.shop_domain = ?');
        params.push(filters.shopDomain.toLowerCase());
      }
      if (filters.topic) {
        clauses.push('a.event_topic = ?');
        params.push(filters.topic.toLowerCase());
      }
      if (filters.category) {
        clauses.push('a.category = ?');
        params.push(filters.category.toLowerCase());
      }
      if (filters.actorType) {
        clauses.push('a.actor_type = ?');
        params.push(filters.actorType.toLowerCase());
      }
      if (filters.diffStatus) {
        clauses.push('a.diff_status = ?');
        params.push(filters.diffStatus.toLowerCase());
      }
      if (filters.search) {
        const term = `%${filters.search}%`;
        clauses.push(
          '(a.summary LIKE ? OR a.resource_title LIKE ? OR a.resource_id LIKE ? OR a.actor_name LIKE ?)'
        );
        params.push(term, term, term, term);
      }

      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const totalRow = db
        .prepare(`SELECT COUNT(*) AS total FROM activity_logs a ${whereSql}`)
        .get(...params);

      const rows = db
        .prepare(
          `SELECT a.*, s.display_name AS store_display_name, s.environment AS store_environment
           FROM activity_logs a
           JOIN stores s ON s.id = a.store_id
           ${whereSql}
           ORDER BY a.occurred_at_utc DESC, a.received_at_utc DESC
           LIMIT ? OFFSET ?`
        )
        .all(...params, filters.limit, filters.offset);

      res.json({
        data: rows.map((r) => formatActivityRow(r)),
        pagination: {
          limit: filters.limit,
          offset: filters.offset,
          total: Number(totalRow?.total ?? 0),
          hasMore: filters.offset + rows.length < Number(totalRow?.total ?? 0),
        },
        timezone: 'Asia/Kolkata (IST)',
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', (req, res, next) => {
    try {
      const row = db
        .prepare(
          `SELECT a.*, s.display_name AS store_display_name, s.environment AS store_environment
           FROM activity_logs a
           JOIN stores s ON s.id = a.store_id
           WHERE a.id = ?`
        )
        .get(req.params.id);

      if (!row) {
        throw new AppError(404, 'ACTIVITY_NOT_FOUND', `Activity event "${req.params.id}" was not found.`);
      }

      res.json({
        data: formatActivityRow(row, { includePayloads: true }),
        timezone: 'Asia/Kolkata (IST)',
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

