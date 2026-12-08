import { Webhook } from 'npm:standardwebhooks@1.4.2';

/** The envelope of every PayMe webhook event. */
export interface PaymeEvent {
  id: string;
  type: string;
  version: string;
  environment?: 'test' | 'live';
  createdAt: string;
  data: Record<string, unknown>;
}

/**
 * Checks PayMe's Standard Webhooks signature on the exact bytes received, and the timestamp
 * (at most 5 minutes off). Throws on a bad signature; returns the parsed event otherwise.
 * Guide: https://www.paymepos.com/docs/guides/webhooks.md#verify-the-signature
 */
export function verifyEvent(rawBody: string, headers: Headers, secret: string): PaymeEvent {
  return new Webhook(secret).verify(rawBody, {
    'webhook-id': headers.get('webhook-id') ?? '',
    'webhook-timestamp': headers.get('webhook-timestamp') ?? '',
    'webhook-signature': headers.get('webhook-signature') ?? '',
  }) as PaymeEvent;
}
