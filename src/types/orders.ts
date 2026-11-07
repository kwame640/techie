export interface OrderLineView {
  productId: string;
  name: string;
  image: string;
  businessId: string;
  businessName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface OrderQuote {
  currency: string;
  deliveryMethod: 'home' | 'pickup';
  lines: Array<OrderLineView & { businessPhone?: string; pickupLocation?: string; originalUnitPrice?: number | null; availableStock: number }>;
  subtotal: number;
  deliveryFee: number;
  total: number;
}

export interface OrderDelivery {
  method: 'home' | 'pickup';
  region: string;
  city: string;
  area: string;
  streetAddress: string;
  digitalAddress?: string;
  landmark?: string;
  notes?: string;
}

/**
 * pending     — order created; no Bachs checkout session opened yet.
 * processing  — a hosted Bachs checkout is open; waiting for the customer to pay.
 * paid        — Bachs confirmed the payment; stock has been reserved.
 * failed      — the checkout expired, was cancelled, or the payment failed.
 * attention   — money was received but cannot be fulfilled automatically
 *               (stock gone or amount mismatch). Requires a human/refund.
 */
export type OrderPaymentStatus = 'pending' | 'processing' | 'paid' | 'failed' | 'attention';

export interface OrderView {
  id: string;
  orderNumber: string;
  createdAt: string;
  updatedAt: string;
  currency: string;
  customer: { name: string; phone: string; email: string };
  items: OrderLineView[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  paymentStatus: OrderPaymentStatus;
  paymentChannel: 'bachs' | 'mobile_money' | 'card' | null;
  paymentProvider: string | null;
  /** Payment rail when known, e.g. MOMO_GHS or card. */
  paymentMethod: string | null;
  paymentPhone: string | null;
  paymentReference: string | null;
  paymentCheckoutId: string | null;
  /** Hosted Bachs checkout URL for this payment attempt. */
  checkoutUrl: string | null;
  paymentLink: string | null;
  paymentLinkCreatedAt: string | null;
  paymentLinkExpiresAt: string | null;
  paymentTransactionId: string | null;
  paymentCheckedAt: string | null;
  paymentAttempts: number;
  amountPaid: number | null;
  paymentVerifiedAt: string | null;
  paymentVerifiedBy: string | null;
  failureReason: string | null;
  orderStatus: 'new' | 'confirmed' | 'cancelled';
  delivery: OrderDelivery;
}

export interface PaymentSettings {
  method: 'bachs';
  providerName: string;
  enabled: boolean;
  mode: 'sandbox' | 'live';
  currency: string;
  paymentMethods: string[];
  webhookConfigured: boolean;
  missing: string[];
}

export interface AdminPaymentSettings extends PaymentSettings {
  apiKeySet: boolean;
  webhookSecretSet: boolean;
  apiBaseUrl: string;
  webhookUrl: string | null;
  webhookSecure: boolean;
  paymentMethodTypes: string[];
  checkoutExpiresMinutes: number;
}

export interface PaymentVerificationResult {
  success: boolean;
  order: OrderView;
  state: 'paid' | 'pending' | 'failed' | 'attention' | 'unavailable';
  message?: string;
}
