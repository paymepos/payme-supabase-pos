import { useEffect, useRef } from 'react';
import { useTerminalPayment } from '@/hooks/use-terminal-payment';
import { formatMoney } from '@/lib/money';
import type { Payment } from '@/lib/supabase';

interface PaymentPanelProps {
  orderId: string;
  /** True right after Charge: start the payment without another tap. */
  autoStart: boolean;
  onClose: () => void;
}

const OUTCOMES: Record<string, { title: string; text: string; tone: 'good' | 'bad' | 'wait' }> = {
  paid: { title: 'Paid', text: 'The payment is approved.', tone: 'good' },
  refused: { title: 'Declined', text: 'The card issuer declined the payment. Ask for another card, or try again.', tone: 'bad' },
  cancelled: { title: 'Cancelled', text: 'The payment was stopped before the shopper paid. The order is not paid.', tone: 'bad' },
  not_charged: { title: 'Not charged', text: 'The payment did not reach the terminal. Nothing was charged.', tone: 'bad' },
  needs_review: {
    title: 'Checking',
    text: 'PayMe is checking this payment. Do not take a second payment for this order.',
    tone: 'wait',
  },
};

const card = (payment: Payment): string | null =>
  payment.card_brand || payment.last_four ? `${payment.card_brand?.toUpperCase() ?? 'Card'} •••• ${payment.last_four ?? ''}` : null;

/** The dialog the cashier sees while the shopper pays on the terminal. Modal: the till behind it is inert. */
export function PaymentPanel({ orderId, autoStart, onClose }: PaymentPanelProps): React.JSX.Element {
  const { order, payment, earlierPaid, phase, error, cancelling, charge, cancel } = useTerminalPayment(orderId, autoStart);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);

  const outcome = payment ? OUTCOMES[payment.status] : undefined;
  const amount = payment
    ? formatMoney(payment.amount_minor, payment.currency)
    : order
      ? formatMoney(order.total_minor, order.currency)
      : '';
  const paidTwice = earlierPaid !== null && payment?.status === 'paid';

  return (
    <dialog
      ref={dialog}
      className="card panel"
      aria-labelledby="payment-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      {payment?.environment === 'test' && <span className="badge">Test payment</span>}

      <div aria-live="polite">
        {(phase === 'loading' || phase === 'starting') && (
          <>
            <h2 id="payment-title">Sending to the terminal…</h2>
            <p className="muted">PayMe sends the payment to the terminal. This can take a few seconds.</p>
          </>
        )}

        {phase === 'ready' && order?.status === 'paid' && <h2 id="payment-title">This order is paid</h2>}
        {phase === 'ready' && order?.status === 'open' && <h2 id="payment-title">{amount}</h2>}

        {phase === 'waiting' && payment && !outcome && (
          <>
            <h2 id="payment-title">{amount}</h2>
            <p className="pulse">Waiting for the card on the terminal</p>
          </>
        )}

        {(phase === 'final' || phase === 'waiting') && payment && outcome && (
          <>
            <h2 id="payment-title" className={`tone-${outcome.tone}`}>
              {outcome.title} {amount}
            </h2>
            <p>{outcome.text}</p>
            {card(payment) && <p className="muted">{card(payment)}</p>}
            {payment.late_approval && <p className="muted">Approved after a decline: the shopper was charged after all.</p>}
            {payment.reason && payment.status !== 'paid' && <p className="muted">Reason: {payment.reason}</p>}
          </>
        )}

        {phase === 'error' && error && (
          <>
            <h2 id="payment-title" className="tone-bad">
              Something went wrong
            </h2>
            <p>{error.message}</p>
            <p className="muted">Reason: {error.reason}</p>
          </>
        )}

        {earlierPaid && !paidTwice && (
          <p className="warning" role="alert">
            An earlier payment of this order was approved after all{card(earlierPaid) ? ` (${card(earlierPaid)})` : ''}.
            {phase === 'waiting' ? ' Cancel this payment, so the shopper does not pay twice.' : ' The order is paid.'}
          </p>
        )}
        {(paidTwice || payment?.possible_double_charge) && (
          <p className="warning" role="alert">
            This order may be paid twice. Check it in the PayMe dashboard and refund one of the payments.
          </p>
        )}
      </div>

      <div className="actions">
        {phase === 'waiting' && !outcome && (
          <button type="button" className={earlierPaid ? 'primary' : ''} onClick={() => void cancel()} disabled={cancelling}>
            {cancelling ? 'Cancelling…' : 'Cancel payment'}
          </button>
        )}
        {((phase === 'ready' && order?.status === 'open') || phase === 'error' || (phase === 'final' && payment?.can_retry && !earlierPaid)) && (
          <button type="button" className="primary" onClick={() => void charge()}>
            {phase === 'ready' ? `Charge ${amount} on the terminal` : 'Try again'}
          </button>
        )}
        {phase !== 'starting' && phase !== 'loading' && (
          <button type="button" className={payment?.status === 'paid' ? 'primary' : ''} onClick={onClose}>
            {payment?.status === 'paid' ? 'New order' : 'Close'}
          </button>
        )}
      </div>
    </dialog>
  );
}

