import { AppError } from '../middleware/errorHandler.js';
import { createTokenProvider } from './tokenProvider.js';

const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_DELAY_MS = 500;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerValue) {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const timestamp = Date.parse(headerValue);
  if (!Number.isNaN(timestamp)) {
    return Math.max(0, timestamp - Date.now());
  }
  return null;
}

function hasThrottledGraphQLError(errors) {
  return (
    Array.isArray(errors) &&
    errors.some((err) => err?.extensions?.code === 'THROTTLED')
  );
}

function computeBackoffMs(attempt, baseDelayMs, retryAfterMs = null, randomFn = Math.random) {
  if (retryAfterMs !== null) {
    return Math.min(retryAfterMs, 15_000);
  }
  const exponential = baseDelayMs * 2 ** attempt;
  const jitter = Math.floor(randomFn() * Math.max(50, baseDelayMs * 0.5));
  return Math.min(exponential + jitter, 10_000);
}

/**
 * Throws a structured 422/400 AppError if Shopify returned mutation userErrors.
 */
export function assertNoUserErrors(userErrors, operationName) {
  if (!Array.isArray(userErrors) || userErrors.length === 0) {
    return;
  }
  throw new AppError(
    422,
    'SHOPIFY_USER_ERROR',
    `Shopify rejected ${operationName}: ${userErrors.map((e) => e.message).join('; ')}`,
    userErrors.map((e) => ({
      field: e.field || null,
      code: e.code || null,
      message: e.message,
    }))
  );
}

/**
 * Creates a Shopify Admin GraphQL client with rate-limit/429/5xx backoff retries.
 */
export function createShopifyGraphQLClient(
  config,
  {
    fetchImpl = fetch,
    tokenProvider = createTokenProvider(config, { fetchImpl }),
    maxRetries = DEFAULT_MAX_RETRIES,
    baseDelayMs = DEFAULT_BASE_DELAY_MS,
    sleepImpl = sleep,
    randomFn = Math.random,
  } = {}
) {
  const endpoint = `https://${config.shopifyStoreDomain}/admin/api/${config.shopifyApiVersion}/graphql.json`;

  /**
   * Executes a GraphQL query or mutation against the configured Shopify store.
   */
  async function request(query, variables = {}, operationLabel = 'GraphQL') {
    let refreshedAfterUnauthorized = false;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const token = await tokenProvider.getToken({ forceRefresh: refreshedAfterUnauthorized });

      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-Shopify-Access-Token': token,
          },
          body: JSON.stringify({ query, variables }),
        });
      } catch (networkErr) {
        if (attempt < maxRetries) {
          const waitMs = computeBackoffMs(attempt, baseDelayMs, null, randomFn);
          await sleepImpl(waitMs);
          continue;
        }
        throw new AppError(502, 'SHOPIFY_NETWORK_ERROR', `Network failure calling Shopify Admin API during ${operationLabel}.`, {
          cause: networkErr?.message,
        });
      }

      // Refresh once when using OAuth client_credentials and Shopify returns 401.
      if (
        response.status === 401 &&
        !refreshedAfterUnauthorized &&
        config.authMode === 'client_credentials'
      ) {
        refreshedAfterUnauthorized = true;
        tokenProvider.invalidate();
        continue;
      }

      if (response.status === 401 || response.status === 403) {
        throw new AppError(
          response.status,
          'SHOPIFY_UNAUTHORIZED',
          `Shopify rejected credentials or missing scopes during ${operationLabel} (HTTP ${response.status}).`
        );
      }

      const retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after'));
      if ((response.status === 429 || response.status >= 500) && attempt < maxRetries) {
        const waitMs = computeBackoffMs(attempt, baseDelayMs, retryAfterMs, randomFn);
        await sleepImpl(waitMs);
        continue;
      }

      const body = await response.json().catch(() => null);
      if (!response.ok) {
        throw new AppError(
          response.status === 429 ? 429 : 502,
          'SHOPIFY_HTTP_ERROR',
          `Shopify Admin API returned HTTP ${response.status} during ${operationLabel}.`,
          body?.errors ? { shopifyErrors: body.errors } : undefined
        );
      }

      if (hasThrottledGraphQLError(body?.errors) && attempt < maxRetries) {
        const waitMs = computeBackoffMs(attempt, baseDelayMs, retryAfterMs, randomFn);
        await sleepImpl(waitMs);
        continue;
      }

      if (Array.isArray(body?.errors) && body.errors.length > 0) {
        const status = hasThrottledGraphQLError(body.errors) ? 429 : 502;
        throw new AppError(
          status,
          hasThrottledGraphQLError(body.errors) ? 'SHOPIFY_THROTTLED' : 'SHOPIFY_GRAPHQL_ERROR',
          `Shopify GraphQL error during ${operationLabel}: ${body.errors.map((e) => e.message).join('; ')}`,
          body.errors
        );
      }

      return {
        data: body?.data ?? {},
        throttleStatus: body?.extensions?.cost?.throttleStatus ?? null,
        cost: body?.extensions?.cost ?? null,
      };
    }

    throw new AppError(502, 'SHOPIFY_RETRY_EXHAUSTED', `Exhausted retries calling Shopify during ${operationLabel}.`);
  }

  return { request };
}
