// Server-only helpers for calling the Express API directly (route handlers,
// generateMetadata). Browser code goes through `apiUrl` in ./api instead.

export function getApiBaseUrl(): URL {
  const apiBaseUrl = new URL(process.env.API_BASE_URL || 'http://127.0.0.1:8800');

  if (apiBaseUrl.protocol !== 'http:' && apiBaseUrl.protocol !== 'https:') {
    throw new Error('API_BASE_URL must use http or https');
  }

  return apiBaseUrl;
}

// The public address of this site, for absolute links in link previews.
export function getAppBaseUrl(): URL {
  const configured = process.env.APP_BASE_URL
    || process.env.AUTH0_BASE_URL
    || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000');
  return new URL(configured);
}
