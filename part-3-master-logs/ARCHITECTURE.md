# Part 3 — Centralized Multi-Store Shopify Master Logs Architecture

This document explains the end-to-end production architecture behind the `part-3-master-logs` MVP, answers the Section 3.11 architectural walkthrough questions, and documents Shopify platform constraints (Section 3.10).

---

## 1. System Architecture Diagram

```mermaid
flowchart LR
  S1["Shopify Store A<br/>(mc-affine-assignment.myshopify.com)"] -->|Signed Webhooks + API Poll| GW["Ingestion & Security Gateway<br/>Raw Body + Per-Store HMAC Check"]
  S2["Shopify Store B<br/>(nordic-roast-demo.myshopify.com)"] -->|Signed Webhooks + API Poll| GW
  MW["First-Party Integrations<br/>(Part 2 Express Backend)"] -.->|Optional Correlation Metadata| GW

  GW -->|X-Shopify-Webhook-Id Dedup| NORM["Event Normalizer &amp; PII Redactor"]
  NORM --> ACTOR["Honest Actor Resolver<br/>(Admin / Customer / App / Unknown)"]
  NORM --> DIFF["Before/After Snapshot Diff Engine"]
  DIFF <--> SNAP[("resource_snapshots<br/>Last Known State")]
  ACTOR --> DB[("SQLite / Production Postgres<br/>activity_logs + stores")]
  DIFF --> DB

  DB --> API["Query &amp; Summary REST API<br/>(/api/activities, /api/stores)"]
  API --> UI["Master Audit Dashboard UI<br/>(IST Asia/Kolkata Display, Filters, Diff Viewer)"]
```

---

## 2. Multi-Store Connection & Onboarding Lifecycle

1. A merchant/operator installs our Custom/Public Shopify App on any store and registers the store in `POST /api/stores/connect` (`shopDomain`, `displayName`, `environment`, `apiVersion`, `webhookSecret`).
2. In production, onboarding triggers an `APP_INSTALLED` handler (or Shopify declarative TOML webhook config) that subscribes the store to the configured Shopify webhook topics pointing to `POST /api/webhooks/shopify`.
3. Every incoming webhook is routed by `X-Shopify-Shop-Domain`, verified in constant time (`crypto.timingSafeEqual`) over the **exact raw request bytes** (`express.raw`) against that store's signing secret, and deduplicated via unique constraint `(shop_domain, webhook_id)`.
4. `webhook_secret` and Admin API credentials are stored securely (masked in `GET /api/stores`; KMS/envelope encryption at rest in production).

---

## 3. 10-Category Shopify Event Coverage Matrix

| # | Category | Representative Events | Capture Mechanism | Before/After Diff | Actor Attribution Reality |
|---|----------|------------------------|-------------------|-------------------|---------------------------|
| 1 | **Catalog / Products** | `products/create`, `products/update`, `products/delete` | Webhooks + delta GraphQL poll | Full field diff (`resource_snapshots`) | `Unknown / not supplied` (standard webhooks omit staff identity) |
| 2 | **Collections** | `collections/create`, `collections/update`, `collections/delete` | Webhooks | Field diff for title/handle/rules | `Unknown / not supplied` in standard webhooks |
| 3 | **Inventory** | `inventory_levels/update`, `inventory_items/update` | Webhooks + location poll | Exact quantity delta (`available` before -> after) | `Unknown / not supplied` unless correlated from first-party middleware |
| 4 | **Orders & Drafts** | `orders/create`, `orders/updated`, `orders/cancelled` | Webhooks | Status/total/line-item diffs | Partial: `user_id` (POS/Draft staff), `customer` (web checkout), or `app_id` |
| 5 | **Fulfillments & Shipping** | `fulfillments/create`, `fulfillments/update` | Webhooks | Tracking/status diffs | Partial via `app_id` / fulfillment service |
| 6 | **Customers & Segments** | `customers/create`, `customers/update`, `customers/delete` | Webhooks (PII-minimized) | Non-PII metadata diffs | Usually `customer` (self-serve) or `Unknown` (Admin edit) |
| 7 | **Discounts & Price Rules** | `discounts/create`, `discounts/update`, `discounts/delete` | Webhooks / Admin API poll | Discount rule diffs | `Unknown / not supplied` in standard webhooks |
| 8 | **Online Store Themes & Content** | `themes/publish`, `themes/update`, `pages`, `articles` | Theme webhooks + `events` poll | Limited (theme publish timestamp, page/article title) | Theme file edits lack granular line diffs in webhooks |
| 9 | **Store Settings & Locations** | `locations/create`, `locations/update`, `shop/update` | Webhooks + Admin query | Location/shop setting diffs | `Unknown / not supplied` on non-Plus plans |
| 10 | **Staff & Admin Security Actions** | Staff logins, role/permission changes, API key creation | **Uncapturable on standard plans** | None natively | **Shopify Plus Organization Audit Log API only** (unavailable to standard apps/dev stores) |

---

## 4. Section 3.10 — Platform Limitations & Honest Boundaries

