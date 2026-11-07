import {
  getCatalogueMeta,
  getProduct,
  getBusiness,
  getDeliveryFeePesewas,
  hydrateStock,
} from '../models/productCatalogModel.js';
import {
  createOrder as persistOrder,
  finalizePaidOrder,
  getOrderById,
  getOrderByCheckoutId,
  findByIdempotencyKey,
  getOrderByReference,
  orderStoreInfo,
  updateOrder,
  listOrders as listStoredOrders,
  listOrdersByPaymentStatus,
  newOrderId,
} from '../models/orderModel.js';
import {
  adminBachsSettings,
  createCheckoutSession,
  getBachsConfig,
  isBachsConfigured,
  normalizeCheckoutSession,
  publicBachsSettings,
  retrieveCheckoutSession,
  toE164,
  verifyBachsSignature,
} from '../services/bachsService.js';
import { randomBytes } from 'crypto';

const MAX_ITEMS = 20;
const MAX_QUANTITY = 99;

// A hosted checkout is reused while it is still open. A customer never needs
// more than a handful of sessions for one order, and the reference must be
// unique forever on Bachs' side.
const MAX_PAYMENT_ATTEMPTS = 5;
const PAYMENT_LINK_MIN_INTERVAL_MS = 20 * 1000;
const MAX_PROCESSED_EVENTS = 50;

function httpError(status, message, code, details) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.details = details;
  return error;
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function normalizePhone(value) {
  return String(value || '').replace(/[^\d+]/g, '');
}

function isPhone(value) {
  const phone = normalizePhone(value);
  return /^0\d{9}$/.test(phone) || /^233\d{9}$/.test(phone) || /^\+233\d{9}$/.test(phone);
}

function normalizeItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw httpError(400, 'Your order is empty.', 'EMPTY_ORDER');
  }
  if (rawItems.length > MAX_ITEMS) {
    throw httpError(400, `An order can contain at most ${MAX_ITEMS} different products.`, 'TOO_MANY_ITEMS');
  }

  const merged = new Map();
  for (const raw of rawItems) {
    const productId = String(raw?.productId || '').trim();
    const quantity = Number(raw?.quantity);
    if (!productId) {
      throw httpError(400, 'Each order item needs a product.', 'INVALID_ITEM');
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      throw httpError(400, `Quantity must be a whole number between 1 and ${MAX_QUANTITY}.`, 'INVALID_QUANTITY');
    }
    merged.set(productId, (merged.get(productId) || 0) + quantity);
  }
  return [...merged.entries()].map(([productId, quantity]) => ({ productId, quantity }));
}

function normalizeDelivery(rawDelivery) {
  const method = rawDelivery?.method === 'pickup' ? 'pickup' : 'home';
  return {
    method,
    region: String(rawDelivery?.region || '').trim(),
    city: String(rawDelivery?.city || '').trim(),
    area: String(rawDelivery?.area || '').trim(),
    streetAddress: String(rawDelivery?.streetAddress || '').trim(),
    digitalAddress: String(rawDelivery?.digitalAddress || '').trim(),
    landmark: String(rawDelivery?.landmark || '').trim(),
    notes: String(rawDelivery?.notes || '').trim(),
  };
}

function validateDelivery(delivery) {
  if (delivery.method === 'pickup') return;
  const missing = [];
  if (!delivery.region) missing.push('region');
  if (!delivery.city) missing.push('city');
  if (!delivery.area) missing.push('area');
  if (!delivery.streetAddress) missing.push('street address');
  if (missing.length) {
    throw httpError(400, `Please provide your delivery ${missing.join(', ')}.`, 'INVALID_DELIVERY');
  }
}

function buildQuote(items, deliveryMethod) {
  const currency = getCatalogueMeta().currency || 'GHS';
  const lines = [];

  for (const item of items) {
    const product = getProduct(item.productId);
    if (!product) {
      throw httpError(400, 'One of the products in your order is no longer available.', 'PRODUCT_UNAVAILABLE', {
        productId: item.productId,
      });
    }
    if (product.status !== 'active') {
      throw httpError(400, `${product.name} is not available for sale right now.`, 'PRODUCT_UNAVAILABLE', {
        productId: product.id,
      });
    }
    if (product.stock < item.quantity) {
      throw httpError(409, product.stock === 0
        ? `${product.name} is out of stock.`
        : `Only ${product.stock} of ${product.name} left in stock.`, 'INSUFFICIENT_STOCK', {
        productId: product.id,
        available: product.stock,
      });
    }
    if (!(product.pricePesewas > 0)) {
      throw httpError(400, `${product.name} does not have a valid price.`, 'INVALID_PRICE', {
        productId: product.id,
      });
    }

    const business = getBusiness(product.businessId);
    lines.push({
      productId: product.id,
      name: product.name,
      image: product.image,
      businessId: product.businessId,
      businessName: product.businessName,
      businessPhone: business?.phone || '',
      pickupLocation: business?.pickupLocation || '',
      quantity: item.quantity,
      unitPricePesewas: product.pricePesewas,
      originalPricePesewas: product.originalPricePesewas,
      lineTotalPesewas: product.pricePesewas * item.quantity,
      availableStock: product.stock,
    });
  }

  const subtotalPesewas = lines.reduce((sum, line) => sum + line.lineTotalPesewas, 0);
  const deliveryFeePesewas = getDeliveryFeePesewas(deliveryMethod);
  const totalPesewas = subtotalPesewas + deliveryFeePesewas;

  return { currency, lines, subtotalPesewas, deliveryFeePesewas, totalPesewas };
}

