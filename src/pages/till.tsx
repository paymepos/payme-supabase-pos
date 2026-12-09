import { useEffect, useMemo, useState } from 'react';
import { OrdersList } from '@/components/orders-list';
import { PaymentPanel } from '@/components/payment-panel';
import { useOrders } from '@/hooks/use-orders';
import { formatMoney } from '@/lib/money';
import { createOrder, db, isTillError, type Product } from '@/lib/supabase';

interface TillProps {
  email: string;
}

type Cart = Record<string, number>;

/** Finds the order whose payment was running when the till closed, so it can pick it up again. */
async function findPaymentInFlight(): Promise<string | null> {
  const { data, error } = await db()
    .from('orders')
    .select('id, terminal_payment_uuid, payments(uuid, final)')
    .eq('status', 'open')
    .not('attempt_key', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Could not check for a payment that was running: ${error.message}`);
  if (!data) return null;
  const current = data.payments.find((p) => p.uuid === data.terminal_payment_uuid);
  return !current || !current.final ? data.id : null;
}

export function Till({ email }: TillProps): React.JSX.Element {
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<Cart>({});
  const [active, setActive] = useState<{ orderId: string; autoStart: boolean } | null>(null);
  const [charging, setCharging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { orders } = useOrders();

  useEffect(() => {
    let mounted = true;
    const load = async (): Promise<void> => {
      const { data, error: loadError } = await db().from('products').select('*').order('sort');
      if (!mounted) return;
      if (loadError) setError(loadError.message);
      else setProducts(data);
      try {
        const inFlight = await findPaymentInFlight();
        if (mounted && inFlight) setActive({ orderId: inFlight, autoStart: false });
      } catch (cause) {
        if (mounted) setError(cause instanceof Error ? cause.message : String(cause));
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, []);

  const categories = useMemo(() => [...new Set(products.map((p) => p.category))], [products]);
  const lines = products.filter((p) => cart[p.id]).map((product) => ({ product, quantity: cart[product.id] }));
  const total = lines.reduce((sum, line) => sum + line.product.price_minor * line.quantity, 0);
  const currency = lines[0]?.product.currency ?? 'EUR';

  const change = (productId: string, delta: number): void =>
    setCart((current) => {
      const quantity = Math.min(99, (current[productId] ?? 0) + delta);
      const { [productId]: _removed, ...rest } = current;
      return quantity > 0 ? { ...rest, [productId]: quantity } : rest;
    });

  const charge = async (): Promise<void> => {
    setCharging(true);
    setError(null);
    try {
      const order = await createOrder(lines.map((line) => ({ productId: line.product.id, quantity: line.quantity })));
      setCart({});
      setActive({ orderId: order.id, autoStart: true });
    } catch (cause) {
      setError(isTillError(cause) ? cause.message : String(cause));
    } finally {
      setCharging(false);
    }
  };

  return (
    <div className="till">
      <header className="bar">
        <strong>PayMe till</strong>
        <span className="muted">{email}</span>
        <button type="button" className="link" onClick={() => void db().auth.signOut()}>
          Sign out
        </button>
      </header>

      <section className="products">
        {categories.map((category) => (
          <div key={category}>
            <h2>{category}</h2>
            {category === 'Test outcomes' && (
              <p className="muted">
                On the virtual terminal the amount picks the outcome. Ring these up on their own.
              </p>
            )}
            <div className="grid">
              {products
                .filter((p) => p.category === category)
                .map((product) => (
                  <button type="button" key={product.id} className="product" onClick={() => change(product.id, 1)}>
                    <span>{product.name}</span>
                    <span className="muted">{formatMoney(product.price_minor, product.currency)}</span>
                  </button>
                ))}
            </div>
          </div>
        ))}
      </section>

      <aside className="card cart">
        <h2>Order</h2>
        {lines.length === 0 && <p className="muted">Tap a product to add it.</p>}
        <ul>
          {lines.map(({ product, quantity }) => (
            <li key={product.id}>
              <span>{product.name}</span>
              <span className="stepper">
                <button type="button" aria-label={`One ${product.name} less`} onClick={() => change(product.id, -1)}>
                  −
                </button>
                {quantity}
                <button type="button" aria-label={`One ${product.name} more`} onClick={() => change(product.id, 1)}>
                  +
                </button>
              </span>
              <span>{formatMoney(product.price_minor * quantity, product.currency)}</span>
            </li>
          ))}
        </ul>
        <p className="total">
          <span>Total</span>
          <strong>{formatMoney(total, currency)}</strong>
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="primary charge" disabled={lines.length === 0 || charging} onClick={() => void charge()}>
          {charging ? 'Creating order…' : `Charge ${formatMoney(total, currency)} on the terminal`}
        </button>
      </aside>

      <section className="history">
        <h2>Orders</h2>
        <OrdersList orders={orders} onOpen={(orderId) => setActive({ orderId, autoStart: false })} />
      </section>

      {active && (
        <PaymentPanel
          key={active.orderId}
          orderId={active.orderId}
          autoStart={active.autoStart}
          onClose={() => setActive(null)}
        />
      )}
    </div>
  );
}
