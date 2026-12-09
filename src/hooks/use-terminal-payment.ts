import { useCallback, useEffect, useRef, useState } from 'react';
import { callTill, db, isTillError, type Order, type Payment, type TillError } from '@/lib/supabase';

export type PaymentPhase = 'loading' | 'ready' | 'starting' | 'waiting' | 'final' | 'error';

export type OrderSummary = Pick<Order, 'status' | 'total_minor' | 'currency'>;

export interface TerminalPaymentState {
  order: OrderSummary | null;
  payment: Payment | null;
  /** An earlier attempt of this order that turned paid after all, such as a late approval. */
  earlierPaid: Payment | null;
  phase: PaymentPhase;
  error: TillError | null;
  cancelling: boolean;
  /** Starts the payment, or a new attempt after a failed one. Picks up a payment that still runs. */
  charge: () => Promise<void>;
  cancel: () => Promise<void>;
}

const toTillError = (error: unknown): TillError =>
  isTillError(error) ? error : { reason: 'unexpected', message: error instanceof Error ? error.message : String(error) };

/** The highest version wins: webhooks, Realtime and reads can arrive out of order. Another uuid is a new attempt. */
const newer = (current: Payment | null, next: Payment): Payment =>
  !current || current.uuid !== next.uuid || next.version >= current.version ? next : current;

/**
 * The payment of one order on the terminal. It follows the payment with held reads until it is
 * final, and also takes changes from Realtime, which PayMe's webhook triggers.
 *
 * It starts a payment by itself in two cases only: `autoStart` (the cashier just pressed Charge),
 * or a stored Idempotency-Key without a known payment (the till closed while a start was on its
 * way). The server then sends the same key again, so a payment is never started twice.
 */
export function useTerminalPayment(orderId: string, autoStart: boolean): TerminalPaymentState {
  const [order, setOrder] = useState<OrderSummary | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [earlierPaid, setEarlierPaid] = useState<Payment | null>(null);
  const [error, setError] = useState<TillError | null>(null);
  const [action, setAction] = useState<'idle' | 'starting' | 'cancelling'>('idle');
  const startedFor = useRef<string | null>(null);
  const currentUuid = useRef<string | null>(null);

  const charge = useCallback(async (): Promise<void> => {
    setAction('starting');
    setError(null);
    try {
      setPayment(await callTill('start-terminal-payment', orderId));
    } catch (cause) {
      setError(toTillError(cause));
    } finally {
      setAction('idle');
    }
  }, [orderId]);

  const cancel = useCallback(async (): Promise<void> => {
    setAction('cancelling');
    try {
      const next = await callTill('cancel-payment', orderId);
      setPayment((current) => newer(current, next));
    } catch (cause) {
      setError(toTillError(cause));
    } finally {
      setAction('idle');
    }
  }, [orderId]);

  // Load the order and its current payment. The panel that uses this hook is keyed by order, so
  // each order starts with fresh state.
  useEffect(() => {
    let active = true;
    const load = async (): Promise<void> => {
      const { data, error: loadError } = await db()
        .from('orders')
        .select('status, total_minor, currency, attempt_key, terminal_payment_uuid, payments(*)')
        .eq('id', orderId)
        .single();
      if (!active) return;
      if (loadError) {
        setError({ reason: 'load_failed', message: loadError.message });
        return;
      }
      setOrder(data);
      setEarlierPaid(data.payments.find((p) => p.status === 'paid' && p.uuid !== data.terminal_payment_uuid) ?? null);
      const current = data.payments.find((p) => p.uuid === data.terminal_payment_uuid);
      if (current) setPayment(current);
      else if (data.status === 'open' && (autoStart || data.attempt_key) && startedFor.current !== orderId) {
        startedFor.current = orderId;
        await charge();
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [orderId, autoStart, charge]);

  // Follow a running payment: each call holds until the payment changes, at most 25 seconds.
  // After an error the loop stops; it starts again once Charge or Try again clears the error.
  const uuid = payment?.uuid ?? null;
  const running = payment !== null && !payment.final;
  const failed = error !== null;
  useEffect(() => {
    currentUuid.current = uuid;
    if (!uuid || !running || failed) return;
    let active = true;
    const follow = async (): Promise<void> => {
      while (active) {
        try {
          const next = await callTill('follow-payment', orderId);
          if (!active) return;
          setPayment((current) => newer(current, next));
          if (next.final) return;
        } catch (cause) {
          if (active) setError(toTillError(cause));
          return;
        }
      }
    };
    void follow();
    return () => {
      active = false;
    };
  }, [orderId, uuid, running, failed]);

  // Changes that PayMe's webhook wrote: the current payment, or an earlier attempt that turned
  // paid after all while a new attempt runs.
  useEffect(() => {
    const channel = db()
      .channel(`order-payments-${orderId}-${crypto.randomUUID()}`)
      .on<Payment>(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'payments', filter: `order_id=eq.${orderId}` },
        (change) => {
          const next = change.new;
          if (!('uuid' in next)) return;
          if (next.uuid === currentUuid.current) setPayment((current) => newer(current, next));
          else if (next.status === 'paid') setEarlierPaid(next);
        },
      )
      .subscribe();
    return () => {
      void db().removeChannel(channel);
    };
  }, [orderId]);

  let phase: PaymentPhase = 'waiting';
  if (error) phase = 'error';
  else if (action === 'starting') phase = 'starting';
  else if (!order) phase = 'loading';
  else if (!payment) phase = 'ready';
  else if (payment.final) phase = 'final';

  return { order, payment, earlierPaid, phase, error, cancelling: action === 'cancelling', charge, cancel };
}