function toGhs(pesewas) {
  return Math.round(Number(pesewas || 0)) / 100;
}

function publicQuote(quote, deliveryMethod) {
  return {
    currency: quote.currency,
    deliveryMethod,
    lines: quote.lines.map((line) => ({
      productId: line.productId,
      name: line.name,
      image: line.image,
      businessId: line.businessId,
      businessName: line.businessName,
      businessPhone: line.businessPhone,
      pickupLocation: line.pickupLocation,
      quantity: line.quantity,
      unitPrice: toGhs(line.unitPricePesewas),
      originalUnitPrice: line.originalPricePesewas ? toGhs(line.originalPricePesewas) : null,
      lineTotal: toGhs(line.lineTotalPesewas),
      availableStock: line.availableStock,
    })),
    subtotal: toGhs(quote.subtotalPesewas),
    deliveryFee: toGhs(quote.deliveryFeePesewas),
    total: toGhs(quote.totalPesewas),
  };
}

export function publicOrder(order) {
  if (!order) return null;
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    currency: order.currency || 'GHS',
    customer: {
      name: order.customerName,
      phone: order.customerPhone,
      email: order.customerEmail,
    },
    items: (order.items || []).map((item) => ({
      productId: item.productId,
      name: item.productName,
      image: item.productImage,
      businessId: item.businessId,
      businessName: item.businessName,
      quantity: item.quantity,
      unitPrice: toGhs(item.unitPricePesewas),
      lineTotal: toGhs(item.lineTotalPesewas),
    })),
    subtotal: toGhs(order.subtotalPesewas),
    deliveryFee: toGhs(order.deliveryFeePesewas),
    total: toGhs(order.totalPesewas),
    paymentStatus: order.paymentStatus,
    paymentChannel: order.paymentChannel || null,
    paymentProvider: order.paymentProvider || null,
    paymentMethod: order.paymentMethod || null,
    paymentPhone: order.paymentPhone || null,
    paymentReference: order.paymentReference || order.orderNumber || null,
    paymentCheckoutId: order.paymentCheckoutId || null,
    checkoutUrl: order.paymentLink || null,
    paymentLink: order.paymentLink || null,
    paymentLinkCreatedAt: order.paymentLinkCreatedAt || null,
    paymentLinkExpiresAt: order.paymentLinkExpiresAt || null,
    paymentTransactionId: order.paymentTransactionId || null,
    paymentCheckedAt: order.paymentCheckedAt || null,
    paymentAttempts: Number(order.paymentAttempts) || 0,
    amountPaid: order.amountPaidPesewas ? toGhs(order.amountPaidPesewas) : null,
    paymentVerifiedAt: order.paymentVerifiedAt || null,
    paymentVerifiedBy: order.paymentVerifiedBy || null,
    failureReason: order.failureReason || null,
    orderStatus: order.orderStatus,
    delivery: order.delivery,
  };
}

export async function quoteOrder(req, res) {
  try {
    await hydrateStock();
    const items = normalizeItems(req.body?.items);
    const deliveryMethod = req.body?.deliveryMethod === 'pickup' ? 'pickup' : 'home';
    const quote = buildQuote(items, deliveryMethod);
    return res.json({ success: true, quote: publicQuote(quote, deliveryMethod) });
  } catch (error) {
    return sendError(res, error);
  }
}

