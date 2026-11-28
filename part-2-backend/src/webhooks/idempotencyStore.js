/**
 * Tracks processed webhook delivery IDs and recent event summaries to ensure idempotent handling.
 */
export function createIdempotencyStore({ maxEntries = 1000, maxEvents = 100 } = {}) {
  const seenIds = new Map();
  const recentEvents = [];

  return {
    /**
     * Returns true if this webhook delivery ID has already been processed.
     */
    has(webhookId) {
      return Boolean(webhookId && seenIds.has(webhookId));
    },

    /**
     * Marks a delivery ID as processed and stores a safe summary record.
     */
    record(webhookId, eventSummary) {
      if (webhookId) {
        if (seenIds.size >= maxEntries) {
          const oldestKey = seenIds.keys().next().value;
          if (oldestKey !== undefined) {
            seenIds.delete(oldestKey);
          }
        }
        seenIds.set(webhookId, new Date().toISOString());
      }

      recentEvents.unshift(eventSummary);
      if (recentEvents.length > maxEvents) {
        recentEvents.length = maxEvents;
      }
    },

    /**
     * Returns recent processed webhook summaries (newest first).
     */
    listEvents() {
      return [...recentEvents];
    },

    /**
     * Returns count of processed unique webhook IDs.
     */
    size() {
      return seenIds.size;
    },
  };
}

