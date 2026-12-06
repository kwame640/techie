/**
 * Paystack payments client for Ghana.
 *
 * NKAY uses Paystack's hosted checkout:
 *   1. POST /transaction/initialize -> { authorization_url, access_code, reference }
 *   2. The customer pays on Paystack's hosted page (card, mobile money, etc.).
 *   3. Paystack redirects back to callback_url with `?reference=...`.
 *   4. Paystack sends a signed webhook (charge.success).
 *   5. NKAY re-fetches GET /transaction/verify/{reference} and only then marks
 *      the order paid and reserves stock.
 *
 * Amounts are always minor units: pesewas for GHS. The browser never sees the
 * secret key, and webhook bodies are never trusted without verification plus a
 * fresh transaction lookup.
 */

import { createHmac, timingSafeEqual } from 'crypto';

const DEFAULT_BASE_URL = 'https://api.paystack.co';
const DEFAULT_CURRENCY = 'GHS';
const DEFAULT_CHANNELS = ['card', 'mobile_money'];
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_EXPIRES_MINUTES = 24 * 60;
const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;

function cleanEnv(name) {
  let value = String(process.env[name] || '').trim();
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

function detectMode(secretKey) {
  const explicit = cleanEnv('PAYSTACK_ENV').toLowerCase();
  if (['test', 'sandbox'].includes(explicit)) return 'test';
  if (['live', 'production'].includes(explicit)) return 'live';
  if (secretKey.startsWith('sk_live_')) return 'live';
  if (secretKey.startsWith('sk_test_')) return 'test';
  return 'test';
}

function resolveChannels() {
  const raw = cleanEnv('PAYSTACK_CHANNELS') || cleanEnv('PAYSTACK_PAYMENT_METHODS');
  const parsed = raw
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return parsed.length ? [...new Set(parsed)] : [...DEFAULT_CHANNELS];
}

function webhookUrl() {
  const explicit = cleanEnv('PAYSTACK_WEBHOOK_URL');
  if (explicit) return explicit;
  const base = serverBaseUrl();
  return base ? `${base}/api/payments/paystack/webhook` : '';
}

export function getPaystackConfig() {
  const secretKey = cleanEnv('PAYSTACK_SECRET_KEY');
  const webhookSecret = cleanEnv('PAYSTACK_WEBHOOK_SECRET');
  const mode = detectMode(secretKey);
  const baseUrl = trimTrailingSlash(cleanEnv('PAYSTACK_BASE_URL')) || DEFAULT_BASE_URL;
  const currency = (cleanEnv('PAYSTACK_CURRENCY') || DEFAULT_CURRENCY).toUpperCase();
  const channels = resolveChannels();
  const timeoutMs = Math.max(
    3000,
    Math.min(30000, Number(cleanEnv('PAYSTACK_TIMEOUT_MS')) || DEFAULT_TIMEOUT_MS)
  );
  const expiresMinutes = Math.max(
    1,
    Math.min(7 * 24 * 60, Number(cleanEnv('PAYSTACK_CHECKOUT_EXPIRES_MINUTES')) || DEFAULT_EXPIRES_MINUTES)
  );
  const webhookToleranceSeconds = Math.max(
    30,
    Math.min(3600, Number(cleanEnv('PAYSTACK_WEBHOOK_TOLERANCE_SECONDS')) || DEFAULT_WEBHOOK_TOLERANCE_SECONDS)
  );

  const missing = [];
  if (!secretKey) missing.push('PAYSTACK_SECRET_KEY');

  return {
    secretKey,
    webhookSecret,
    mode,
    baseUrl,
    currency,
    channels,
    timeoutMs,
    expiresMinutes,
    webhookToleranceSeconds,
    appUrl: appBaseUrl(),
    webhookUrl: webhookUrl(),
    configured: missing.length === 0,
    webhookConfigured: Boolean(webhookSecret || secretKey),
    missing,
  };
}

export function isPaystackConfigured() {
  return getPaystackConfig().configured;
}

export function publicPaystackSettings() {
  const config = getPaystackConfig();
  return {
    method: 'paystack',
    providerName: 'Paystack',
    enabled: config.configured,
    mode: config.mode,
    currency: config.currency,
    paymentMethods: config.channels,
    webhookConfigured: config.webhookConfigured,
    missing: config.configured ? [] : config.missing,
  };
}

export function adminPaystackSettings() {
  const config = getPaystackConfig();
  return {
    ...publicPaystackSettings(),
    secretKeySet: Boolean(config.secretKey),
    webhookSecretSet: Boolean(config.webhookSecret),
    apiBaseUrl: config.baseUrl,
    webhookUrl: config.webhookUrl || null,
    webhookSecure: Boolean(config.webhookUrl && config.webhookUrl.startsWith('https://')),
    paymentMethodTypes: config.channels,
    checkoutExpiresMinutes: config.expiresMinutes,
  };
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
  return String(body.message || body.error || '').trim() || fallback;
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
        Authorization: `Bearer ${config.secretKey}`,
        Accept: 'application/json',
        ...headers,
      },
      body,
      timeoutMs: config.timeoutMs,
    });
  } catch {
    throw providerError(
      'Paystack did not answer the payment request. Please try again.',
      'PAYMENT_PROVIDER_UNREACHABLE'
    );
  }
}