export async function createOrder(req, res) {
  try {
    const idempotencyKey = String(req.body?.idempotencyKey || '').trim();
    if (idempotencyKey) {
      const existing = await findByIdempotencyKey(idempotencyKey);
      if (existing) {
        return res.status(200).json({ success: true, order: publicOrder(existing), reused: true });
      }
    }

    if (!isBachsConfigured()) {
      throw httpError(
        503,
        'Card and mobile money payments are not set up yet. Please contact NKAY to complete this order.',
        'PAYMENTS_NOT_CONFIGURED',
        { missing: getBachsConfig().missing }
      );
    }

    // Fail closed on serverless: /tmp is not shared between instances and is
    // wiped on redeploy, so an order created there could disappear after the
    // customer has paid.
    const store = orderStoreInfo();
    if (process.env.VERCEL && !store.durable) {
      throw httpError(
        503,
        'Checkout is temporarily unavailable. Please contact NKAY to complete this order.',
        'ORDER_STORAGE_NOT_CONFIGURED',
        { storage: store.mode }
      );
    }

    await hydrateStock();
    const items = normalizeItems(req.body?.items);
    const customerName = String(req.body?.customer?.name || '').trim();
    const customerPhone = String(req.body?.customer?.phone || '').trim();
    const customerEmail = String(req.body?.customer?.email || '').trim().toLowerCase();
    const delivery = normalizeDelivery(req.body?.delivery);
    const customerId = String(req.body?.customer?.id || '').trim();

    const fieldErrors = {};
    if (customerName.length < 2) fieldErrors.name = 'Enter your full name.';
    if (!isPhone(customerPhone)) fieldErrors.phone = 'Enter a valid Ghana phone number.';
    if (!isEmail(customerEmail)) fieldErrors.email = 'Enter a valid email address.';
    if (Object.keys(fieldErrors).length) {
      throw httpError(400, 'Please check your contact details.', 'INVALID_CUSTOMER', fieldErrors);
    }
    validateDelivery(delivery);

    if (delivery.method === 'home' && !delivery.region) {
      throw httpError(400, 'Please choose a delivery region.', 'INVALID_DELIVERY');
    }

    const quote = buildQuote(items, delivery.method);
    const orderId = newOrderId();

    const order = await persistOrder({
      id: orderId,
      customerId: customerId || null,
      customerName,
      customerPhone: normalizePhone(customerPhone),
      customerEmail,
      items: quote.lines.map((line) => ({
        productId: line.productId,
        productName: line.name,
        productImage: line.image,
        businessId: line.businessId,
        businessName: line.businessName,
        quantity: line.quantity,
        unitPricePesewas: line.unitPricePesewas,
        lineTotalPesewas: line.lineTotalPesewas,
      })),
      subtotalPesewas: quote.subtotalPesewas,
      deliveryFeePesewas: quote.deliveryFeePesewas,
      totalPesewas: quote.totalPesewas,
      currency: quote.currency,
      delivery,
      idempotencyKey: idempotencyKey || null,
      paymentStatus: 'pending',
      orderStatus: 'new',
      paymentChannel: 'bachs',
      paymentProvider: 'bachs',
      paymentMethod: null,
      paymentPhone: null,
      paymentReference: null,
      paymentReferences: [],
      paymentCheckoutId: null,
      paymentCheckoutIds: [],
      paymentEventIds: [],
      paymentLink: null,
      paymentLinkCreatedAt: null,
      paymentLinkExpiresAt: null,
      paymentTransactionId: null,
      paymentCheckedAt: null,
      paymentAttempts: 0,
      amountPaidPesewas: null,
      paymentCurrency: null,
      paymentVerifiedAt: null,
      paymentVerifiedBy: null,
      paidAt: null,
      stockReservedAt: null,
      failureReason: null,
    });

    return res.status(201).json({ success: true, order: publicOrder(order) });
  } catch (error) {
    return sendError(res, error);
  }
}

export async function getOrder(req, res) {
  const order = await getOrderById(String(req.params.id || ''));
  if (!order) {
    return res.status(404).json({ success: false, error: 'Order not found.', code: 'ORDER_NOT_FOUND' });
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ success: true, order: publicOrder(order) });
}

export async function listCustomerOrders(req, res) {
  // Orders are looked up by their unguessable ID (a capability token), which
  // lets guests see the orders they created without exposing other customers'
  // data by email.
  const ids = String(req.query.ids || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, 50);
  const orders = (await Promise.all(ids.map((id) => getOrderById(id))))
    .filter(Boolean)
    .map(publicOrder);
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ success: true, orders });
}

export function getPaymentSettings(_req, res) {
  return res.json({ success: true, settings: publicBachsSettings() });
}

export function getAdminPaymentSettings(_req, res) {
  return res.json({ success: true, settings: adminBachsSettings() });
}

function paymentReferenceMatches(order, reference) {
  const needle = String(reference || '').trim();
  if (!needle) return false;
  if (needle === order.orderNumber) return true;
  if (needle === order.paymentReference) return true;
  return Array.isArray(order.paymentReferences) && order.paymentReferences.includes(needle);
}

function paymentCheckoutIdMatches(order, checkoutId) {
  const needle = String(checkoutId || '').trim();
  if (!needle) return false;
  if (needle === order.paymentCheckoutId) return true;
  return Array.isArray(order.paymentCheckoutIds) && order.paymentCheckoutIds.includes(needle);
}

/**
 * Resolves the Bachs checkout id to query for this order. An id supplied by
 * the browser/webhook is only accepted when it belongs to this order, so one
 * customer can never trigger a lookup against another.
 */
