# Part 3 — Centralized Multi-Store Shopify Master Activity & Audit Logs (MVP)

Multi-store Shopify audit logging prototype built with Node.js (`v22+`), Express, and native `node:sqlite`, featuring raw-body per-store HMAC verification, webhook idempotency, honest actor attribution, snapshot-based Before/After diffs, **IST (`Asia/Kolkata`)** display timestamps, and an interactive audit dashboard UI.

---

## 1. Quick Start

```bash
cd part-3-master-logs
npm install
npm run seed    # Seeds 2 stores + 6 realistic HMAC-signed Shopify events
npm test        # Runs automated unit & integration tests
npm start       # Starts server & Dashboard UI on http://localhost:3002
```

Open **`http://localhost:3002`** in your browser to explore the Master Audit Dashboard UI (screenshot saved in [dashboard-overview.jpg](docs/screenshots/dashboard-overview.jpg)).

---

## 2. Configuration

Copy `.env.example` to `.env` if you want to customize runtime settings:

```env
PORT=3002
NODE_ENV=development
DB_PATH=./db/master_logs.sqlite
DISPLAY_TIMEZONE=Asia/Kolkata
DEFAULT_SHOPIFY_API_VERSION=2026-10
```

---

## 3. API Endpoints

- **`GET /health`** — Readiness check reporting connected store count and total logged events.
- **`POST /api/stores/connect`** — Registers or updates a Shopify store (`shopDomain`, `displayName`, `environment`, `apiVersion`, `webhookSecret`, `scopes`).
- **`GET /api/stores`** — Lists connected stores with masked `secretConfigured: true` (never returns secrets) and IST timestamps.
- **`POST /api/webhooks/shopify`** — Multi-store raw-body ingestion endpoint supporting `products/create`, `products/update`, `inventory_levels/update`, and `orders/create` (plus generic fallback):
  - Looks up store by `X-Shopify-Shop-Domain`
  - Verifies `X-Shopify-Hmac-Sha256` against raw request bytes
  - Enforces `(shop_domain, webhook_id)` uniqueness idempotency
  - Resolves honest actor attribution (`Unknown / not supplied by event source` when omitted)
  - Computes field-level Before/After diffs via `resource_snapshots`
- **`GET /api/activities`** — Filterable timeline (`storeId`, `shopDomain`, `category`, `topic`, `actorType`, `diffStatus`, `search`, `limit`, `offset`).
- **`GET /api/activities/summary`** — Aggregated KPI metrics by store, category, topic, and actor attribution status.
- **`GET /api/activities/:id`** — Detailed single-event record including `diffs`, `actor` explanation note, and PII-sanitized `rawPayload`.

---

## 4. Architecture & Platform Limitations

See [ARCHITECTURE.md](ARCHITECTURE.md) for:
- Mermaid data-flow diagram
- 10-category Shopify event coverage matrix
- Known Shopify platform limitations (Section 3.10)
- Complete Section 3.11 architectural walkthrough Q&A

