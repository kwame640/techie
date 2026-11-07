/**
 * Bachs payments client for Ghana.
 *
 * NKAY uses Bachs' hosted checkout:
 *   1. POST /v1/checkout-sessions  -> { checkout_id, checkout_url, expires_at }
 *   2. The customer pays on Bachs' hosted page (mobile money or card).
 *   3. Bachs redirects back to success_url with `?checkout_id=...`.
 *   4. Bachs sends a signed webhook (collection.succeeded / checkout.completed).
 *   5. NKAY re-fetches GET /v1/checkout-sessions/{id} and only then marks the
 *      order paid and reserves stock.
 *
 * Money is always a decimal string at the currency's precision (for example
 * "2500.00") paired with an ISO 4217 currency. Never send minor units.
 *
 * Sandbox uses https://sandbox-api.bachs.io with `sk_sandbox_...` keys;
 * production uses https://api.bachs.io with `sk_live_...` keys.
 */

import { createHmac, timingSafeEqual } from 'crypto';

const SANDBOX_BASE_URL = 'https://sandbox-api.bachs.io';
const PRODUCTION_BASE_URL = 'https://api.bachs.io';
const DEFAULT_CURRENCY = 'GHS';
const DEFAULT_PAYMENT_METHOD_TYPES = ['MOMO_GHS'];
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_EXPIRES_MINUTES = 60;
const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;

function cleanEnv(name) {
  let value = String(process.env[name] || '').trim();
  // Vercel/dashboard users sometimes paste values with surrounding quotes.
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function trimTrailingSlash(value) {
  return String(value || '').replace(/\/+$/, '');
}

function appBaseUrl() {
  return trimTrailingSlash(
    cleanEnv('PUBLIC_APP_URL') || cleanEnv('PUBLIC_SERVER_URL') || cleanEnv('APP_URL') || cleanEnv('SITE_URL')
  );
}

function serverBaseUrl() {
  return trimTrailingSlash(cleanEnv('PUBLIC_SERVER_URL') || appBaseUrl());
}

function detectMode(apiKey) {
  const explicit = cleanEnv('BACHS_ENV').toLowerCase();
  if (['sandbox', 'test'].includes(explicit)) return 'sandbox';
  if (['live', 'production'].includes(explicit)) return 'live';
  if (apiKey.startsWith('sk_sandbox_')) return 'sandbox';
  if (apiKey.startsWith('sk_live_')) return 'live';
  return 'sandbox';
}

function resolveBaseUrl(mode) {
  const explicit = trimTrailingSlash(cleanEnv('BACHS_BASE_URL'));
  if (explicit) return explicit;
  return mode === 'sandbox' ? SANDBOX_BASE_URL : PRODUCTION_BASE_URL;
}

function resolvePaymentMethodTypes() {
  const raw = cleanEnv('BACHS_PAYMENT_METHOD_TYPES') || cleanEnv('BACHS_PAYMENT_METHODS');
  const parsed = raw
    .split(',')
    .map((entry) => entry.trim().toUpperCase())
    .filter(Boolean);
  return parsed.length ? [...new Set(parsed)] : [...DEFAULT_PAYMENT_METHOD_TYPES];
}

function webhookUrl() {
  const explicit = cleanEnv('BACHS_WEBHOOK_URL');
  if (explicit) return explicit;
  const base = serverBaseUrl();
  return base ? `${base}/api/payments/bachs/webhook` : '';
}

export function getBachsConfig() {
  const apiKey = cleanEnv('BACHS_API_KEY');
  const webhookSecret = cleanEnv('BACHS_WEBHOOK_SECRET') || cleanEnv('BACHS_SIGNING_SECRET');
  const mode = detectMode(apiKey);
  const baseUrl = resolveBaseUrl(mode);
  const currency = (cleanEnv('BACHS_CURRENCY') || DEFAULT_CURRENCY).toUpperCase();
  const paymentMethodTypes = resolvePaymentMethodTypes();
  const timeoutMs = Math.max(
    3000,
    Math.min(30000, Number(cleanEnv('BACHS_TIMEOUT_MS')) || DEFAULT_TIMEOUT_MS)
  );
  const expiresMinutes = Math.max(
    1,
    Math.min(1440, Number(cleanEnv('BACHS_CHECKOUT_EXPIRES_MINUTES')) || DEFAULT_EXPIRES_MINUTES)
  );
  const webhookToleranceSeconds = Math.max(
    30,
    Math.min(3600, Number(cleanEnv('BACHS_WEBHOOK_TOLERANCE_SECONDS')) || DEFAULT_WEBHOOK_TOLERANCE_SECONDS)
  );

  const missing = [];
  if (!apiKey) missing.push('BACHS_API_KEY');
  if (!webhookSecret) missing.push('BACHS_WEBHOOK_SECRET');

  return {
    apiKey,
    webhookSecret,
    mode,
    baseUrl,
    currency,
    paymentMethodTypes,
    timeoutMs,
    expiresMinutes,
    webhookToleranceSeconds,
    appUrl: appBaseUrl(),
    webhookUrl: webhookUrl(),
    configured: missing.length === 0,
    webhookConfigured: Boolean(webhookSecret),
    missing,
  };
}

export function isBachsConfigured() {
  return getBachsConfig().configured;
}

export function publicBachsSettings() {
  const config = getBachsConfig();
  return {
    method: 'bachs',
    providerName: 'Bachs',
    enabled: config.configured,
    mode: config.mode,
    currency: config.currency,
    paymentMethods: config.paymentMethodTypes,
    webhookConfigured: config.webhookConfigured,
    missing: config.configured ? [] : config.missing,
  };
}

export function adminBachsSettings() {
  const config = getBachsConfig();
  return {
    ...publicBachsSettings(),
    apiKeySet: Boolean(config.apiKey),
    webhookSecretSet: Boolean(config.webhookSecret),
    apiBaseUrl: config.baseUrl,
    webhookUrl: config.webhookUrl || null,
    webhookSecure: Boolean(config.webhookUrl && config.webhookUrl.startsWith('https://')),
    paymentMethodTypes: config.paymentMethodTypes,
    checkoutExpiresMinutes: config.expiresMinutes,
  };
}

/** Ghana local numbers to E.164, e.g. 0551234567 -> +233551234567. */
export function toE164(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('233') && digits.length === 12) return `+${digits}`;
  if (digits.startsWith('0') && digits.length === 10) return `+233${digits.slice(1)}`;
  if (digits.length === 9) return `+233${digits}`;
  if (digits.length > 10) return `+${digits}`;
  return digits ? `+${digits}` : '';
}