function resolveCheckoutId(order, suppliedCheckoutId) {
  const supplied = String(suppliedCheckoutId || '').trim();
  if (supplied) {
    if (!paymentCheckoutIdMatches(order, supplied)) {
      throw httpError(400, 'The checkout id does not match this order.', 'PAYMENT_CHECKOUT_MISMATCH');
    }
    return supplied;
  }
  return String(order.paymentCheckoutId || '').trim();
}

function pesewasFromAmount(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed * 100);
}

/**
 * Applies a Bachs-verified paid result to an order.
 *
 * The final "is it paid?" check, stock decrement and order write happen inside
 * one Firestore transaction (see finalizePaidOrder). Two webhooks or a webhook
 * plus a status poll arriving at the same moment on different serverless
 * instances therefore serialise: one commits, the other sees
 * `paymentStatus: 'paid'` and leaves inventory alone.
 *
 * `verification` comes from the Bachs checkout-session API (or a verified
 * webhook when no checkout id exists), never from a browser redirect or query
 * string.
 */
async function applyVerifiedPayment(orderId, verification, actor) {
  const current = await getOrderById(orderId);
  if (!current) return { order: null, state: 'missing', message: 'Order not found.' };
  if (current.paymentStatus === 'paid') {
    return { order: current, state: 'paid', message: 'Payment was already confirmed.' };
  }
  if (verification.state !== 'paid') {
    return { order: current, state: verification.state, message: 'Payment is not confirmed yet.' };
  }

  const nowIso = new Date().toISOString();
  const transactionId = verification.transactionId || current.paymentTransactionId || null;
  const paidPesewas = Number.isFinite(verification.amountPesewas) ? verification.amountPesewas : null;
  const currency = String(verification.currency || '').toUpperCase();
  const expectedPesewas = Math.round(Number(current.totalPesewas) || 0);
  const expectedCurrency = String(getBachsConfig().currency || current.currency || 'GHS').toUpperCase();

  const mismatchReason = (() => {
    if (!(paidPesewas > 0)) {
      return 'Bachs confirmed a payment but did not return a valid amount. Please contact NKAY support — do not pay again.';
    }
    if (currency !== expectedCurrency) {
      return `Bachs confirmed a payment in ${currency || 'an unknown currency'} instead of ${expectedCurrency}. Please contact NKAY support — do not pay again.`;
    }
    if (paidPesewas !== expectedPesewas) {
      return `Bachs confirmed ${toGhs(paidPesewas)} but this order total is ${toGhs(expectedPesewas)}. Please contact NKAY support — do not pay again.`;
    }
    return '';
  })();

  const paymentDetails = {
    paymentProvider: 'bachs',
    paymentChannel: 'bachs',
    paymentMethod: verification.paymentMethod || current.paymentMethod || 'bachs',
    paymentTransactionId: transactionId,
    paymentCheckoutId: verification.checkoutId || current.paymentCheckoutId || null,
    amountPaidPesewas: paidPesewas || null,
    paymentCurrency: currency || null,
    paymentCheckedAt: nowIso,
    paymentVerifiedAt: nowIso,
    paymentVerifiedBy: actor,
  };

  if (mismatchReason) {
    const updated = await updateOrder(current.id, {
      ...paymentDetails,
      paymentStatus: 'attention',
      orderStatus: 'new',
      failureReason: mismatchReason,
    });
    return { order: updated, state: 'attention', message: mismatchReason };
  }

  // The customer really did pay. Stock is only decremented now, and only once.
  const result = await finalizePaidOrder(current.id, paymentDetails, current.items || []);
  if (result.state === 'missing') {
    return { order: null, state: 'missing', message: 'Order not found.' };
  }
  if (result.state === 'already_paid') {
    return { order: result.order, state: 'paid', message: 'Payment was already confirmed.' };
  }
  if (result.state === 'attention') {
    return { order: result.order, state: 'attention', message: result.reason };
  }
  return { order: result.order, state: 'paid', message: 'Payment confirmed.' };
}

/**
 * Re-queries Bachs and records the authoritative result for an order.
 * Never trusts a redirect, a query string, or a webhook body on its own.
 */