/**
 * Creates a Paystack hosted-checkout transaction.
 *
 * `reference` must be unique forever on the Paystack account, including failed
 * or abandoned attempts, so the caller generates a fresh one per payment try.
 *
 * @returns {Promise<{ reference: string, checkoutId: string|null, checkoutUrl: string, accessCode: string|null, status: string|null, createdAt: string|null }>}
 */
export async function initializeTransaction({
  reference,
  amountPesewas,
  currency,
  customerEmail,
  customerName,
  customerPhone,
  callbackUrl,
  metadata,
}) {
  const config = getPaystackConfig();
  if (!config.configured) {
    const error = new Error('Paystack payments are not configured on this server.');
    error.code = 'PAYMENTS_NOT_CONFIGURED';
    error.status = 503;
    error.details = { missing: config.missing };
    throw error;
  }

  const txReference = String(reference || '').trim();
  if (!/^[A-Za-z0-9\-._=]+$/.test(txReference)) {
    throw providerError('A valid payment reference is required.', 'INVALID_PAYMENT_REFERENCE');
  }
  if (!callbackUrl) {
    throw providerError(
      'A public app URL is required to redirect customers after checkout.',
      'PAYMENT_REDIRECT_NOT_CONFIGURED'
    );
  }

  const amount = Math.round(Number(amountPesewas || 0));
  if (!(amount > 0)) {
    throw providerError('This order does not have a valid total.', 'INVALID_AMOUNT');
  }

  const email = String(customerEmail || '').trim();
  if (!email) {
    throw providerError('A customer email is required to start Paystack checkout.', 'INVALID_CUSTOMER_EMAIL');
  }

  const meta = {
    order_number: String(metadata?.order_number || ''),
    order_id: String(metadata?.order_id || ''),
    customer_name: String(customerName || '').trim(),
    customer_phone: String(customerPhone || '').trim(),
  };

  const payload = {
    email,
    amount,
    currency: String(currency || config.currency || DEFAULT_CURRENCY).toUpperCase(),
    reference: txReference,
    callback_url: callbackUrl,
    channels: config.channels,
    metadata: JSON.stringify(meta),
  };

  const result = await authorizedRequest(config, '/transaction/initialize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const status = result.response.status;
  const data = result.json?.data && typeof result.json.data === 'object' ? result.json.data : {};
  const checkoutUrl = String(data.authorization_url || '').trim();
  const returnedReference = String(data.reference || txReference).trim();

  if (!(status >= 200 && status < 300) || result.json?.status === false || !checkoutUrl) {
    const reason = trimReason(messageFromBody(result.json, trimReason(result.text, 300) || 'no response body'));
    if ([401, 403].includes(status)) {
      throw providerError(
        `Paystack rejected the secret key (HTTP ${status}). Check that PAYSTACK_SECRET_KEY matches PAYSTACK_ENV ` +
          '(test keys start with sk_test_, live keys with sk_live_).',
        'PAYMENT_CREDENTIALS_REJECTED',
        { httpStatus: status, reason }
      );
    }
    if (status === 429) {
      throw providerError('Paystack is rate-limiting payment requests. Please try again shortly.', 'PAYMENT_PROVIDER_BUSY', {
        httpStatus: status,
      });
    }
    if (status >= 500) {
      throw providerError('Paystack is temporarily unavailable. Please try again.', 'PAYMENT_PROVIDER_ERROR', {
        httpStatus: status,
      });
    }
    throw providerError(
      `Paystack rejected the checkout request (HTTP ${status}${reason ? `: ${reason}` : ''}).`,
      'PAYMENT_REQUEST_REJECTED',
      { httpStatus: status, reason }
    );
  }

  return {
    reference: returnedReference,
    checkoutId: String(data.access_code || '').trim() || null,
    checkoutUrl,
    accessCode: String(data.access_code || '').trim() || null,
    status: String(data.status || 'pending').toLowerCase(),
    createdAt: new Date().toISOString(),
  };
}

/**
 * Authoritative transaction lookup. The webhook only tells us to look; the
 * amount, currency and channel used for fulfilment come from this response.
 */
export async function retrieveTransaction(reference) {
  const config = getPaystackConfig();
  if (!config.configured) {
    return { ok: false, state: 'unavailable', reason: 'not_configured' };
  }
  const ref = String(reference || '').trim();
  if (!ref) return { ok: false, state: 'unavailable', reason: 'missing_reference' };

  let result;
  try {
    result = await authorizedRequest(config, `/transaction/verify/${encodeURIComponent(ref)}`);
  } catch (error) {
    if (error.code === 'PAYMENT_CREDENTIALS_REJECTED') {
      return { ok: false, state: 'unavailable', reason: 'credentials' };
    }
    return { ok: false, state: 'unavailable', reason: 'network' };
  }

  const status = result.response.status;
  if ([401, 403].includes(status)) return { ok: false, state: 'unavailable', reason: 'credentials' };
  if (status === 404) return { ok: false, state: 'unavailable', reason: 'not_found' };
  if (!(status >= 200 && status < 300) || !result.json) {
    return { ok: false, state: 'unavailable', reason: `http_${status}` };
  }
  if (result.json.status === false) {
    const reason = messageFromBody(result.json, 'Paystack verification failed.').toLowerCase();
    return {
      ok: false,
      state: 'unavailable',
      reason: /reference|transaction|not found/.test(reason) ? 'not_found' : 'provider_error',
    };
  }

  return { ok: true, transaction: result.json.data };
}

/**
 * Normalises a Paystack transaction into the states the order lifecycle uses.
 * Paystack amounts are already minor units (pesewas for GHS).
 */
export function normalizePaystackTransaction(transaction) {
  const status = String(transaction?.status || '').toLowerCase();
  const paid = status === 'success';
  const failed = ['failed', 'abandoned', 'reversed'].includes(status);

  return {
    ok: true,
    state: paid ? 'paid' : failed ? 'failed' : 'pending',
    providerStatus: status || null,
    resultText: String(transaction?.gateway_response || status || '').trim() || null,
    transactionId: transaction?.id === undefined || transaction?.id === null ? null : String(transaction.id),
    reference: String(transaction?.reference || '').trim() || null,
    amountPesewas: Number.isFinite(Number(transaction?.amount)) ? Math.round(Number(transaction.amount)) : null,
    currency: String(transaction?.currency || '').toUpperCase() || null,
    paymentMethod: String(transaction?.channel || '').trim() || null,
    paidAt: transaction?.paid_at || null,
    metadata: transaction?.metadata && typeof transaction.metadata === 'object' ? transaction.metadata : null,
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

function parseSignatureHeader(value) {
  const entries = String(value || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  let timestamp = null;
  const signatures = [];
  for (const part of entries) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    const entryValue = part.slice(separator + 1).trim();
    if (name === 't') timestamp = entryValue;
    if (name === 'v1') {
      const colon = entryValue.indexOf(':');
      signatures.push(colon === -1 ? entryValue : entryValue.slice(colon + 1));
    }
  }
  return { timestamp, signatures };
}

/**
 * Verifies a Paystack webhook.
 *
 * Paystack now signs events with `Paystack-Signature` (`t=...,v1=...`) using a
 * dedicated `whsec_` webhook signing secret. While an integration still has a
 * secret key, events may also carry the legacy `x-paystack-signature` header,
 * an HMAC-SHA512 of the raw body keyed by the API secret key.
 *
 * The raw body must be read before JSON parsing.
 */
export function verifyPaystackWebhookSignature({
  rawBody,
  signature,
  legacySignature,
  secretKey,
  webhookSecret,
  toleranceSeconds = DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
}) {
  const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');

  if (signature) {
    const keys = String(webhookSecret || '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (!keys.length) return false;
    const parsed = parseSignatureHeader(signature);
    const signedAt = Number(parsed.timestamp);
    if (!Number.isFinite(signedAt) || !parsed.signatures.length) return false;
    if (Math.abs(Date.now() / 1000 - signedAt) > toleranceSeconds) return false;

    return keys.some((key) => {
      const expected = createHmac('sha512', key).update(`${parsed.timestamp}.${body}`, 'utf8').digest('hex');
      return parsed.signatures.some((candidate) => safeEqualHex(expected, candidate));
    });
  }

  const key = String(secretKey || '').trim();
  const supplied = String(legacySignature || '').trim().toLowerCase();
  if (!key || !supplied) return false;

  const expected = createHmac('sha512', key).update(body, 'utf8').digest('hex');
  return safeEqualHex(expected, supplied);
}
