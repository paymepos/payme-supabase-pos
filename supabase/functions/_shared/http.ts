import { PaymeError } from './payme.ts';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

/** An error the till can show: `reason` is stable, `message` is for people. */
export class HttpError extends Error {
  readonly status: number;
  readonly reason: string;

  constructor(status: number, reason: string, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.reason = reason;
  }
}

export const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

/** Maps an error to the answer the till gets: `{ reason, message }`. */
export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return json(error.status, { reason: error.reason, message: error.message });
  }
  // No answer from PayMe: a PaymeError with status 0, or the timeout of the local client.
  if (
    (error instanceof PaymeError && error.status === 0) ||
    (error instanceof DOMException && error.name === 'TimeoutError')
  ) {
    return json(504, { reason: 'payme_timeout', message: 'PayMe did not answer in time. Try again.' });
  }
  if (error instanceof PaymeError) {
    // A 401 from PayMe means the key is wrong, not that the staff member must sign in again.
    const status = error.status === 401 || error.status >= 500 ? 502 : error.status;
    return json(status, { reason: error.reason ?? 'payme_error', message: error.message });
  }
  console.error(error);
  return json(500, { reason: 'internal_error', message: 'The till function failed. See its logs.' });
}

/** Wraps a till function: CORS preflight, POST only, the result as JSON, errors as `{ reason, message }`. */
export const tillHandler =
  (handle: (request: Request) => Promise<unknown>) =>
  async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
    if (request.method !== 'POST') {
      return json(405, { reason: 'method_not_allowed', message: 'Use POST' });
    }
    try {
      return json(200, await handle(request));
    } catch (error) {
      return errorResponse(error);
    }
  };