async function verifyPaymentForOrder(order, actor, { checkoutId } = {}) {
  const resolvedCheckoutId = resolveCheckoutId(order, checkoutId);
  if (!resolvedCheckoutId) {
    return {
      order,
      state: 'pending',
      message: 'This order has no checkout session yet. Start the payment again.',
    };
  }

  const lookup = await retrieveCheckoutSession(resolvedCheckoutId);

  if (!lookup.ok) {
    if (lookup.reason === 'not_configured') {
      return { order, state: 'unavailable', message: 'Bachs is not configured on this server.' };
    }
    if (lookup.reason === 'credentials') {
      return {
        order,
        state: 'unavailable',
        message: 'Bachs rejected this server’s API key. Contact NKAY support with your order number.',
      };
    }
    if (lookup.reason === 'not_found') {
      return {
        order,
        state: 'pending',
        message: 'Bachs has not registered this checkout session yet. We will keep checking.',
      };
    }
    // Network/provider trouble is temporary: keep the order exactly as it is
    // and let the next poll, webhook or reconciler try again.
    return {
      order,
      state: 'unavailable',
      message: 'We could not reach Bachs to confirm this payment yet. This page will keep checking.',
    };
  }

  const verification = normalizeCheckoutSession(lookup.session);

  if (verification.checkoutId && verification.checkoutId !== resolvedCheckoutId) {
    const reason = 'Bachs returned payment details for a different checkout. Please contact NKAY support — do not pay again.';
    const updated = await updateOrder(order.id, {
      paymentStatus: 'attention',
      paymentCheckedAt: new Date().toISOString(),
      failureReason: reason,
    });
    return { order: updated, state: 'attention', message: reason };
  }

  if (verification.orderReference && !paymentReferenceMatches(order, verification.orderReference)) {
    const reason = 'Bachs returned payment details that do not match this order. Please contact NKAY support — do not pay again.';
    const updated = await updateOrder(order.id, {
      paymentStatus: 'attention',
      paymentCheckedAt: new Date().toISOString(),
      failureReason: reason,
    });
    return { order: updated, state: 'attention', message: reason };
  }

  const withCheckout = { ...verification, checkoutId: resolvedCheckoutId };

  if (verification.state === 'paid') {
    return applyVerifiedPayment(order.id, withCheckout, actor);
  }

  const nowIso = new Date().toISOString();
  const transactionDetails = {
    paymentProvider: 'bachs',
    paymentChannel: 'bachs',
    paymentMethod: verification.paymentMethod || order.paymentMethod || 'bachs',
    paymentTransactionId: verification.transactionId || order.paymentTransactionId || null,
    paymentCheckoutId: resolvedCheckoutId,
    paymentCheckedAt: nowIso,
  };

  const expiresAt = verification.expiresAt
    ? Date.parse(verification.expiresAt)
    : order.paymentLinkExpiresAt
      ? Date.parse(order.paymentLinkExpiresAt)
      : 0;
  const sessionExpired = Boolean(
    expiresAt && expiresAt < Date.now() && verification.checkoutStatus === 'open'
  );

  if (verification.state === 'failed' || sessionExpired) {
    const reason = (() => {
      if (verification.checkoutStatus === 'expired' || sessionExpired) {
        return 'The secure checkout expired. You can start a new payment — you have not been charged.';
      }
      if (['cancelled', 'canceled'].includes(verification.checkoutStatus)) {
        return 'The secure checkout was cancelled. You can start a new payment — you have not been charged.';
      }
      return 'The payment was not completed. You can try again — you have not been charged.';
    })();
    const updated = await updateOrder(order.id, {
      ...transactionDetails,
      paymentStatus: 'failed',
      orderStatus: 'new',
      failureReason: reason,
    });
    return { order: updated, state: 'failed', message: reason };
  }

  // Pending or an unrecognised result: Bachs has not reached a final state.
  // Record the check so the UI and reconciler can see progress without
  // changing the outcome.
  const updated = await updateOrder(order.id, transactionDetails);
  return {
    order: updated,
    state: 'pending',
    message: 'Waiting for Bachs to confirm your payment.',
  };
}

function newPaymentReference(orderNumber) {
  return `${orderNumber}-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`;
}

