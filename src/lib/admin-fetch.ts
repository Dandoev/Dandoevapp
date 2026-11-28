/** Fetch wrapper for browser admin pages. The API accepts the session cookie,
 * but older sessions and cross-origin deployments also need the bearer token. */
export function adminFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const token = typeof window !== 'undefined' ? window.localStorage.getItem('token') : null;
  const headers = new Headers(init.headers);
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}
