'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ChevronLeft,
  User,
  Plus,
  Minus,
  PenLine,
  X,
  Loader2,
  Check,
  AlertCircle,
} from 'lucide-react';
import { useZechaStore, getCartSummary } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/components/ui/Toast';
import { SafeImage } from '@/components/ui/SafeImage';
import { CupMarkSvg } from '@/components/ui/CupMarkSvg';
import { VegBadge } from '@/components/ui/VegBadge';
import { DEFAULT_MENU_IMAGE } from '@/lib/images';
import { PICKUP_ETA_SHORT } from '@/lib/outlets';
import { formatPrice, cn } from '@/lib/utils';
import { getAllowedSwaps, SwappableMenuItem, CartComboItem } from '@/lib/combos';
import { setClarityOrder } from '@/lib/clarity';
import { useAppSettingsStore } from '@/lib/app-settings';

export default function CartPage() {
  const router = useRouter();
  const {
    outlet,
    orderType,
    setOrderType,
    cart,
    customer,
    updateCartQty,
    updateComboItemSwap,
    removeFromCart,
    clearCart,
    setCustomer,
  } = useZechaStore();

  const [outletMenuItems, setOutletMenuItems] = useState<SwappableMenuItem[]>([]);
  const [swapSheetData, setSwapSheetData] = useState<{
    lineId: string;
    itemIndex: number;
    currentItem: CartComboItem;
    allOptions: SwappableMenuItem[];
  } | null>(null);

  useEffect(() => {
    if (!outlet?.id) return;
    fetch(`/api/menu?outlet_id=${encodeURIComponent(outlet.id)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.items)) {
          setOutletMenuItems(data.items);
        }
      })
      .catch((err) => {
        console.warn('Failed to load menu items for cart swaps:', err);
      });
  }, [outlet?.id]);

  const { isCombosEnabled, isPackagingFeeEnabled, fetchSettings: fetchAppSettings } = useAppSettingsStore();
  const packagingFeeEnabled = isPackagingFeeEnabled();
  const hasCombosInCart = cart.some((it) => it.isCombo);
  const combosBlocked = hasCombosInCart && !isCombosEnabled();

  useEffect(() => {
    fetchAppSettings();
  }, [fetchAppSettings]);

  const {
    count,
    itemsTotal,
    packagingFee,
    toPay,
  } = getCartSummary(cart, packagingFeeEnabled);
  const { showToast } = useToast();

  const [kitchenNote, setKitchenNote] = useState(customer.note || '');
  const [isOrderTypeModalOpen, setIsOrderTypeModalOpen] = useState(false);
  const [pendingOrderType, setPendingOrderType] = useState<'pickup' | 'dine_in' | null>(null);
  const [isPhoneModalOpen, setIsPhoneModalOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isGatewayLoading, setIsGatewayLoading] = useState(false);

  const isNavigatingToSuccessRef = useRef(false);
  const isSubmittingRef = useRef(false);

  // Validate 10-digit Indian phone number
  const cleanPhone = phone.replace(/\D/g, '').slice(0, 10);
  const isPhoneValid = /^[6-9]\d{9}$/.test(cleanPhone);

  // Route guard: if empty cart and not placing order, redirect to /menu
  useEffect(() => {
    if (cart.length === 0 && !submitting && !isNavigatingToSuccessRef.current) {
      router.push('/menu');
    }
  }, [cart.length, submitting, router]);

  // Lock body scroll when order type modal, phone modal, or swap modal is open
  useEffect(() => {
    if (isOrderTypeModalOpen || isPhoneModalOpen || Boolean(swapSheetData)) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOrderTypeModalOpen, isPhoneModalOpen, swapSheetData]);

  const handleOpenSwapSheet = (
    lineId: string,
    cIdx: number,
    ci: CartComboItem,
    swaps: SwappableMenuItem[]
  ) => {
    const defaultId = ci.default_item_id || ci.menu_item_id;
    const defaultName = ci.default_name || ci.name;
    const defaultFromMenu = outletMenuItems.find((m) => m.id === defaultId);
    const defaultOption: SwappableMenuItem = defaultFromMenu || {
      id: defaultId,
      name: defaultName,
      category: ci.category || null,
      price: ci.unit_price || 0,
      is_veg: ci.is_veg ?? true,
      is_available: true,
    };

    const allOptionsMap = new Map<string, SwappableMenuItem>();
    allOptionsMap.set(defaultOption.id, defaultOption);
    for (const s of swaps) {
      allOptionsMap.set(s.id, s);
    }

    setSwapSheetData({
      lineId,
      itemIndex: cIdx,
      currentItem: ci,
      allOptions: Array.from(allOptionsMap.values()),
    });
  };

  const handleSelectSwap = (selectedOpt: SwappableMenuItem) => {
    if (!swapSheetData) return;
    updateComboItemSwap(swapSheetData.lineId, swapSheetData.itemIndex, selectedOpt);
    setSwapSheetData(null);
  };

  // Dynamically load Cashfree checkout script
  const loadCashfreeScript = (): Promise<boolean> => {
    return new Promise((resolve) => {
      if (typeof window !== 'undefined' && (window as any).Cashfree) {
        resolve(true);
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  };

  // Dynamically load Razorpay checkout script
  const loadRazorpayScript = (): Promise<boolean> => {
    return new Promise((resolve) => {
      if (typeof window !== 'undefined' && (window as any).Razorpay) {
        resolve(true);
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  };

  // Auto-trigger order creation & payment the moment the 10th digit is valid
  useEffect(() => {
    if (cleanPhone.length === 10 && isPhoneValid && isPhoneModalOpen && !isSubmittingRef.current) {
      handleInitiatePayment(cleanPhone);
    }
  }, [cleanPhone, isPhoneValid, isPhoneModalOpen]);

  const handleInitiatePayment = async (phoneToUse: string) => {
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setSubmitting(true);
    setErrorMsg('');

    try {
      setCustomer({ phone: phoneToUse, note: kitchenNote });

      if (!outlet?.id) {
        showToast('Please select an outlet first.', 'info');
        setSubmitting(false);
        isSubmittingRef.current = false;
        router.push('/outlets');
        return;
      }

      const selectedOutletName = outlet.name;
      const selectedOutletId = outlet.id;

      // 1. Create order on server
      const createRes = await fetch('/api/orders/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outlet_id: selectedOutletId,
          customer_phone: phoneToUse,
          kitchen_note: kitchenNote.trim() || null,
          order_type: orderType || 'pickup',
          items: cart.map((item) => ({
            combo_id: item.isCombo ? item.itemId : undefined,
            menu_item_id: item.isCombo ? undefined : item.itemId,
            quantity: item.qty,
            combo_items:
              item.isCombo && item.comboItems
                ? item.comboItems.map((ci) => ({
                    menu_item_id: ci.menu_item_id,
                    default_item_id: ci.default_item_id || ci.menu_item_id,
                    quantity: ci.quantity,
                  }))
                : undefined,
          })),
        }),
      });

      const createData = await createRes.json();

      if (!createRes.ok || !createData.order_id) {
        setErrorMsg(createData.error || 'Failed to create order. Please try again.');
        setSubmitting(false);
        isSubmittingRef.current = false;
        return;
      }

      const orderId = createData.order_id;
      const pickupCode = createData.pickup_code;
      const verifiedTotal = Number(createData.total);

      // Microsoft Clarity: tag order_id and pickup_code on order creation success
      setClarityOrder(orderId, pickupCode);

      if (createData.already_paid) {
        isNavigatingToSuccessRef.current = true;
        try {
          sessionStorage.removeItem('zc_pending_order');
          sessionStorage.removeItem('pendingOrder');
        } catch {}
        clearCart();
        router.replace(`/order-success?id=${encodeURIComponent(orderId)}`);
        return;
      }

      try {
        sessionStorage.setItem('zc_pending_order', orderId);
        sessionStorage.removeItem('pendingOrder');
      } catch {}

      // 2. Fetch payment gateway configuration
      const { data: settings } = await (supabase.from('app_settings') as any)
        .select('value')
        .eq('key', 'payment_gateway')
        .single();

      const gwConfig = settings?.value;
      const activeGW = gwConfig?.active || 'cashfree';

      setIsGatewayLoading(true);

      if (activeGW === 'cashfree') {
        // ================= CASHFREE FLOW =================
        await loadCashfreeScript();

        const cfResponse = await fetch('/api/create-cashfree-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            order_id: orderId,
          }),
        });

        const cfOrder = await cfResponse.json();

        if (cfOrder.already_paid) {
          isNavigatingToSuccessRef.current = true;
          try {
            sessionStorage.removeItem('zc_pending_order');
          } catch {}
          clearCart();
          router.replace(`/order-success?id=${encodeURIComponent(cfOrder.order_id || orderId)}`);
          return;
        }

        if (!cfOrder.payment_session_id) {
          showToast('Payment initialization failed.', 'error');
          setErrorMsg(cfOrder.error || 'Payment initialization failed.');
          setSubmitting(false);
          setIsGatewayLoading(false);
          isSubmittingRef.current = false;
          return;
        }

        const cashfree = (window as any).Cashfree({
          mode: gwConfig?.cashfree?.mode === 'production' ? 'production' : 'sandbox',
        });

        cashfree
          .checkout({
            paymentSessionId: cfOrder.payment_session_id,
            redirectTarget: '_self',
          })
          .then((result: any) => {
            if (result?.paymentDetails) {
              isNavigatingToSuccessRef.current = true;
              window.location.href = `/payment/return?order_id=${encodeURIComponent(
                cfOrder.order_id || orderId
              )}`;
            }
            if (result?.error) {
              try {
                sessionStorage.removeItem('zc_pending_order');
              } catch {}
              showToast('Payment failed.', 'error');
              setErrorMsg('Payment failed.');
              setSubmitting(false);
              setIsGatewayLoading(false);
              isSubmittingRef.current = false;
            }
          })
          .catch((err: any) => {
            console.error('Cashfree checkout error:', err);
            try {
              sessionStorage.removeItem('zc_pending_order');
            } catch {}
            showToast('Payment cancelled or failed.', 'info');
            setErrorMsg('Payment cancelled.');
            setSubmitting(false);
            setIsGatewayLoading(false);
            isSubmittingRef.current = false;
          });
      } else if (activeGW === 'razorpay') {
        // ================= RAZORPAY FLOW =================
        await loadRazorpayScript();
        const rzpOrderRes = await fetch('/api/create-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ order_id: orderId }),
        });
        const rzpOrderData = await rzpOrderRes.json();
        if (!rzpOrderRes.ok || !rzpOrderData.order_id) {
          showToast('Payment initialization failed.', 'error');
          setErrorMsg(rzpOrderData.error || 'Payment initialization failed.');
          setSubmitting(false);
          setIsGatewayLoading(false);
          isSubmittingRef.current = false;
          return;
        }

        const razorpayKey = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '';

        const options = {
          key: razorpayKey,
          order_id: rzpOrderData.order_id,
          amount: Number(rzpOrderData.amount),
          currency: rzpOrderData.currency || 'INR',
          name: 'Zécha!',
          description: 'Pickup Order',
          image: '/assets/logo-orange.v1.webp',
          handler: async function (response: any) {
            isNavigatingToSuccessRef.current = true;
            try {
              await fetch('/api/verify-payment', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  razorpay_order_id: response.razorpay_order_id || rzpOrderData.order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature,
                  order_id: orderId,
                }),
              });
            } catch (err) {
              console.error('Post-payment error:', err);
            }

            try {
              sessionStorage.removeItem('zc_pending_order');
              sessionStorage.removeItem('pendingOrder');
            } catch {}
            window.location.href = `/order-success?id=${encodeURIComponent(orderId)}`;
          },
          modal: {
            ondismiss: function () {
              try {
                sessionStorage.removeItem('zc_pending_order');
              } catch {}
              setSubmitting(false);
              setIsGatewayLoading(false);
              isSubmittingRef.current = false;
              showToast('Payment cancelled', 'info');
            },
            confirm_close: true,
            escape: false,
          },
          prefill: {
            contact: phoneToUse,
          },
          theme: {
            color: '#CE5535',
          },
        };

        const rzp = new (window as any).Razorpay(options);
        rzp.on('payment.failed', function () {
          try {
            sessionStorage.removeItem('zc_pending_order');
          } catch {}
          setSubmitting(false);
          setIsGatewayLoading(false);
          isSubmittingRef.current = false;
          showToast('Payment failed. Please try again.', 'error');
          setErrorMsg('Payment failed. Please try again.');
        });

        setIsGatewayLoading(false);
        rzp.open();
      } else {
        showToast('Payment gateway not configured.', 'error');
        setErrorMsg('Payment gateway not configured.');
        setSubmitting(false);
        setIsGatewayLoading(false);
        isSubmittingRef.current = false;
      }
    } catch (err) {
      console.error('Payment error:', err);
      setErrorMsg('Something went wrong. Please try again.');
      setSubmitting(false);
      setIsGatewayLoading(false);
      isSubmittingRef.current = false;
    }
  };

  // Screen 6: Gateway loading overlay
  if (isGatewayLoading) {
    return (
      <div className="min-h-screen bg-[#FDFBEA] flex flex-col items-center justify-center p-6 text-center page-transition">
        <div className="relative w-36 h-12 mb-6">
          <SafeImage
            src="/assets/logo-orange.v1.webp"
            alt="Zécha!"
            width={144}
            height={48}
            sizes="144px"
            transparent
            className="object-contain w-full h-full"
          />
        </div>
        <div className="w-12 h-12 rounded-full border-3 border-[#CE5535] border-t-transparent animate-spin mb-4" />
        <h2 className="font-display text-xl font-extrabold text-[#2B1A12]">
          Opening secure payment…
        </h2>
        <p className="text-xs text-[#75604F] mt-1">Please do not refresh or close</p>
      </div>
    );
  }

  // Empty cart fallback
  if (count === 0) {
    return (
      <div className="min-h-screen bg-[#FDFBEA] flex flex-col justify-between p-6 page-transition">
        <header className="flex items-center pt-2">
          <Link
            href="/menu"
            className="w-11 h-11 rounded-full bg-[#FFFEF7] border border-[#EADFC7] flex items-center justify-center text-[#2B1A12]"
          >
            <ChevronLeft className="w-5 h-5 stroke-[2.5]" />
          </Link>
          <h1 className="font-display text-xl font-black text-[#2B1A12] ml-4">
            Your cart
          </h1>
        </header>

        <div className="flex-1 flex flex-col items-center justify-center text-center px-4 my-auto">
          <h2 className="font-display text-2xl font-black text-[#2B1A12] mb-1">
            Your cart is empty
          </h2>
          <p className="text-sm text-[#75604F] mb-6">
            Add hot tea and crunchy bites from our menu!
          </p>
          <Link
            href="/menu"
            className="h-12 px-8 rounded-full bg-[#CE5535] text-[#FDFBEA] font-bold text-sm flex items-center justify-center shadow-orange"
          >
            Explore Menu
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FDFBEA] flex flex-col justify-between pb-28 page-transition select-none">
      <div className="p-4 space-y-4">
        {/* Header: Back, "Your cart", "N items" on right */}
        <header className="flex items-center justify-between pt-1 pb-1">
          <div className="flex items-center gap-3">
            <Link
              href="/menu"
              className="w-11 h-11 rounded-full bg-[#FFFEF7] border border-[#EADFC7] flex items-center justify-center text-[#2B1A12] hover:bg-[#F4E7CC]/50 transition-colors shadow-2xs"
              aria-label="Back to menu"
            >
              <ChevronLeft className="w-5 h-5 stroke-[2.5]" />
            </Link>
            <h1 className="font-display text-[24px] font-extrabold text-[#2B1A12] tracking-tight">
              Your cart
            </h1>
          </div>
          <span className="text-sm font-bold text-[#75604F]">
            {count} {count === 1 ? 'item' : 'items'}
          </span>
        </header>

        {/* Selected Order Type Badge (Display only) */}
        <div className="flex items-center justify-between">
          <span
            data-testid="cart-order-type-badge"
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F4E7CC]/60 border border-[#EADFC7] text-xs font-bold text-[#2B1A12] shadow-2xs"
          >
            {orderType === 'dine_in' ? '🍽 Dine In Order' : '🛍 Pickup Order'}
          </span>
          {outlet?.name && (
            <span className="text-xs font-semibold text-[#75604F] truncate max-w-[200px]">
              {outlet.name}
            </span>
          )}
        </div>

        {/* Item Cards: Each item is its OWN card (14px padding, 20px radius, 12px gap between cards) */}
        <div data-clarity-unmask="true" className="space-y-3">
          {cart.map((item) => (
            <div
              key={item.lineId}
              className="bg-[#FFFEF7] rounded-[20px] border border-[#EADFC7] p-3.5 flex items-center justify-between gap-3 shadow-2xs hover:border-[#E3D7BC] transition-all"
            >
              {/* Left: 68px photo */}
              <div className="w-[68px] h-[68px] rounded-[14px] overflow-hidden shrink-0 relative border border-[#EADFC7]/50">
                <SafeImage
                  src={item.image || DEFAULT_MENU_IMAGE}
                  alt={item.name}
                  variant="thumb"
                  fill
                  sizes="68px"
                  className="object-cover"
                />
              </div>

              {/* Middle: Name, small note line, price */}
              <div className="flex-1 min-w-0 pr-1">
                <h3 className="font-extrabold text-[16px] text-[#2B1A12] truncate leading-tight">
                  {item.name}
                </h3>
                {item.isCombo ? (
                  <div className="mt-1 space-y-1">
                    {item.comboItems && item.comboItems.length > 0 ? (
                      item.comboItems.map((ci, cIdx) => {
                        const refMenuItem = outletMenuItems.find(
                          (m) => m.id === (ci.menu_item_id || ci.default_item_id)
                        );
                        const effectiveCi = {
                          ...ci,
                          category: ci.category || refMenuItem?.category,
                          price: ci.unit_price ?? refMenuItem?.price,
                          unit_price: ci.unit_price ?? refMenuItem?.price,
                          is_veg: ci.is_veg ?? refMenuItem?.is_veg,
                          outlet_id: ci.outlet_id || refMenuItem?.outlet_id,
                        };
                        const swaps = getAllowedSwaps(effectiveCi, outletMenuItems);
                        const hasSwaps = swaps.length > 0;
                        const isChanged = Boolean(ci.is_changed);

                        return (
                          <div
                            key={cIdx}
                            className="flex items-center justify-between gap-1 text-[12px] leading-tight"
                          >
                            <div className="flex items-center gap-1.5 min-w-0 pr-1">
                              <VegBadge isVeg={effectiveCi.is_veg ?? true} size="sm" />
                              <span className="text-[#2B1A12] font-medium truncate">
                                {ci.quantity > 1 ? `${ci.quantity}x ` : ''}
                                {ci.name}
                              </span>
                              {isChanged && (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-black uppercase tracking-wider bg-orange/15 text-orange shrink-0">
                                  Changed
                                </span>
                              )}
                            </div>
                            {hasSwaps && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenSwapSheet(item.lineId, cIdx, effectiveCi, swaps);
                                }}
                                className="text-xs font-bold text-[#CE5535] hover:text-[#A8401F] underline shrink-0 px-1 py-0.5"
                              >
                                Change
                              </button>
                            )}
                          </div>
                        );
                      })
                    ) : (
                      <p className="text-[12px] text-[#75604F]">Combo pack</p>
                    )}
                  </div>
                ) : item.selectedSize ? (
                  <p className="text-[12px] text-[#75604F] mt-0.5 truncate">
                    {item.selectedSize}
                    {item.selectedSugar ? ` · ${item.selectedSugar}` : ''}
                  </p>
                ) : (
                  <p className="text-[12px] text-[#75604F] mt-0.5 truncate">
                    Standard portion
                  </p>
                )}
                <div className="mt-1">
                  <p className="font-extrabold text-[15px] text-[#2B1A12]">
                    {formatPrice(item.unitPrice * item.qty)}
                  </p>
                </div>
              </div>

              {/* Right: Stepper (40px tall) */}
              <div className="h-[40px] px-2 rounded-[14px] bg-[#F4E7CC]/60 border border-[#EADFC7] flex items-center gap-2 shrink-0">
                <button
                  onClick={() => updateCartQty(item.lineId, -1)}
                  className="w-7 h-7 flex items-center justify-center text-[#2B1A12] hover:bg-[#F4E7CC] rounded-full active:scale-95 transition-all"
                  aria-label="Decrease quantity"
                >
                  <Minus className="w-3.5 h-3.5 stroke-[2.5]" />
                </button>
                <span className="font-extrabold text-sm text-[#2B1A12] w-4 text-center">
                  {item.qty}
                </span>
                <button
                  onClick={() => updateCartQty(item.lineId, 1)}
                  className="w-7 h-7 flex items-center justify-center text-[#2B1A12] hover:bg-[#F4E7CC] rounded-full active:scale-95 transition-all"
                  aria-label="Increase quantity"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Pickup Details Card */}
        <div className="space-y-1.5 pt-1">
          <h2 className="text-xs font-black text-[#75604F] uppercase tracking-wider px-1">
            Pickup details
          </h2>
          <div className="bg-[#FFFEF7] rounded-[20px] border border-[#EADFC7] p-4 divide-y divide-[#EADFC7]/70 shadow-2xs space-y-3">
            {/* Outlet Row */}
            <div className="flex items-center justify-between gap-3 pb-3">
              <div className="flex items-center gap-3">
                <div className="w-[46px] h-[46px] rounded-[14px] bg-[#CE5535] flex items-center justify-center shrink-0 shadow-xs">
                  <CupMarkSvg variant="cream" className="w-6 h-6" aria-hidden={true} />
                </div>
                <div>
                  <h3 className="font-extrabold text-[15px] text-[#2B1A12] leading-tight">
                    {outlet?.name || 'Select outlet'}
                  </h3>
                  <p className="text-[12px] text-[#75604F] mt-0.5 font-medium">
                    Pickup now · ready in {PICKUP_ETA_SHORT}
                  </p>
                </div>
              </div>
              <Link
                href="/outlets"
                className="text-xs font-extrabold text-[#CE5535] hover:underline shrink-0"
              >
                Change
              </Link>
            </div>

            {/* Customer WhatsApp Row */}
            <div className="flex items-center gap-3 pt-3">
              <div className="w-[46px] h-[46px] rounded-[14px] bg-[#F4E7CC] flex items-center justify-center shrink-0 text-[#2B1A12]">
                <User className="w-5 h-5 text-[#2B1A12] stroke-[2]" />
              </div>
              <div>
                <h3 className="font-extrabold text-[15px] text-[#2B1A12] leading-tight">
                  {customer.name || 'Express Pickup'}
                </h3>
                <p className="text-[12px] text-[#75604F] mt-0.5 font-medium">
                  {cleanPhone.length === 10 ? `+91 ${cleanPhone} · WhatsApp` : 'Updates on WhatsApp'}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Dashed-border Kitchen Note Input */}
        <div className="relative">
          <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none text-[#75604F]">
            <PenLine className="w-4 h-4 stroke-[2]" />
          </div>
          <input
            type="text"
            data-clarity-unmask="true"
            value={kitchenNote}
            onChange={(e) => setKitchenNote(e.target.value)}
            placeholder="Note for the kitchen (optional)"
            className="w-full h-[48px] pl-11 pr-4 rounded-[16px] bg-[#FFFEF7] border border-dashed border-[#EADFC7] text-xs font-semibold text-[#2B1A12] placeholder:text-[#75604F]/60 focus:outline-none focus:border-[#CE5535] focus:border-solid transition-all"
          />
        </div>

        {/* Combos disabled warning banner if cart contains combos */}
        {combosBlocked && (
          <div className="bg-amber-50 border border-amber-300 text-amber-900 rounded-[18px] p-3.5 text-xs font-semibold flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>Combos are currently unavailable. Please remove combos from your cart to proceed.</span>
          </div>
        )}

        {/* Payment Summary */}
        <div className="bg-[#FFFEF7] rounded-[20px] border border-[#EADFC7] p-4 shadow-2xs space-y-2.5">
          {/* 1. Item total */}
          <div className="flex items-center justify-between text-sm">
            <span className="text-[#75604F] font-medium">Item total</span>
            <span className="font-bold text-[#2B1A12] tabular-nums">
              {formatPrice(itemsTotal)}
            </span>
          </div>

          {/* 2. Packaging charge (only shown when packaging fee is enabled/applicable) */}
          {packagingFee > 0 && (
            <div className="flex items-center justify-between text-sm">
              <span className="text-[#75604F] font-medium">Packaging</span>
              <span className="font-bold text-[#2B1A12] tabular-nums">
                {formatPrice(packagingFee)}
              </span>
            </div>
          )}

          {/* 3. To pay (final amount in bold) */}
          <div className="border-t border-[#EADFC7]/70 pt-2.5 flex items-center justify-between">
            <span className="font-display font-extrabold text-[18px] text-[#2B1A12]">
              To pay
            </span>
            <span className="font-display font-black text-[18px] text-[#2B1A12] tabular-nums">
              {formatPrice(toPay)}
            </span>
          </div>
        </div>
      </div>

      {/* Sticky Bottom CTA: "<total> Proceed to pay →" */}
      <div className="fixed bottom-0 left-0 right-0 max-w-[430px] mx-auto p-4 bg-[#FDFBEA]/95 backdrop-blur-md border-t border-[#EADFC7]/80 z-30">
        <button
          type="button"
          disabled={submitting || isOrderTypeModalOpen || isPhoneModalOpen || combosBlocked}
          onClick={() => {
            if (!submitting && !isOrderTypeModalOpen && !isPhoneModalOpen && !combosBlocked) {
              setPendingOrderType(null);
              setIsOrderTypeModalOpen(true);
            }
          }}
          className="w-full h-[56px] rounded-[20px] bg-[#CE5535] text-[#FDFBEA] font-extrabold text-[16px] flex items-center justify-between px-5 shadow-[0_10px_24px_rgba(206,85,53,0.25)] hover:bg-[#A8401F] active:scale-[0.98] transition-all disabled:opacity-60 disabled:pointer-events-none"
        >
          <span className="tabular-nums font-black text-[17px]">
            {formatPrice(toPay)}
          </span>
          <div className="flex items-center gap-1.5">
            <span>Proceed to pay</span>
            <span className="text-xl">→</span>
          </div>
        </button>
      </div>

      {/* Flavour Swap Bottom Sheet */}
      {swapSheetData && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#2B1A12]/60 backdrop-blur-xs p-0 animate-in fade-in duration-200">
          <div className="bg-[#FFFEF7] w-full max-w-[430px] rounded-t-[32px] border-t border-[#EADFC7] p-5 pb-8 shadow-2xl relative animate-in slide-in-from-bottom duration-250 space-y-4">
            {/* Sheet Handle */}
            <div className="w-12 h-1.5 rounded-full bg-[#EADFC7] mx-auto mb-2" />

            {/* Header: Item name + Close Button */}
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-[20px] font-extrabold text-[#2B1A12] leading-tight">
                  {swapSheetData.currentItem.default_name || swapSheetData.currentItem.name}
                </h3>
                <p className="text-xs text-[#2F7A3E] font-bold mt-0.5">
                  Same price, no extra charge
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSwapSheetData(null)}
                className="w-8 h-8 rounded-full bg-[#F4E7CC] flex items-center justify-center text-[#2B1A12] hover:bg-[#EBD8B7] transition-colors shrink-0"
                aria-label="Close"
              >
                <X className="w-4 h-4 stroke-[2.5]" />
              </button>
            </div>

            {/* List of allowed alternatives (including default) */}
            <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1">
              {swapSheetData.allOptions.map((opt) => {
                const isSelected = opt.id === swapSheetData.currentItem.menu_item_id;

                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectSwap(opt)}
                    className={`w-full p-3.5 rounded-[16px] border text-left flex items-center justify-between gap-3 transition-all ${
                      isSelected
                        ? 'bg-[#FBEDE3]/60 border-[#CE5535] shadow-xs'
                        : 'bg-white border-[#EADFC7] hover:border-[#E3D7BC]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <VegBadge isVeg={opt.is_veg} size="sm" />
                      <div className="min-w-0">
                        <span className="font-extrabold text-sm text-[#2B1A12] block truncate">
                          {opt.name}
                        </span>
                        {opt.id ===
                          (swapSheetData.currentItem.default_item_id ||
                            swapSheetData.currentItem.menu_item_id) && (
                          <span className="text-[10px] text-[#75604F] font-semibold">
                            Default combo flavour
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-2">
                      <span className="text-xs font-bold text-[#75604F]">
                        {formatPrice(opt.price)}
                      </span>
                      <div
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                          isSelected
                            ? 'border-[#CE5535] bg-[#CE5535] text-white'
                            : 'border-[#EADFC7] bg-white'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SCREEN 5a: Order Type Selection Sheet */}
      {isOrderTypeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#2B1A12]/60 backdrop-blur-xs p-0 animate-in fade-in duration-200">
          <div className="bg-[#FFFEF7] w-full max-w-[430px] rounded-t-[32px] border-t border-[#EADFC7] p-6 pb-8 shadow-2xl relative animate-in slide-in-from-bottom duration-250 space-y-6">
            {/* Sheet Handle */}
            <div className="w-12 h-1.5 rounded-full bg-[#EADFC7] mx-auto mb-2" />

            {/* Header: Heading + Close Button */}
            <div className="flex items-start justify-between gap-3">
              <h3 className="font-display text-[22px] font-extrabold text-[#2B1A12] leading-tight">
                How would you like your order?
              </h3>
              <button
                type="button"
                onClick={() => setIsOrderTypeModalOpen(false)}
                className="w-9 h-9 rounded-full bg-[#F4E7CC] flex items-center justify-center text-[#2B1A12] hover:bg-[#EBD8B7] transition-colors shrink-0"
                aria-label="Close"
              >
                <X className="w-4 h-4 stroke-[2.5]" />
              </button>
            </div>

            {/* Side-by-side image selector */}
            <div
              className="w-full flex items-center justify-center gap-2.5"
              role="tablist"
              aria-label="Order mode"
            >
              {/* Pickup Image Button */}
              <button
                type="button"
                role="tab"
                aria-label="Pickup"
                aria-selected={pendingOrderType === 'pickup'}
                onClick={() => setPendingOrderType('pickup')}
                className={cn(
                  'w-[45%] aspect-[5/4] rounded-[12px] overflow-hidden bg-transparent cursor-pointer transition-all duration-200 focus:outline-none',
                  pendingOrderType === 'pickup'
                    ? 'opacity-100 border-b-[3px] border-[#E65100] shadow-[0_4px_12px_rgba(0,0,0,0.16)]'
                    : 'opacity-50 border-b-[3px] border-transparent'
                )}
              >
                <img
                  src="/images/pickup-selector.png"
                  alt="Pickup"
                  className="w-full h-full object-contain bg-transparent block"
                />
              </button>

              {/* Dine In Image Button */}
              <button
                type="button"
                role="tab"
                aria-label="Dine In"
                aria-selected={pendingOrderType === 'dine_in'}
                onClick={() => setPendingOrderType('dine_in')}
                className={cn(
                  'w-[45%] aspect-[5/4] rounded-[12px] overflow-hidden bg-transparent cursor-pointer transition-all duration-200 focus:outline-none',
                  pendingOrderType === 'dine_in'
                    ? 'opacity-100 border-b-[3px] border-[#E65100] shadow-[0_4px_12px_rgba(0,0,0,0.16)]'
                    : 'opacity-50 border-b-[3px] border-transparent'
                )}
              >
                <img
                  src="/images/dinein-selector.png"
                  alt="Dine In"
                  className="w-full h-full object-contain bg-transparent block"
                />
              </button>
            </div>

            {/* Continue Button */}
            <button
              type="button"
              disabled={!pendingOrderType}
              onClick={() => {
                if (!pendingOrderType) return;
                setOrderType(pendingOrderType);
                setIsOrderTypeModalOpen(false);
                setIsPhoneModalOpen(true);
              }}
              className="w-full h-[56px] rounded-[20px] bg-[#CE5535] text-[#FDFBEA] font-extrabold text-[16px] flex items-center justify-center shadow-[0_10px_24px_rgba(206,85,53,0.25)] hover:bg-[#A8401F] active:scale-[0.98] transition-all disabled:bg-[#EADFC7] disabled:text-[#75604F]/60 disabled:shadow-none disabled:pointer-events-none"
            >
              Continue
            </button>
          </div>
        </div>
      )}

      {/* SCREEN 5b: Phone Number Bottom Sheet */}
      {isPhoneModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#2B1A12]/60 backdrop-blur-xs p-0 animate-in fade-in duration-200">
          <div className="bg-[#FFFEF7] w-full max-w-[430px] rounded-t-[32px] border-t border-[#EADFC7] p-6 shadow-2xl relative animate-in slide-in-from-bottom duration-250">
            {/* Sheet Handle */}
            <div className="w-12 h-1.5 rounded-full bg-[#EADFC7] mx-auto mb-4" />

            {/* Top row: Title and close button */}
            <div className="flex items-start justify-between gap-3 mb-1">
              <div>
                <h3 className="font-display text-[24px] font-extrabold text-[#2B1A12] leading-tight">
                  Enter your phone<br />number
                </h3>
              </div>
              <button
                onClick={() => {
                  if (!submitting) {
                    setIsPhoneModalOpen(false);
                    setErrorMsg('');
                  }
                }}
                disabled={submitting}
                className="w-9 h-9 rounded-full bg-[#F4E7CC] flex items-center justify-center text-[#2B1A12] hover:bg-[#EBD8B7] transition-colors"
                aria-label="Close"
              >
                <X className="w-4 h-4 stroke-[2.5]" />
              </button>
            </div>

            <p className="text-xs text-[#75604F] font-medium leading-relaxed mb-5">
              We'll send order updates and your pickup code on WhatsApp.
            </p>

            {/* Phone Input with +91 prefix block */}
            <div className="mb-3">
              <div className="relative flex items-center h-[56px] rounded-[18px] bg-[#FFFEF7] border-2 border-[#CE5535] overflow-hidden shadow-xs">
                {/* +91 Block */}
                <div className="h-full px-4 bg-[#FBEDE3] border-r border-[#CE5535]/30 flex items-center justify-center text-[18px] font-extrabold text-[#2B1A12] select-none">
                  +91
                </div>

                {/* Numeric Input (max 10 digits) */}
                <input
                  type="tel"
                  data-clarity-unmask="true"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={phone}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 10);
                    setPhone(digits);
                    setErrorMsg('');
                  }}
                  disabled={submitting}
                  placeholder="9876543210"
                  autoFocus
                  className="w-full h-full px-4 text-[20px] font-extrabold text-[#2B1A12] placeholder:text-[#75604F]/40 focus:outline-none bg-transparent tracking-wide"
                />
              </div>

              {/* Live Counter underneath */}
              <div className="flex items-center justify-between mt-2 px-1">
                <span
                  className={`text-xs font-bold flex items-center gap-1 ${
                    cleanPhone.length === 10 && isPhoneValid
                      ? 'text-[#2F7A3E]'
                      : 'text-[#75604F]'
                  }`}
                >
                  {cleanPhone.length === 10 && isPhoneValid ? (
                    <>
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                      <span>10/10 digits entered</span>
                    </>
                  ) : (
                    <span>{cleanPhone.length}/10 digits</span>
                  )}
                </span>
              </div>
            </div>

            {/* Inline Error Message if failed */}
            {errorMsg && (
              <div className="p-3 rounded-[14px] bg-[#FDF0F0] border border-[#BA1A1A]/30 text-[#BA1A1A] text-xs font-bold mb-4">
                {errorMsg}
              </div>
            )}

            {/* Spinner button row while submitting */}
            {submitting ? (
              <div className="w-full h-[54px] rounded-[20px] bg-[#F4E7CC] text-[#2B1A12] font-extrabold text-sm flex items-center justify-center gap-2 mb-2">
                <Loader2 className="w-4 h-4 animate-spin stroke-[2.5]" />
                <span>Opening secure payment…</span>
              </div>
            ) : (
              <div className="text-center py-2">
                <p className="text-[11px] text-[#75604F] font-medium">
                  Payment opens automatically once all 10 digits are typed.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