export async function initiateOrderPayment(req, res) {
  try {
    const order = await getOrderById(String(req.params.id || '').trim());
    if (!order) {
      throw httpError(404, 'Order not found.', 'ORDER_NOT_FOUND');
    }
    if (order.paymentStatus === 'paid') {
      return res.json({ success: true, order: publicOrder(order), alreadyPaid: true });
    }
    if (order.paymentStatus === 'attention') {
      throw httpError(
        409,
        order.failureReason || 'This payment needs NKAY support to review it. Please do not pay again.',
        'PAYMENT_NEEDS_ATTENTION'
      );
    }
    if (!isBachsConfigured()) {
      throw httpError(
        503,
        'Card and mobile money payments are not set up yet. Please contact NKAY to complete this order.',
        'PAYMENTS_NOT_CONFIGURED',
        { missing: getBachsConfig().missing }
      );
    }

    const config = getBachsConfig();
    const now = Date.now();
    const attempts = Number(order.paymentAttempts) || 0;
    const expiresAt = order.paymentLinkExpiresAt ? Date.parse(order.paymentLinkExpiresAt) : 0;
    const liveCheckout = Boolean(
      order.paymentStatus === 'processing' &&
        order.paymentCheckoutId &&
        order.paymentLink &&
        (!expiresAt || expiresAt > now)
    );

    // Reuse an open hosted checkout instead of creating a second session.
    if (liveCheckout) {
      return res.json({
        success: true,
        order: publicOrder(order),
        state: 'processing',
        reused: true,
        checkoutUrl: order.paymentLink,
        checkoutId: order.paymentCheckoutId,
        message: 'Your secure checkout is still open. Continue there to complete payment.',
      });
    }

    if (attempts >= MAX_PAYMENT_ATTEMPTS) {
      throw httpError(
        429,
        'Too many payment attempts for this order. Contact NKAY support with your order number.',
        'TOO_MANY_PAYMENT_ATTEMPTS'
      );
    }

    const lastCreatedAt = order.paymentLinkCreatedAt ? Date.parse(order.paymentLinkCreatedAt) : 0;
    if (lastCreatedAt && now - lastCreatedAt < PAYMENT_LINK_MIN_INTERVAL_MS) {
      const waitSec = Math.max(1, Math.ceil((PAYMENT_LINK_MIN_INTERVAL_MS - (now - lastCreatedAt)) / 1000));
      throw httpError(
        429,
        `Please wait ${waitSec} seconds before starting another payment.`,
        'PAYMENT_LINK_COOLDOWN',
        { waitSec }
      );
    }

    if (!config.appUrl) {
      throw httpError(
        503,
        'Checkout redirect URLs are not configured. Please contact NKAY to complete this order.',
        'PAYMENT_REDIRECT_NOT_CONFIGURED'
      );
    }

    const txRef = newPaymentReference(order.orderNumber);
    // The Bachs reference is persisted BEFORE the session is created so a
    // retry after a lost response can still be matched by a webhook.
    const createdIso = new Date().toISOString();
    const previousReferences = Array.isArray(order.paymentReferences) ? order.paymentReferences : [];
    const successUrl = `${config.appUrl}/order/${encodeURIComponent(order.id)}`;
    const cancelUrl = `${config.appUrl}/order/${encodeURIComponent(order.id)}?payment=cancelled`;

    const prepared = await updateOrder(order.id, {
      paymentProvider: 'bachs',
      paymentChannel: 'bachs',
      paymentMethod: config.paymentMethodTypes[0] || 'bachs',
      paymentPhone: null,
      paymentReference: txRef,
      paymentReferences: [...new Set([...previousReferences, txRef])],
      paymentCheckedAt: createdIso,
      paymentAttempts: attempts + 1,
      failureReason: null,
    });

    let created;
    try {
      created = await createCheckoutSession({
        reference: txRef,
        amountPesewas: order.totalPesewas,
        currency: config.currency || order.currency || 'GHS',
        orderNumber: order.orderNumber,
        customerEmail: order.customerEmail,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        successUrl,
        cancelUrl,
        metadata: { order_id: order.id, order_number: order.orderNumber },
      });
    } catch (error) {
      // No checkout URL reached the browser, so the customer cannot have paid
      // this attempt. Record the failure and let them start a new session.
      await updateOrder(order.id, {
        paymentStatus: 'failed',
        orderStatus: 'new',
        paymentCheckedAt: new Date().toISOString(),
        failureReason: error.message || 'Bachs rejected the checkout request.',
      });
      throw error;
    }

    const previousCheckoutIds = Array.isArray(order.paymentCheckoutIds) ? order.paymentCheckoutIds : [];
    const updated = await updateOrder(order.id, {
      paymentStatus: 'processing',
      orderStatus: 'new',
      paymentProvider: 'bachs',
      paymentChannel: 'bachs',
      paymentMethod: config.paymentMethodTypes[0] || 'bachs',
      paymentCheckoutId: created.checkoutId,
      paymentCheckoutIds: [...new Set([...previousCheckoutIds, created.checkoutId])],
      paymentLink: created.checkoutUrl,
      paymentLinkCreatedAt: created.createdAt || createdIso,
      paymentLinkExpiresAt: created.expiresAt || new Date(now + config.expiresMinutes * 60 * 1000).toISOString(),
      paymentTransactionId: null,
      paymentCheckedAt: new Date().toISOString(),
      failureReason: null,
    });

    return res.status(201).json({
      success: true,
      order: publicOrder(updated || prepared || order),
      checkoutUrl: created.checkoutUrl,
      checkoutId: created.checkoutId,
      state: 'processing',
      message: 'Continue to the secure Bachs checkout to complete your payment.',
    });
  } catch (error) {
    return sendError(res, error);
  }
}

