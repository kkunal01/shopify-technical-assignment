export const UNKNOWN_ACTOR_LABEL = 'Unknown / not supplied by event source';

/**
 * Resolves honest actor attribution strictly from fields actually supplied by Shopify
 * or verified first-party middleware correlation headers. Never fabricates staff identity.
 */
export function resolveActor({ topic, payload, headers = {} }) {
  // Optional first-party backend correlation header (e.g. from Part 2 integration)
  const middlewareActor = headers['x-middleware-actor'] || headers['X-Middleware-Actor'];
  if (middlewareActor && typeof middlewareActor === 'string' && middlewareActor.trim()) {
    return {
      actorType: 'app',
      actorName: middlewareActor.trim(),
      actorId: null,
      confidence: 'inferred',
      note: 'Supplied by integration middleware header; Shopify native webhook did not include a staff user.',
    };
  }

  if (topic.startsWith('orders/')) {
    if (payload?.user_id) {
      return {
        actorType: 'merchant_admin',
        actorName: `Shopify Staff User #${payload.user_id}`,
        actorId: String(payload.user_id),
        confidence: 'verified',
        note: `Attributed from Shopify order.user_id via ${payload.source_name || 'admin/POS'} channel.`,
      };
    }

    if (payload?.customer) {
      const fullName = [payload.customer.first_name, payload.customer.last_name]
        .filter(Boolean)
        .join(' ')
        .trim();
      const customerLabel = fullName || (payload.customer.id ? `Customer #${payload.customer.id}` : 'Storefront Customer');
      return {
        actorType: 'customer',
        actorName: customerLabel,
        actorId: payload.customer.id ? String(payload.customer.id) : null,
        confidence: 'inferred',
        note: `Attributed from order customer object on ${payload.source_name || 'web'} checkout.`,
      };
    }

    if (payload?.app_id) {
      return {
        actorType: 'app',
        actorName: `Shopify App #${payload.app_id} (${payload.source_name || 'api'})`,
        actorId: String(payload.app_id),
        confidence: 'inferred',
        note: 'Attributed from order.app_id because no staff user_id was supplied.',
      };
    }
  }

  if (topic.startsWith('app/')) {
    return {
      actorType: 'app',
      actorName: 'App Lifecycle Event (Shopify Platform)',
      actorId: null,
      confidence: 'inferred',
      note: 'Shopify platform webhook triggered by app lifecycle action; specific staff member is omitted.',
    };
  }

  return {
    actorType: 'unknown',
    actorName: UNKNOWN_ACTOR_LABEL,
    actorId: null,
    confidence: 'unavailable',
    note: `Standard Shopify "${topic}" webhooks do not disclose which Admin staff user or app performed the mutation (requires Enterprise Audit Log API or integration-side correlation).`,
  };
}

