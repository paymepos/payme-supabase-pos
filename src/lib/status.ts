import type { Payment } from '@/lib/supabase';

/** What the cashier has to do next: success done, error ask the shopper, warning the system, info wait, neutral stopped on purpose. */
export type Tone = 'success' | 'error' | 'warning' | 'info' | 'neutral';

export interface StatusLabel {
  label: string;
  tone: Tone;
}

const PAYMENT_STATUS: Record<string, StatusLabel> = {
  pending: { label: 'Starting', tone: 'info' },
  in_progress: { label: 'In progress', tone: 'info' },
  paid: { label: 'Paid', tone: 'success' },
  refused: { label: 'Declined', tone: 'error' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  not_charged: { label: 'Not charged', tone: 'warning' },
  needs_review: { label: 'Checking', tone: 'warning' },
};

export const paymentStatus = (status: string): StatusLabel =>
  PAYMENT_STATUS[status] ?? { label: status.replaceAll('_', ' '), tone: 'neutral' };

export const orderStatus = (status: string): StatusLabel =>
  status === 'paid' ? { label: 'Paid', tone: 'success' } : { label: 'Open', tone: 'neutral' };

/** "VISA •••• 4242", or null when PayMe did not send the card. */
export const cardLabel = (payment: Payment): string | null =>
  payment.card_brand || payment.last_four ? `${payment.card_brand?.toUpperCase() ?? 'Card'} •••• ${payment.last_four ?? ''}` : null;

export const DOCS_URL = 'https://www.paymepos.com/docs/guides/point-of-sale-payments';
export const TEST_AMOUNTS_URL = `${DOCS_URL}#test-amounts`;