export async function verifyOrderPayment(req, res) {
  try {
    const order = await getOrderById(String(req.params.id || '').trim());
    if (!order) {
      throw httpError(404, 'Order not found.', 'ORDER_NOT_FOUND');
    }
    if (order.paymentStatus === 'paid') {
      return res.json({ success: true, order: publicOrder(order), state: 'paid', message: 'Payment confirmed.' });
    }
    if (!isBachsConfigured()) {
      throw httpError(
        503,
        'Card and mobile money payments are not set up yet. Please contact NKAY to complete this order.',
        'PAYMENTS_NOT_CONFIGURED'
      );
    }

    const checkoutId = String(req.body?.checkoutId || req.body?.checkout_id || '').trim();
    const result = await verifyPaymentForOrder(order, 'bachs-checkout', { checkoutId });
    return res.json({
      success: true,
      order: publicOrder(result.order),
      state: result.state,
      message: result.message,
    });
  } catch (error) {
    return sendError(res, error);
  }
}

export async function recheckOrderPayment(req, res) {
  try {
    const order = await getOrderById(String(req.params.id || '').trim());
    if (!order) {
      throw httpError(404, 'Order not found.', 'ORDER_NOT_FOUND');
    }
    if (!isBachsConfigured()) {
      throw httpError(
        503,
        'Bachs is not configured on this server.',
        'PAYMENTS_NOT_CONFIGURED',
        { missing: getBachsConfig().missing }
      );
    }

    const checkoutId = String(req.body?.checkoutId || req.body?.checkout_id || '').trim();
    const result = await verifyPaymentForOrder(order, req.adminEmail || 'admin', { checkoutId });
    return res.json({
      success: true,
      order: publicOrder(result.order),
      state: result.state,
      message: result.message,
    });
  } catch (error) {
    return sendError(res, error);
  }
}

async function markEventProcessed(order, eventId) {
  const id = String(eventId || '').trim();
  if (!id) return;
  const previous = Array.isArray(order.paymentEventIds) ? order.paymentEventIds : [];
  if (previous.includes(id)) return;
  await updateOrder(order.id, {
    paymentEventIds: [...previous, id].slice(-MAX_PROCESSED_EVENTS),
  });
}

function verificationFromEventPayload(data) {
  const status = String(data?.status || '').toUpperCase();
  return {
    state: ['SUCCEEDED', 'ACCEPTED', 'OVERPAID'].includes(status) ? 'paid' : 'pending',
    checkoutId: String(data?.checkout_id || '').trim() || null,
    orderReference: String(data?.reference || '').trim(),
    transactionId: String(data?.charge_id || '').trim() || null,
    amountPesewas: pesewasFromAmount(data?.amount),
    currency: String(data?.currency || '').toUpperCase(),
    paymentMethod: String(data?.payment_method || '').trim() || null,
    resultText: status || null,
  };
}

async function failOrder(order, reason) {
  if (!order || order.paymentStatus === 'paid') return order;
  return updateOrder(order.id, {
    paymentStatus: 'failed',
    orderStatus: 'new',
    paymentCheckedAt: new Date().toISOString(),
    failureReason: reason,
  });
}

/**
 * Processes one verified Bachs webhook.
 *
 * `checkout.completed` and `collection.succeeded` are treated as hints to
 * re-fetch the checkout session. `collection.underpaid` never fulfils.
 * Returns a small object for logging; throws on transient failures so Bachs
 * retries the delivery.
 */
