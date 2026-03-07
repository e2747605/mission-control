/**
 * Fetch with retry for fire-and-forget internal API calls.
 *
 * Retries on network errors and 5xx responses with exponential back-off.
 * Designed for background operations (dispatch, orchestration) where the
 * caller does not await the result.
 */

const DEFAULT_MAX_RETRIES = 2;
const BASE_DELAY_MS = 500;

export interface FetchRetryOptions extends RequestInit {
  /** Maximum number of retries after the initial attempt (default: 2). */
  maxRetries?: number;
  /** Label for structured log messages (default: url). */
  label?: string;
}

export async function fetchWithRetry(
  url: string,
  options: FetchRetryOptions = {},
): Promise<Response | null> {
  const { maxRetries = DEFAULT_MAX_RETRIES, label = url, ...fetchInit } = options;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, fetchInit);

      // Don't retry client errors (4xx) — those won't succeed on retry
      if (response.ok || (response.status >= 400 && response.status < 500)) {
        return response;
      }

      // Server error (5xx) — retry
      if (attempt < maxRetries) {
        const delay = BASE_DELAY_MS * Math.pow(2, attempt);
        console.warn(`[fetchWithRetry] ${label}: ${response.status}, retrying in ${delay}ms (${attempt + 1}/${maxRetries})`);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }

      console.error(`[fetchWithRetry] ${label}: ${response.status} after ${maxRetries + 1} attempts`);
      return response;
    } catch (error) {
      if (attempt < maxRetries) {
        const delay = BASE_DELAY_MS * Math.pow(2, attempt);
        console.warn(`[fetchWithRetry] ${label}: network error, retrying in ${delay}ms (${attempt + 1}/${maxRetries})`);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }

      console.error(`[fetchWithRetry] ${label}: failed after ${maxRetries + 1} attempts`, error);
      return null;
    }
  }

  return null;
}
