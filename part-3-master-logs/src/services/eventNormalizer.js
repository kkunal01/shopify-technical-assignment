import { toUtcIso } from '../utils/time.js';

function normalizeProductSnapshot(payload) {
  const variants = Array.isArray(payload?.variants)
    ? payload.variants.map((v) => ({
        id: v.id ? String(v.id) : null,
        title: v.title || 'Default Title',
        sku: v.sku || null,
        price: v.price !== undefined && v.price !== null ? String(v.price) : null,
        compareAtPrice: v.compare_at_price ?? null,
        inventoryQuantity: v.inventory_quantity ?? null,
      }))
    : [];

  return {
    title: payload?.title ?? null,
    handle: payload?.handle ?? null,
    status: payload?.status ? String(payload.status).toUpperCase() : null,
    vendor: payload?.vendor || null,
    productType: payload?.product_type || null,
    tags: typeof payload?.tags === 'string'
      ? payload.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .sort()
      : Array.isArray(payload?.tags)
        ? [...payload.tags].sort()
        : [],
    variants: Object.fromEntries(
      variants.map((v, idx) => [v.sku || v.id || `variant_${idx}`, {
        title: v.title,
        price: v.price,
        compareAtPrice: v.compareAtPrice,
        inventoryQuantity: v.inventoryQuantity,
      }])
    ),
  };
}

function normalizeInventorySnapshot(payload) {
  return {
    inventoryItemId: payload?.inventory_item_id ? String(payload.inventory_item_id) : null,
    locationId: payload?.location_id ? String(payload.location_id) : null,
    available: payload?.available ?? null,
  };
}

function normalizeOrderSnapshot(payload) {
  return {
    name: payload?.name || (payload?.order_number ? `#${payload.order_number}` : null),
    financialStatus: payload?.financial_status || null,
    fulfillmentStatus: payload?.fulfillment_status || 'unfulfilled',
    totalPrice: payload?.total_price !== undefined ? String(payload.total_price) : null,
    currency: payload?.currency || null,
    lineItemCount: Array.isArray(payload?.line_items) ? payload.line_items.length : 0,
    cancelledAt: payload?.cancelled_at || null,
  };
}

/**
 * Redacts common customer PII fields before storing raw payloads for audit browsing.
 */
export function sanitizeRawPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return {};
  }
  const clone = structuredClone(payload);
  if (clone.customer && typeof clone.customer === 'object') {
    if (clone.customer.email) clone.customer.email = '[REDACTED_EMAIL]';
    if (clone.customer.phone) clone.customer.phone = '[REDACTED_PHONE]';
    if (clone.customer.default_address) {
      clone.customer.default_address = { country: clone.customer.default_address.country || null };
    }
  }
  if (clone.email) clone.email = '[REDACTED_EMAIL]';
  if (clone.phone) clone.phone = '[REDACTED_PHONE]';
  if (clone.shipping_address) clone.shipping_address = { city: clone.shipping_address.city || null, country: clone.shipping_address.country || null };
  if (clone.billing_address) clone.billing_address = { city: clone.billing_address.city || null, country: clone.billing_address.country || null };
  return clone;
}

/**
 * Normalizes supported Shopify webhook topics into unified audit records + canonical snapshots.
 */
export function normalizeShopifyEvent({ topic, payload, triggeredAtHeader }) {
  const cleanTopic = String(topic || 'unknown').trim().toLowerCase();

  if (cleanTopic === 'products/create' || cleanTopic === 'products/update') {
    const resourceId =
      payload?.admin_graphql_api_id ||
      (payload?.id ? `gid://shopify/Product/${payload.id}` : null);
    const title = payload?.title || resourceId || 'Untitled Product';
    const action = cleanTopic === 'products/create' ? 'created' : 'updated';

    return {
      eventTopic: cleanTopic,
      category: 'catalog',
      action,
      resourceType: 'Product',
      resourceId,
      resourceTitle: title,
      occurredAtUtc: toUtcIso(triggeredAtHeader || payload?.updated_at || payload?.created_at),
      summary:
        action === 'created'
          ? `Product "${title}" created (${payload?.status || 'status unknown'})`
          : `Product "${title}" updated`,
      snapshot: normalizeProductSnapshot(payload),
    };
  }

  if (cleanTopic === 'inventory_levels/update') {
    const invItemId = payload?.inventory_item_id ? String(payload.inventory_item_id) : 'unknown_item';
    const locId = payload?.location_id ? String(payload.location_id) : 'unknown_location';
    const resourceId = `inventory:${invItemId}@loc:${locId}`;
    const available = payload?.available ?? 'unknown';

    return {
      eventTopic: cleanTopic,
      category: 'inventory',
      action: 'adjusted',
      resourceType: 'InventoryLevel',
      resourceId,
      resourceTitle: `Item #${invItemId} @ Location #${locId}`,
      occurredAtUtc: toUtcIso(triggeredAtHeader || payload?.updated_at),
      summary: `Available inventory set to ${available} for item #${invItemId} at location #${locId}`,
      snapshot: normalizeInventorySnapshot(payload),
    };
  }

  if (cleanTopic === 'orders/create' || cleanTopic === 'orders/updated') {
    const resourceId =
      payload?.admin_graphql_api_id ||
      (payload?.id ? `gid://shopify/Order/${payload.id}` : null);
    const orderName = payload?.name || (payload?.order_number ? `#${payload.order_number}` : resourceId || 'Order');
    const action = cleanTopic === 'orders/create' ? 'placed' : 'updated';

    return {
      eventTopic: cleanTopic,
      category: 'orders',
      action,
      resourceType: 'Order',
      resourceId,
      resourceTitle: `Order ${orderName}`,
      occurredAtUtc: toUtcIso(triggeredAtHeader || payload?.updated_at || payload?.created_at),
      summary: `Order ${orderName} ${action} (${payload?.total_price ?? '0.00'} ${payload?.currency || ''})`.trim(),
      snapshot: normalizeOrderSnapshot(payload),
    };
  }

  const [prefix = 'platform', action = 'event'] = cleanTopic.split('/');
  const resourceId = payload?.admin_graphql_api_id || (payload?.id ? String(payload.id) : null);
  const resourceTitle = payload?.title || payload?.name || resourceId || cleanTopic;

  return {
    eventTopic: cleanTopic,
    category: prefix,
    action,
    resourceType: prefix.replace(/s$/, ''),
    resourceId,
    resourceTitle,
    occurredAtUtc: toUtcIso(triggeredAtHeader || payload?.updated_at || payload?.created_at),
    summary: `Webhook "${cleanTopic}" recorded for ${resourceTitle}`,
    snapshot: payload && typeof payload === 'object' ? sanitizeRawPayload(payload) : null,
  };
}

