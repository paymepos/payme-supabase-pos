import { useEffect, useState } from 'react';
import { db, type Order, type Payment } from '@/lib/supabase';

export type OrderWithPayments = Order & { payments: Payment[] };

/** The latest orders with their payments, refreshed live through Realtime. */
export function useOrders(limit = 15): { orders: OrderWithPayments[]; error: string | null } {
  const [orders, setOrders] = useState<OrderWithPayments[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async (): Promise<void> => {
      const { data, error: loadError } = await db()
        .from('orders')
        .select('*, payments(*)')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (!active) return;
      setError(loadError?.message ?? null);
      if (data) setOrders(data);
    };
    const reload = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 150);
    };

    void load();
    const channel = db()
      .channel(`orders-list-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, reload)
      .subscribe();
    return () => {
      active = false;
      clearTimeout(timer);
      void db().removeChannel(channel);
    };
  }, [limit]);

  return { orders, error };
}
