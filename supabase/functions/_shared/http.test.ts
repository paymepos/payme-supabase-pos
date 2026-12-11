import { assertEquals } from 'jsr:@std/assert@1';
import { errorResponse, HttpError, tillHandler } from './http.ts';
import { PaymeError } from './payme.ts';

const answer = async (response: Response): Promise<[number, unknown]> => [response.status, await response.json()];

Deno.test('errorResponse keeps an HttpError as it is', async () => {
  assertEquals(await answer(errorResponse(new HttpError(409, 'order_paid', 'This order is paid.'))), [
    409,
    { reason: 'order_paid', message: 'This order is paid.' },
  ]);
});

Deno.test('errorResponse passes a PayMe refusal on with its reason', async () => {
  const refusal = new PaymeError(409, { reason: 'terminal_busy', detail: 'The terminal is running a payment' }, null);
  assertEquals(await answer(errorResponse(refusal)), [
    409,
    { reason: 'terminal_busy', message: 'The terminal is running a payment' },
  ]);
});

Deno.test('errorResponse turns a PayMe 401 into 502, so the till does not sign out', async () => {
  const [status] = await answer(errorResponse(new PaymeError(401, { detail: 'Unauthorized' }, null)));
  assertEquals(status, 502);
});

Deno.test('errorResponse turns a PayMe error without an answer (status 0) into 504', async () => {
  assertEquals(await answer(errorResponse(new PaymeError(0, {}, null))), [
    504,
    { reason: 'payme_timeout', message: 'PayMe did not answer in time. Try again.' },
  ]);
});

Deno.test('errorResponse turns a timeout into 504', async () => {
  const [status, body] = await answer(errorResponse(new DOMException('timed out', 'TimeoutError')));
  assertEquals(status, 504);
  assertEquals((body as { reason: string }).reason, 'payme_timeout');
});

Deno.test('errorResponse hides an unexpected error behind a 500', async () => {
  const log = console.error;
  console.error = () => {};
  try {
    const [status, body] = await answer(errorResponse(new Error('database exploded')));
    assertEquals(status, 500);
    assertEquals((body as { reason: string }).reason, 'internal_error');
  } finally {
    console.error = log;
  }
});

Deno.test('tillHandler answers the CORS preflight and refuses GET', async () => {
  const handler = tillHandler(() => Promise.resolve({ ok: true }));
  const preflight = await handler(new Request('http://localhost', { method: 'OPTIONS' }));
  assertEquals(preflight.status, 204);
  assertEquals(preflight.headers.get('Access-Control-Allow-Origin'), '*');
  assertEquals((await handler(new Request('http://localhost'))).status, 405);
  assertEquals(await answer(await handler(new Request('http://localhost', { method: 'POST' }))), [200, { ok: true }]);
});