function toAmountString(pesewas) {
  return (Math.round(Number(pesewas || 0)) / 100).toFixed(2);
}

function toPesewas(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed * 100);
}

function providerError(message, code, details) {
  const error = new Error(message);
  error.status = 502;
  error.code = code;
  error.details = details;
  return error;
}

function messageFromBody(body, fallback) {
  if (!body || typeof body !== 'object') return fallback;
  const base = String(body.detail || body.message || body.error_code || body.error || '').trim();
  return base || fallback;
}

function trimReason(value, max = 240) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

async function rawRequest(url, { method = 'GET', headers = {}, body, timeoutMs } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { method, headers, body, signal: controller.signal });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { response, text, json };
  } finally {
    clearTimeout(timer);
  }
}

async function authorizedRequest(config, path, { method = 'GET', headers = {}, body } = {}) {
  try {
    return await rawRequest(`${config.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        Accept: 'application/json',
        ...headers,
      },
      body,
      timeoutMs: config.timeoutMs,
    });
  } catch {
    throw providerError(
      'Bachs did not answer the payment request. Please try again.',
      'PAYMENT_PROVIDER_UNREACHABLE'
    );
  }
}

/**
 * Creates a hosted checkout session for an order.
 *
 * `reference` must be unique for the account forever, including expired
 * sessions, so the caller generates a fresh one per payment attempt.
 *
 * @returns {Promise<{ checkoutId: string, checkoutUrl: string, status: string, expiresAt: string|null, createdAt: string|null, reference: string }>}
 */
export async function createCheckoutSession({
  reference,
  amountPesewas,
  currency,
  orderNumber,
  customerEmail,
  customerName,
  customerPhone,
  successUrl,
  cancelUrl,
  metadata,
}) {
  const config = getBachsConfig();
  if (!config.configured) {
    const error = new Error('Bachs payments are not configured on this server.');
    error.code = 'PAYMENTS_NOT_CONFIGURED';
    error.status = 503;
    error.details = { missing: config.missing };
    throw error;
  }

  const txReference = String(reference || '').trim();
  if (!txReference) {
    throw providerError('A payment reference is required.', 'INVALID_PAYMENT_REFERENCE');
  }
  if (!successUrl || !cancelUrl) {
    throw providerError(
      'A public app URL is required to redirect customers after checkout.',
      'PAYMENT_REDIRECT_NOT_CONFIGURED'
    );
  }

  const amount = toAmountString(amountPesewas);
  if (!(Number(amount) > 0)) {
    throw providerError('This order does not have a valid total.', 'INVALID_AMOUNT');
  }

  const payload = {
    pricing: {
      currency: String(currency || config.currency || DEFAULT_CURRENCY).toUpperCase(),
      amount,
      price_type: 'fixed',
    },
    payment_method_types: config.paymentMethodTypes,
    reference: txReference,
    success_url: successUrl,
    cancel_url: cancelUrl,
    expires_in_minutes: config.expiresMinutes,
  };

  const email = String(customerEmail || '').trim();
  if (email) {
    payload.customer = { email };
    const name = String(customerName || '').trim();
    if (name) payload.customer.name = name;
    const phone = toE164(customerPhone);
    if (phone) payload.customer.phone_number = phone;
  }

  const meta = {
    order_number: String(orderNumber || ''),
    ...(metadata && typeof metadata === 'object' ? metadata : {}),
  };
  if (Object.keys(meta).length) payload.metadata = meta;

  const result = await authorizedRequest(config, '/v1/checkout-sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const status = result.response.status;
  const checkoutId = String(result.json?.checkout_id || '').trim();
  const checkoutUrl = String(result.json?.checkout_url || '').trim();

  if (!(status >= 200 && status < 300) || !checkoutId || !checkoutUrl) {
    const reason = trimReason(messageFromBody(result.json, trimReason(result.text, 300) || 'no response body'));
    if ([401, 403].includes(status)) {
      throw providerError(
        `Bachs rejected the API key (HTTP ${status}). Check that BACHS_API_KEY matches BACHS_ENV ` +
          '(sandbox keys start with sk_sandbox_, live keys with sk_live_).',
        'PAYMENT_CREDENTIALS_REJECTED',
        { httpStatus: status, reason }
      );
    }
    if (status === 429) {
      throw providerError('Bachs is rate-limiting payment requests. Please try again shortly.', 'PAYMENT_PROVIDER_BUSY', {
        httpStatus: status,
      });
    }
    if (status >= 500) {
      throw providerError('Bachs is temporarily unavailable. Please try again.', 'PAYMENT_PROVIDER_ERROR', {
        httpStatus: status,
      });
    }
    if (status >= 200 && status < 300) {
      throw providerError(
        'Bachs created the checkout but did not return a checkout URL. Please try again.',
        'PAYMENT_PROVIDER_ERROR',
        { httpStatus: status }
      );
    }
    throw providerError(
      `Bachs rejected the checkout request (HTTP ${status}${reason ? `: ${reason}` : ''}).`,
      'PAYMENT_REQUEST_REJECTED',
      { httpStatus: status, reason }
    );
  }

  return {
    checkoutId,
    checkoutUrl,
    status: String(result.json?.status || 'open').toLowerCase(),
    expiresAt: result.json?.expires_at || null,
    createdAt: result.json?.created_at || null,
    reference: String(result.json?.reference || txReference),
  };
}

/**
 * Authoritative checkout lookup. The webhook only tells us to look; the amount
 * and currency used for fulfilment always come from this response.
 */
export async function retrieveCheckoutSession(checkoutId) {
  const config = getBachsConfig();
  if (!config.configured) {
    return { ok: false, state: 'unavailable', reason: 'not_configured' };
  }
  const id = String(checkoutId || '').trim();
  if (!id) return { ok: false, state: 'unavailable', reason: 'missing_checkout_id' };

  let result;
  try {
    result = await authorizedRequest(config, `/v1/checkout-sessions/${encodeURIComponent(id)}`);
  } catch (error) {
    if (error.code === 'PAYMENT_CREDENTIALS_REJECTED') {
      return { ok: false, state: 'unavailable', reason: 'credentials' };
    }
    return { ok: false, state: 'unavailable', reason: 'network' };
  }

  const status = result.response.status;
  if (status === 404) return { ok: false, state: 'unavailable', reason: 'not_found' };
  if ([401, 403].includes(status)) return { ok: false, state: 'unavailable', reason: 'credentials' };
  if (!(status >= 200 && status < 300) || !result.json) {
    return { ok: false, state: 'unavailable', reason: `http_${status}` };
  }

  return { ok: true, session: result.json };
}

/**
 * Normalises a checkout session into the states the order lifecycle uses.
 * `session.amount` is the total NKAY requested; `charge.amount` is the amount
 * Bachs asked the payer for. We fulfil against the requested total.
 */
export function normalizeCheckoutSession(session) {
  const status = String(session?.status || '').toLowerCase();
  const paymentStatus = String(session?.payment_status || '').toLowerCase();
  const charge = session?.charge && typeof session.charge === 'object' ? session.charge : null;
  const chargeStatus = String(charge?.status || '').toLowerCase();

  const paid =
    status === 'completed' &&
    (['succeeded', 'paid', 'no_payment_required', 'accepted'].includes(paymentStatus) ||
      ['succeeded', 'accepted'].includes(chargeStatus));

  const failed =
    ['expired', 'cancelled', 'canceled'].includes(status) ||
    ['failed', 'canceled', 'cancelled'].includes(paymentStatus) ||
    ['failed', 'expired', 'cancelled', 'canceled'].includes(chargeStatus);

  const amountRaw = session?.amount ?? charge?.amount ?? null;
  const currency = String(session?.currency || charge?.currency || '').toUpperCase();

  return {
    ok: true,
    state: paid ? 'paid' : failed ? 'failed' : 'pending',
    checkoutStatus: status || null,
    paymentStatus: paymentStatus || null,
    providerStatus: paymentStatus || status || null,
    resultText: paymentStatus || status || chargeStatus || null,
    checkoutId: String(session?.checkout_id || '').trim() || null,
    orderReference: String(session?.reference || charge?.reference || '').trim(),
    transactionId: String(charge?.payment_id || charge?.id || '').trim() || null,
    amountPesewas: toPesewas(amountRaw),
    currency,
    paymentMethod: String(session?.payment_method || '').trim() || null,
    expiresAt: session?.expires_at || null,
    completedAt: session?.completed_at || null,
  };
}

function safeEqualHex(expected, supplied) {
  const left = Buffer.from(String(expected || ''), 'utf8');
  const right = Buffer.from(String(supplied || ''), 'utf8');
  if (!left.length || left.length !== right.length) return false;
  try {
    return timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

/**
 * Verifies a Bachs webhook. Prefers X-Bachs-Signature-V2, which can carry more
 * than one `v1=` value during secret rotation, and falls back to the legacy
 * X-Bachs-Signature + X-Bachs-Timestamp pair.
 *
 * The raw body must be read before JSON parsing.
 */
export function verifyBachsSignature({
  rawBody,
  signature,
  signatureV2,
  timestamp,
  secret,
  toleranceSeconds = DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
}) {
  const key = String(secret || '').trim();
  if (!key) return false;

  const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');

  if (signatureV2) {
    const parts = String(signatureV2)
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);

    let signedAt = null;
    const signatures = [];
    for (const part of parts) {
      const [name, ...rest] = part.split('=');
      const value = rest.join('=');
      if (name === 't') signedAt = value;
      if (name === 'v1') signatures.push(value);
    }

    const parsed = Number(signedAt);
    if (!Number.isFinite(parsed) || !signatures.length) return false;
    if (Math.abs(Date.now() / 1000 - parsed) > toleranceSeconds) return false;

    const expected = createHmac('sha256', key).update(`${parsed}.${body}`, 'utf8').digest('hex');
    return signatures.some((candidate) => safeEqualHex(expected, candidate));
  }

  const parsed = Number(timestamp);
  const supplied = String(signature || '').trim();
  if (!Number.isFinite(parsed) || !supplied) return false;
  if (Math.abs(Date.now() / 1000 - parsed) > toleranceSeconds) return false;

  const expected = createHmac('sha256', key).update(`${parsed}.${body}`, 'utf8').digest('hex');
  return safeEqualHex(expected, supplied);
}
