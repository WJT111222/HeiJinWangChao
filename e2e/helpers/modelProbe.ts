import type { Route } from '@playwright/test';

export async function replyToModelProbe(route: Route): Promise<boolean> {
  const request = route.request();
  if (request.method() !== 'GET' || !new URL(request.url()).pathname.endsWith('/models')) return false;
  await route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: { data: [] } });
  return true;
}