1. **Missing Staff Actor Attribution:** Standard Shopify webhooks (`products/update`, `inventory_levels/update`, `themes/publish`, etc.) do **not** contain which staff user clicked Save in Shopify Admin. Rather than fabricating user emails or guessing, our `actorResolver.js` explicitly sets `actorType: 'unknown'` and `actorName: 'Unknown / not supplied by event source'` with `confidence: 'unavailable'`.
2. **No Native "Before" Snapshot in Webhooks:** Shopify webhooks send only the **current (post-mutation)** payload (`products/update` has no `previous_values`). True Before/After diffs require maintaining a dedicated `resource_snapshots` table updated sequentially on every webhook or initial sync.
3. **At-Least-Once & Out-of-Order Webhook Delivery:** Shopify explicitly documents that webhooks can arrive duplicated or slightly out of order under load. Idempotency (`UNIQUE(shop_domain, webhook_id)`) prevents duplicate audit rows, while production deployments should compare `X-Shopify-Triggered-At` / `updated_at` timestamps before overwriting `resource_snapshots`.
4. **No Native Rollback / Missing Deletions During Outages:** If a webhook subscription silently fails and drops >19 consecutive deliveries, Shopify auto-deletes the subscription. Hence a production hybrid pairs webhooks with periodic GraphQL `events` / `updated_at` reconciliation polling.
5. **Shopify Plus Exclusivity for Security Logs:** Login events, staff permission changes, and app credential rotations are only exposed to Plus/Enterprise audit endpoints, never standard Partner/Custom apps.

---

## 5. Section 3.11 — Architectural Walkthrough Q&A

1. **How would you onboard, authenticate and disconnect multiple Shopify stores securely?**
   - Each store connects independently via Shopify OAuth (or Dev Dashboard `client_credentials` + per-store webhook secret) using `POST /api/stores/connect`, persisting encrypted credentials (KMS envelope encryption at rest in production) scoped by `shop_domain`. On uninstall (`app/uninstalled` webhook) or manual disconnect, tokens/secrets are revoked, ingestion rejects new webhooks with `403`, and historical audit records remain retainable/exportable per data-retention policy.
2. **How do you verify, deduplicate and process webhook deliveries?**
   - Raw request bytes (`express.raw`) are verified via `crypto.timingSafeEqual` against the target store's HMAC-SHA256 secret before JSON parsing (`401` on mismatch). Deduplication uses a unique database index on `(shop_domain, webhook_id)` (`X-Shopify-Webhook-Id`). In production, verified raw events return `200 OK` immediately after enqueueing to SQS/Kafka/BullMQ so downstream workers never risk Shopify's 5-second webhook timeout.
3. **How will the system handle events that arrive late or out of order?**
   - Both `occurred_at_utc` (from `X-Shopify-Triggered-At` / payload `updated_at`) and `received_at_utc` are stored separately so delivery lag is always measurable. For snapshot diffing in production, workers compare `occurred_at_utc` against `resource_snapshots.updated_at_utc`: stale out-of-order events are still logged to `activity_logs` with a `stale_out_of_order` diff note without overwriting a newer snapshot, and periodic GraphQL `updated_at >= watermark` reconciliation catches missed deliveries.
4. **How will you identify the actor when a webhook does not include a user identity?**
   - Honest multi-tier attribution in [actorResolver.js](src/services/actorResolver.js): `verified` when Shopify supplies an explicit identity (e.g., `order.user_id` on POS/Draft orders), `inferred` for checkout `customer`, `order.app_id`, or first-party middleware correlation headers (e.g., `Part-2 API Service`), and explicitly `Unknown / not supplied by event source` (`confidence: unavailable`) whenever Shopify omits staff identity—never guessing store owner. Additional enrichment can query Shopify's Admin `events` GraphQL endpoint where permitted, recognizing collaborator/staff attribution limits outside Shopify Plus Organization Audit Logs.
5. **How will you capture theme code changes made through Git/CI versus Shopify Admin?**
   - Separate event sources are required cleanly: **Git/CI deployments** emit GitHub Actions / GitLab / Shopify CLI pipeline webhooks containing `commit_sha`, `author`, `branch`, `changed_files`, and target `theme_id`; **Shopify Admin / Theme Editor changes** only expose coarse theme/asset webhooks or polling (`themes/publish`, `themes/update`) and do not provide per-setting live diffs natively, so polling asset checksums or treating Admin edits as `source: shopify_theme_admin` without fabricating line-level diffs keeps the audit trail truthful.
6. **How would you scale ingestion and querying as the number of stores and events grows?**
   - Move from SQLite to partitioned **PostgreSQL / TimescaleDB** partitioned monthly by `occurred_at_utc` with composite indexes `(store_id, occurred_at_utc DESC)` and keyset cursor pagination instead of `OFFSET`. Partition async queue consumers by `(store_id, resource_id)` so concurrent updates to the same product never race on `resource_snapshots`, and offload cold logs >90 days to S3/Parquet.
7. **What data should be retained, for how long, and who should be allowed to access it?**
   - Store operational audit logs (`activity_logs`) with PII stripped at ingestion via `sanitizeRawPayload()` (no customer emails, phone numbers, or street addresses) for 90–365 days online + 1–7 years archived depending on compliance tier. Access is protected by RBAC + strict tenant/store-level authorization (`user_store_memberships`) so operators only query stores they are permitted to manage, and `webhook_secret` / OAuth tokens are never exposed to the frontend or logs.

