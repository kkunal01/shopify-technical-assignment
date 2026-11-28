import { AppError } from '../middleware/errorHandler.js';
import { assertShopifyConfig } from '../config/env.js';

/**
 * Provides Admin API access tokens from either static configuration or
 * Shopify's 24-hour Dev Dashboard client_credentials OAuth grant.
 */
export function createTokenProvider(config, { fetchImpl = fetch, now = () => Date.now() } = {}) {
  let cachedToken = null;
  let expiresAtMs = 0;
  let inflightPromise = null;

  async function fetchClientCredentialsToken() {
    const tokenUrl = `https://${config.shopifyStoreDomain}/admin/oauth/access_token`;
    const response = await fetchImpl(tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        client_id: config.shopifyClientId,
        client_secret: config.shopifyClientSecret,
        grant_type: 'client_credentials',
      }).toString(),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload?.access_token) {
      throw new AppError(
        response.status === 401 || response.status === 403 ? 401 : 502,
        'SHOPIFY_TOKEN_EXCHANGE_FAILED',
        `Failed to obtain Shopify access token via client_credentials (HTTP ${response.status}).`,
        {
          shopifyError: payload?.error_description || payload?.error || undefined,
        }
      );
    }

    const ttlSeconds = Number(payload.expires_in) || 86400;
    // Refresh 60 seconds before expiry to avoid mid-request expiration.
    const refreshBufferMs = Math.min(60_000, Math.floor((ttlSeconds * 1000) / 4));
    cachedToken = payload.access_token;
    expiresAtMs = now() + ttlSeconds * 1000 - refreshBufferMs;
    return cachedToken;
  }

  return {
    /**
     * Returns an Admin API token, exchanging or refreshing if needed.
     */
    async getToken({ forceRefresh = false } = {}) {
      assertShopifyConfig(config);

      if (config.shopifyAccessToken) {
        return config.shopifyAccessToken;
      }

      if (!forceRefresh && cachedToken && now() < expiresAtMs) {
        return cachedToken;
      }

      if (!inflightPromise) {
        inflightPromise = fetchClientCredentialsToken().finally(() => {
          inflightPromise = null;
        });
      }
      return inflightPromise;
    },

    /**
     * Clears any cached client_credentials token.
     */
    invalidate() {
      cachedToken = null;
      expiresAtMs = 0;
    },
  };
}
