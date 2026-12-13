'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Order } from '@/types/supabase';
import { normalizeOrderStatus } from '@/lib/order-flow';
import { playNewOrderSound } from '@/components/admin/NotificationSound';
import { cn, formatPrice } from '@/lib/utils';
import { Bell, BellRing, AlertTriangle, Check, Clock, X } from 'lucide-react';

interface OrderAlarmOverlayProps {
  orders: Order[];
  onAcceptOrder: (orderId: string) => void | Promise<void>;
  soundEnabled: boolean;
}

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function OrderAlarmOverlay({
  orders,
  onAcceptOrder,
  soundEnabled,
}: OrderAlarmOverlayProps) {
  const acknowledgedIdsRef = useRef<Set<string>>(new Set());
  const [ackVersion, setAckVersion] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastSoundAtRef = useRef<number>(0);

  // Filter for unacknowledged, paid, pending orders (oldest first so longest-waiting shows first)
  const unacknowledgedOrders = useMemo(() => {
    void ackVersion; // depend on ackVersion so ref updates trigger recomputation
    return orders
      .filter((order) => {
        if (order.payment_status !== 'success') return false;
        if (normalizeOrderStatus(order.status) !== 'pending') return false;
        return !acknowledgedIdsRef.current.has(order.id);
      })
      .sort((a, b) => {
        const timeA = new Date(a.paid_at || a.created_at).getTime();
        const timeB = new Date(b.paid_at || b.created_at).getTime();
        return timeA - timeB;
      });
  }, [orders, ackVersion]);

  const hasUnacknowledged = unacknowledgedOrders.length > 0;
  const currentOrder = unacknowledgedOrders[0] || null;

  // Update waiting timer every second while alarm is active
  useEffect(() => {
    if (!hasUnacknowledged) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [hasUnacknowledged]);

  // Calculate elapsed time and escalation tier for the current order
  const placedAtMs = currentOrder
    ? new Date(currentOrder.paid_at || currentOrder.created_at).getTime()
    : nowMs;
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - placedAtMs) / 1000));
  const formattedTime = formatElapsed(elapsedSeconds);

  const tier: 1 | 2 | 3 =
    elapsedSeconds >= 90 ? 3 : elapsedSeconds >= 30 ? 2 : 1;

  const soundIntervalMs = tier === 3 ? 1000 : tier === 2 ? 2000 : 3000;

  // Looping alarm sound respecting soundEnabled and escalation tier
  useEffect(() => {
    if (!hasUnacknowledged || !soundEnabled) return;

    const now = Date.now();
    if (now - lastSoundAtRef.current >= 800) {
      lastSoundAtRef.current = now;
      playNewOrderSound();
    }

    const interval = setInterval(() => {
      lastSoundAtRef.current = Date.now();
      playNewOrderSound();
    }, soundIntervalMs);

    return () => clearInterval(interval);
  }, [hasUnacknowledged, soundEnabled, soundIntervalMs]);

  if (!currentOrder) return null;

  const remainingCount = unacknowledgedOrders.length - 1;
  const totalItems = (currentOrder.items || []).reduce(
    (sum, item) => sum + (item.qty ?? item.quantity ?? 1),
    0
  );
  const isDineIn = currentOrder.order_type === 'dine_in';

  const handleAccept = () => {
    acknowledgedIdsRef.current.add(currentOrder.id);
    setAckVersion((v) => v + 1);
    onAcceptOrder(currentOrder.id);
  };

  const handleDismiss = () => {
    acknowledgedIdsRef.current.add(currentOrder.id);
    setAckVersion((v) => v + 1);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="New order alert"
      className={cn(
        'fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm transition-colors duration-300',
        tier === 3 ? 'bg-black/85' : 'bg-black/70'
      )}
    >
      <div
        className={cn(
          'relative w-full max-w-md rounded-3xl bg-white p-6 sm:p-7 text-center shadow-2xl border-4 transition-all duration-300',
          tier === 1 && 'border-orange shadow-[0_0_30px_rgba(206,85,53,0.35)]',
          tier === 2 && 'border-brandRed shadow-[0_0_36px_rgba(186,26,26,0.45)]',
          tier === 3 &&
            'border-brandRed shadow-[0_0_50px_rgba(186,26,26,0.75)] ring-4 ring-brandRed/40'
        )}
      >
        {/* Pulsing border ring overlay */}
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 rounded-[20px] border-2 animate-ping opacity-35',
            tier === 1 ? 'border-orange' : 'border-brandRed',
            tier >= 2 && '[animation-duration:900ms]'
          )}
        />

        <div className="relative z-10 flex flex-col items-center space-y-4">
          {/* Multiple unacknowledged orders badge */}
          {remainingCount > 0 && (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-orange-soft border border-orange/30 px-3 py-1 text-xs font-extrabold text-orange">
              <span>
                {remainingCount} more order{remainingCount > 1 ? 's' : ''} waiting
              </span>
            </div>
          )}

          {/* Animated Bell / Urgent Icon */}
          <div
            className={cn(
              'w-16 h-16 sm:w-20 sm:h-20 rounded-full flex items-center justify-center shadow-md',
              tier === 1
                ? 'bg-orange-soft text-orange animate-bounce'
                : 'bg-brandRed/10 text-brandRed animate-bounce [animation-duration:600ms]'
            )}
          >
            {tier === 3 ? (
              <AlertTriangle className="w-9 h-9 sm:w-10 sm:h-10 stroke-[2.5]" />
            ) : tier === 2 ? (
              <BellRing className="w-9 h-9 sm:w-10 sm:h-10 stroke-[2.5]" />
            ) : (
              <Bell className="w-9 h-9 sm:w-10 sm:h-10 stroke-[2.5]" />
            )}
          </div>

          {/* Escalation Heading */}
          {tier === 3 ? (
            <h2 className="text-xl sm:text-2xl font-black tracking-tight text-brandRed uppercase">
              ⚠️ URGENT — ORDER WAITING {formattedTime}
            </h2>
          ) : tier === 2 ? (
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-brandRed uppercase">
              ORDER WAITING
            </h2>
          ) : (
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-espresso uppercase">
              NEW ORDER
            </h2>
          )}

          {/* Pickup Code */}
          <div className="w-full rounded-2xl bg-cream border border-border py-4 px-4 space-y-2">
            <p className="text-4xl sm:text-5xl font-black tracking-tight text-espresso tabular-nums">
              #{currentOrder.pickup_code}
            </p>

            {/* Order Type Badge */}
            <div className="flex justify-center">
              {isDineIn ? (
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300">
                  🍽 Dine In
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-extrabold bg-slate-100 text-slate-700 border border-slate-300">
                  🛍 Pickup
                </span>
              )}
            </div>
          </div>

          {/* Item Count, Total & Customer Name */}
          <div className="w-full space-y-1">
            <p className="text-base sm:text-lg font-extrabold text-espresso">
              {totalItems} {totalItems === 1 ? 'item' : 'items'} · {formatPrice(currentOrder.total)}
            </p>
            <p className="text-sm font-bold text-espresso-muted truncate">
              {currentOrder.customer_name || 'Customer'}
            </p>
          </div>

          {/* Live Waiting Timer */}
          <div
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs sm:text-sm font-extrabold tabular-nums',
              tier === 1
                ? 'bg-sand text-espresso'
                : 'bg-brandRed/10 text-brandRed'
            )}
          >
            <Clock className="w-4 h-4 stroke-[2.5]" />
            <span>Waiting: {formattedTime}</span>
          </div>

          {/* Actions */}
          <div className="w-full pt-1 space-y-2.5">
            <button
              type="button"
              onClick={handleAccept}
              className="w-full h-14 rounded-2xl bg-orange hover:bg-orange-dark text-cream font-black text-base sm:text-lg tracking-wide shadow-orange flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer"
            >
              <Check className="w-5 h-5 stroke-[3]" />
              <span>ACCEPT ORDER</span>
            </button>

            <button
              type="button"
              onClick={handleDismiss}
              className="w-full py-2 text-xs font-bold text-espresso-muted hover:text-espresso inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Dismiss</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
