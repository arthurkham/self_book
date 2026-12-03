/**
 * Keeps the last value of an async loader for `ttlMs` in this server process. If a refresh
 * fails, the last good value keeps being served; with no value yet, the error is thrown.
 * Used for landing data, so visits do not call the API every time (spec §9.3).
 */
export function ttlCached<T>(ttlMs: number, load: () => Promise<T>): () => Promise<T> {
  let entry: { value: T; expiresAt: number } | undefined;
  return async () => {
    const now = Date.now();
    if (entry && entry.expiresAt > now) return entry.value;
    try {
      const value = await load();
      entry = { value, expiresAt: now + ttlMs };
      return value;
    } catch (err) {
      if (entry) return entry.value;
      throw err;
    }
  };
}
