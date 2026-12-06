export function readTrackedIntent(key: string) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

export function storeTrackedIntent(key: string, id: string) {
  try { sessionStorage.setItem(key, id); } catch { /* The tab still tracks its operation in memory. */ }
}

export function removeTrackedIntent(key: string, id: string) {
  try {
    if (sessionStorage.getItem(key) === id) sessionStorage.removeItem(key);
  } catch { /* The tab still clears its own operation in memory. */ }
}

export function ownsTrackedIntent(key: string, tracked: string | null, id: string) {
  if (tracked !== id) return false;
  const saved = readTrackedIntent(key);
  return saved === null || saved === id;
}