async function processBachsEvent(event) {
  const eventId = String(event?.id || '').trim();
  const type = String(event?.type || '').trim();
  const data = event?.data && typeof event.data === 'object' ? event.data : {};
  const checkoutId = String(data.checkout_id || '').trim();
  const reference = String(data.reference || '').trim();

  if (!checkoutId && !reference) return { ignored: true };

  const order =
    (checkoutId ? await getOrderByCheckoutId(checkoutId) : null) ||
    (reference ? await getOrderByReference(reference) : null);
  if (!order) return { ignored: true };

  const processed = Array.isArray(order.paymentEventIds) ? order.paymentEventIds : [];
  if (eventId && processed.includes(eventId)) {
    return { duplicate: true, orderNumber: order.orderNumber };
  }
  if (order.paymentStatus === 'paid') {
    await markEventProcessed(order, eventId);
    return { alreadyPaid: true, orderNumber: order.orderNumber };
  }

  if (type === 'collection.underpaid') {
    const reason =
      'Bachs reported an underpayment for this order. Please contact NKAY support — do not pay again.';
    await updateOrder(order.id, {
      paymentStatus: 'attention',
      orderStatus: 'new',
      paymentCheckedAt: new Date().toISOString(),
      failureReason: reason,
    });
    await markEventProcessed(order, eventId);
    return { state: 'attention', orderNumber: order.orderNumber };
  }

  if (type === 'checkout.expired' || type === 'collection.failed') {
    if (checkoutId) {
      const result = await verifyPaymentForOrder(order, 'bachs-webhook', { checkoutId });
      if (result.state === 'pending') {
        const reason =
          type === 'checkout.expired'
            ? 'The secure checkout expired. You can start a new payment — you have not been charged.'
            : 'The payment was not completed. You can try again — you have not been charged.';
        await failOrder(order, reason);
      }
      await markEventProcessed(order, eventId);
      return { state: result.state, orderNumber: order.orderNumber };
    }
    const reason =
      type === 'checkout.expired'
        ? 'The secure checkout expired. You can start a new payment — you have not been charged.'
        : 'The payment was not completed. You can try again — you have not been charged.';
    await failOrder(order, reason);
    await markEventProcessed(order, eventId);
    return { state: 'failed', orderNumber: order.orderNumber };
  }

  if (type === 'checkout.completed' || type === 'collection.succeeded') {
    if (data.payment_status === 'no_payment_required') {
      await markEventProcessed(order, eventId);
      return { ignored: true, reason: 'no_payment_required' };
    }

    if (checkoutId) {
      const result = await verifyPaymentForOrder(order, 'bachs-webhook', { checkoutId });
      if (result.state === 'paid' || result.state === 'attention' || result.state === 'failed') {
        await markEventProcessed(order, eventId);
      }
      return { state: result.state, orderNumber: order.orderNumber };
    }

    // No checkout id: the signature is the authority (legacy/manual
    // collections). Fulfil from the signed payload.
    const verification = verificationFromEventPayload(data);
    const result = await applyVerifiedPayment(order.id, verification, 'bachs-webhook');
    await markEventProcessed(order, eventId);
    return { state: result.state, orderNumber: order.orderNumber };
  }

  await markEventProcessed(order, eventId);
  return { ignored: true, type };
}

/**
 * Bachs posts webhooks here. The raw body is captured by express.raw before
 * JSON parsing so the HMAC signature can be checked byte-for-byte.
 */
export async function handleBachsWebhook(req, res) {
  try {
    const config = getBachsConfig();
    if (!config.webhookSecret) {
      console.error('[bachs] webhook received but BACHS_WEBHOOK_SECRET is not set');
      return res.status(503).json({ success: false, error: 'Webhook is not configured.' });
    }

    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(typeof req.body === 'string' ? req.body : '');

    const verified = verifyBachsSignature({
      rawBody,
      signature: req.get('X-Bachs-Signature'),
      signatureV2: req.get('X-Bachs-Signature-V2'),
      timestamp: req.get('X-Bachs-Timestamp'),
      secret: config.webhookSecret,
      toleranceSeconds: config.webhookToleranceSeconds,
    });

    if (!verified) {
      return res.status(400).json({ success: false, error: 'Invalid webhook signature.' });
    }

    let event;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).json({ success: false, error: 'Invalid webhook body.' });
    }

    const result = await processBachsEvent(event);
    if (result.state) {
      console.log(`Bachs webhook ${event.type || 'unknown'} for ${result.orderNumber || 'order'}: ${result.state}`);
    }
    return res.json({ success: true, ...result });
  } catch (error) {
    // Return 5xx so Bachs retries transient failures (for example a Firestore
    // write or a Bachs status lookup that timed out).
    console.error('Bachs webhook error:', error);
    return res.status(500).json({ success: false, error: 'Webhook processing failed.' });
  }
}

/**
 * Reconciles live checkouts that have not received a usable webhook.
 * Safe to call repeatedly and from a timer; it never creates a new session and
 * never marks an order paid without a fresh Bachs status query.
 */
let reconciling = false;
export async function reconcilePendingPayments({ maxAgeMs = 24 * 60 * 60 * 1000, limit = 25 } = {}) {
  if (reconciling) return { checked: 0, skipped: true };
  if (!isBachsConfigured()) return { checked: 0, skipped: true };

  reconciling = true;
  try {
    const orders = await listOrdersByPaymentStatus(['processing'], {
      updatedSinceMs: Date.now() - maxAgeMs,
      limit,
    });
    let checked = 0;
    for (const order of orders) {
      if (!order.paymentCheckoutId) continue;
      try {
        await verifyPaymentForOrder(order, 'bachs-reconciler');
        checked += 1;
      } catch (error) {
        console.error(`Reconcile failed for ${order.orderNumber}:`, error.message);
      }
    }
    return { checked };
  } finally {
    reconciling = false;
  }
}

export async function listAllOrders(req, res) {
  const orders = (await listStoredOrders(req.query.limit)).map(publicOrder);
  return res.json({ success: true, orders });
}

function sendError(res, error) {
  const status = error.status || 500;
  if (status >= 500 && error.code !== 'PAYMENTS_NOT_CONFIGURED') {
    console.error('Order/payment error:', error);
  }
  return res.status(status).json({
    success: false,
    error: error.message || 'Something went wrong.',
    code: error.code || undefined,
    details: error.details || undefined,
  });
}
