/**
 * End-to-end Bachs hosted-checkout flow against a local stub of the Bachs API.
 *
 * The stub implements:
 *   POST /v1/checkout-sessions
 *   GET  /v1/checkout-sessions/{checkout_id}
 *
 * The real NKAY server is started against the stub and exercises:
 *   create order -> hosted checkout -> pending -> signed webhook -> paid once
 *   duplicate webhook -> no double stock decrement
 *   invalid signature -> rejected
 *   amount mismatch -> attention, stock untouched
 *   expired checkout -> failed
 *   collection.underpaid -> attention
 *   no_payment_required -> ignored
 *   payment settings never expose the API key or webhook secret
 *
 * Run with: npm run test:payments
 */
import http from 'http';
import { spawn } from 'child_process';
import { createHmac } from 'crypto';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const STUB_PORT = 4318;
const APP_PORT = 3318;
const BASE = `http://127.0.0.1:${APP_PORT}`;
const STUB_BASE = `http://127.0.0.1:${STUB_PORT}`;
const DATA_DIR = path.join(ROOT, 'server', 'models', 'data');
const ORDERS_PATH = path.join(DATA_DIR, 'orders.json');
const STOCK_PATH = path.join(DATA_DIR, 'stock.json');

const API_KEY = 'sk_sandbox_stub_api_key';
const WEBHOOK_SECRET = 'whsec_stub_webhook_secret';

let failures = 0;
function check(label, condition, detail) {
  if (condition) {
    console.log(`  ok   ${label}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`);
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return fallback;
  }
}

function restore(file, original) {
  if (original === null) {
    try {
      fs.unlinkSync(file);
    } catch {
      /* already gone */
    }
    return;
  }
  fs.writeFileSync(file, original);
}

async function request(pathname, options = {}) {
  const response = await fetch(`${BASE}${pathname}`, {
    method: options.method || 'GET',
    headers: options.body ? { 'Content-Type': 'application/json', ...(options.headers || {}) } : options.headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

async function rawPost(pathname, rawBody, headers = {}) {
  const response = await fetch(`${BASE}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: rawBody,
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

async function waitForServer() {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Server did not start');
}

// ---------------------------------------------------------------------------
// Bachs stub
// ---------------------------------------------------------------------------
const sessions = new Map();
let sessionSeq = 0;
let lastCreate = null;
let lastAuthorization = null;

function sessionSnapshot(checkoutId) {
  return sessions.get(String(checkoutId || ''));
}

function completeSession(checkoutId, amount, currency = 'GHS') {
  const session = sessionSnapshot(checkoutId);
  if (!session) return;
  if (amount !== undefined) session.amount = amount;
  session.currency = currency;
  session.status = 'completed';
  session.payment_status = 'succeeded';
  session.completed_at = new Date().toISOString();
  session.charge = {
    payment_id: `pay_test_${checkoutId.slice(-1)}`,
    amount: session.amount,
    currency,
    status: 'succeeded',
  };
}

function failSession(checkoutId) {
  const session = sessionSnapshot(checkoutId);
  if (!session) return;
  session.status = 'expired';
  session.payment_status = 'requires_action';
  session.charge = null;
}

const stub = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => {
    raw += chunk;
  });
  req.on('end', () => {
    const url = new URL(req.url, STUB_BASE);
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };

    if (req.method === 'POST' && url.pathname === '/v1/checkout-sessions') {
      lastAuthorization = String(req.headers.authorization || '');
      let payload;
      try {
        payload = JSON.parse(raw || '{}');
      } catch {
        return send(400, { detail: 'invalid json' });
      }
      sessionSeq += 1;
      const checkoutId = `chk_test_${sessionSeq}`;
      const session = {
        checkout_id: checkoutId,
        checkout_url: `${STUB_BASE}/checkout/${checkoutId}`,
        status: 'open',
        payment_status: 'requires_action',
        amount: payload?.pricing?.amount,
        currency: payload?.pricing?.currency,
        reference: payload?.reference,
        expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        created_at: new Date().toISOString(),
        payment_method: null,
        charge: null,
      };
      sessions.set(checkoutId, session);
      lastCreate = { payload, checkoutId };
      return send(201, session);
    }

    const match = url.pathname.match(/^\/v1\/checkout-sessions\/([^/]+)$/);
    if (req.method === 'GET' && match) {
      const session = sessions.get(decodeURIComponent(match[1]));
      if (!session) return send(404, { detail: 'checkout not found' });
      return send(200, session);
    }

    return send(404, { detail: 'not found' });
  });
});

function signV2(rawBody, timestamp = Math.floor(Date.now() / 1000), secret = WEBHOOK_SECRET) {
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  return `t=${timestamp},v1=${signature}`;
}

function signLegacy(rawBody, timestamp = Math.floor(Date.now() / 1000), secret = WEBHOOK_SECRET) {
  return {
    timestamp: String(timestamp),
    signature: createHmac('sha256', secret)
      .update(`${timestamp}.${rawBody}`, 'utf8')
      .digest('hex'),
  };
}

const ordersBackup = fs.existsSync(ORDERS_PATH) ? fs.readFileSync(ORDERS_PATH, 'utf-8') : null;
const stockBackup = fs.existsSync(STOCK_PATH) ? fs.readFileSync(STOCK_PATH, 'utf-8') : null;

const server = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(APP_PORT),
    BACHS_API_KEY: API_KEY,
    BACHS_WEBHOOK_SECRET: WEBHOOK_SECRET,
    BACHS_ENV: 'sandbox',
    BACHS_BASE_URL: STUB_BASE,
    BACHS_CURRENCY: 'GHS',
    BACHS_PAYMENT_METHOD_TYPES: 'MOMO_GHS',
    BACHS_CHECKOUT_EXPIRES_MINUTES: '30',
    PUBLIC_APP_URL: BASE,
    PUBLIC_SERVER_URL: BASE,
    FIREBASE_PROJECT_ID: '',
    FIREBASE_CLIENT_EMAIL: '',
    FIREBASE_PRIVATE_KEY: '',
    VERCEL: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverLog = '';
server.stdout.on('data', (chunk) => {
  serverLog += chunk;
});
server.stderr.on('data', (chunk) => {
  serverLog += chunk;
});

async function main() {
  await new Promise((resolve) => stub.listen(STUB_PORT, '127.0.0.1', resolve));
  await waitForServer();

  console.log('health & settings');
  const health = await request('/api/health');
  check('health reports bachs', health.body?.payments?.method === 'bachs', health.body);
  check('health reports configured', health.body?.payments?.configured === true, health.body);
  check('health reports sandbox mode', health.body?.payments?.mode === 'sandbox', health.body);
  check('health reports webhook configured', health.body?.payments?.webhookConfigured === true, health.body);
  check('health reports GHS', health.body?.payments?.currency === 'GHS', health.body);
  check('local storage fallback', health.body?.storage?.mode === 'local-json', health.body);

  const settings = await request('/api/payments/settings');
  check('public settings enabled', settings.body?.settings?.enabled === true, settings.body);
  check('public settings method bachs', settings.body?.settings?.method === 'bachs', settings.body);
  check(
    'public settings payment methods',
    Array.isArray(settings.body?.settings?.paymentMethods) &&
      settings.body.settings.paymentMethods.includes('MOMO_GHS'),
    settings.body
  );

  const stockBefore = readJson(STOCK_PATH, {});
  const catalogue = readJson(path.join(ROOT, 'server', 'data', 'catalogue.json'), { products: [] });
  const product = catalogue.products.find((item) => item.id === 'prod-1');
  const startingStock = Number.isInteger(stockBefore['prod-1']) ? stockBefore['prod-1'] : product.stock;

  const createOrder = async (suffix) => {
    const response = await request('/api/orders', {
      method: 'POST',
      body: {
        items: [{ productId: 'prod-1', quantity: 1 }],
        customer: { name: 'Ama Mensah', phone: '0551234567', email: 'ama@example.com' },
        delivery: { method: 'pickup' },
        idempotencyKey: `bachs-test-${suffix}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
    });
    check(
      `create order ${suffix}`,
      response.status === 201 && response.body?.order?.paymentStatus === 'pending',
      response.body
    );
    return response.body.order;
  };

  console.log('\nhosted checkout creation');
  const order = await createOrder('happy');
  check('order total is GHS 2500', order.total === 2500, order.total);
  check('order has no payment link before checkout', order.paymentLink === null, order.paymentLink);

  const pay = await request(`/api/orders/${order.id}/pay`, { method: 'POST' });
  check('pay returns 201 processing', pay.status === 201 && pay.body?.state === 'processing', pay.body);
  check(
    'checkout URL returned',
    typeof pay.body?.checkoutUrl === 'string' && pay.body.checkoutUrl.startsWith(`${STUB_BASE}/checkout/`),
    pay.body
  );
  check('checkout id stored on order', pay.body?.order?.paymentCheckoutId === lastCreate?.checkoutId, pay.body?.order);
  check('bearer API key used', lastAuthorization === `Bearer ${API_KEY}`, lastAuthorization);
  check('amount sent as decimal string', lastCreate?.payload?.pricing?.amount === '2500.00', lastCreate?.payload);
  check('currency sent', lastCreate?.payload?.pricing?.currency === 'GHS', lastCreate?.payload);
  check('fixed price type', lastCreate?.payload?.pricing?.price_type === 'fixed', lastCreate?.payload);
  check(
    'payment method types',
    Array.isArray(lastCreate?.payload?.payment_method_types) &&
      lastCreate.payload.payment_method_types.includes('MOMO_GHS'),
    lastCreate?.payload
  );
  check('reference persisted on order', lastCreate?.payload?.reference === pay.body?.order?.paymentReference, {
    sent: lastCreate?.payload?.reference,
    stored: pay.body?.order?.paymentReference,
  });
  check(
    'success URL points back to the order',
    lastCreate?.payload?.success_url === `${BASE}/order/${encodeURIComponent(order.id)}`,
    lastCreate?.payload?.success_url
  );
  check(
    'cancel URL marks the return as cancelled',
    lastCreate?.payload?.cancel_url?.includes('payment=cancelled'),
    lastCreate?.payload?.cancel_url
  );
  check('order reference in metadata', lastCreate?.payload?.metadata?.order_id === order.id, lastCreate?.payload?.metadata);

  const seqAfterCreate = sessionSeq;
  const reuse = await request(`/api/orders/${order.id}/pay`, { method: 'POST' });
  check('open checkout is reused', reuse.status === 200 && reuse.body?.reused === true, reuse.body);
  check('reuse does not create a new session', sessionSeq === seqAfterCreate, { seqAfterCreate, sessionSeq });

  console.log('\npending until Bachs confirms');
  const pending = await request(`/api/orders/${order.id}/payment/verify`, { method: 'POST' });
  check(
    'pending state kept',
    pending.body?.state === 'pending' && pending.body?.order?.paymentStatus === 'processing',
    pending.body
  );
  const pendingStock = readJson(STOCK_PATH, {})['prod-1'];
  check(
    'pending leaves stock alone',
    (Number.isInteger(pendingStock) ? pendingStock : startingStock) === startingStock,
    { startingStock, pendingStock }
  );

  console.log('\nsigned webhook fulfils once');
  completeSession(lastCreate.checkoutId, '2500.00');
  const paidEvent = JSON.stringify({
    id: 'evt_paid_1',
    type: 'collection.succeeded',
    data: {
      checkout_id: lastCreate.checkoutId,
      reference: pay.body.order.paymentReference,
      charge_id: 'pay_test_1',
      status: 'SUCCEEDED',
      amount: '2500.00',
      currency: 'GHS',
    },
  });

  const paid = await rawPost('/api/payments/bachs/webhook', paidEvent, {
    'X-Bachs-Signature-V2': signV2(paidEvent),
  });
  check('webhook returns paid', paid.body?.state === 'paid', paid.body);

  const paidOrder = await request(`/api/orders/${order.id}`);
  check('order paid after webhook', paidOrder.body?.order?.paymentStatus === 'paid', paidOrder.body?.order);
  check('amount paid recorded', paidOrder.body?.order?.amountPaid === 2500, paidOrder.body?.order?.amountPaid);
  check(
    'Bachs payment id stored',
    paidOrder.body?.order?.paymentTransactionId === 'pay_test_1',
    paidOrder.body?.order?.paymentTransactionId
  );

  const afterPaidStock = readJson(STOCK_PATH, {})['prod-1'];
  check('stock decremented once', afterPaidStock === startingStock - 1, { startingStock, afterPaidStock });

  const duplicate = await rawPost('/api/payments/bachs/webhook', paidEvent, {
    'X-Bachs-Signature-V2': signV2(paidEvent),
  });
  check(
    'duplicate webhook acknowledged', 
    duplicate.status === 200 && (duplicate.body?.duplicate === true || duplicate.body?.alreadyPaid === true),
    duplicate.body
  );
  check(
    'duplicate webhook leaves stock alone',
    readJson(STOCK_PATH, {})['prod-1'] === afterPaidStock,
    { afterPaidStock, now: readJson(STOCK_PATH, {})['prod-1'] }
  );

  console.log('\nwebhook security');
  const tampered = await rawPost('/api/payments/bachs/webhook', paidEvent, {
    'X-Bachs-Signature-V2': signV2(paidEvent, undefined, 'wrong-secret'),
  });
  check('invalid signature rejected', tampered.status === 400, tampered.body);

  const staleTimestamp = Math.floor(Date.now() / 1000) - 3600;
  const stale = await rawPost('/api/payments/bachs/webhook', paidEvent, {
    'X-Bachs-Signature-V2': signV2(paidEvent, staleTimestamp),
  });
  check('stale signature rejected', stale.status === 400, stale.body);

  const unknownEvent = JSON.stringify({
    id: 'evt_unknown_1',
    type: 'collection.succeeded',
    data: { checkout_id: 'chk_does_not_exist', reference: 'NK-UNKNOWN', amount: '1.00', currency: 'GHS' },
  });
  const unknown = await rawPost('/api/payments/bachs/webhook', unknownEvent, {
    'X-Bachs-Signature-V2': signV2(unknownEvent),
  });
  check('unknown checkout ignored', unknown.status === 200 && unknown.body?.ignored === true, unknown.body);

  console.log('\namount mismatch');
  const mismatchOrder = await createOrder('mismatch');
  const mismatchPay = await request(`/api/orders/${mismatchOrder.id}/pay`, { method: 'POST' });
  check('mismatch checkout created', mismatchPay.status === 201, mismatchPay.body);
  completeSession(mismatchPay.body.checkoutId, '1.00');
  const mismatch = await request(`/api/orders/${mismatchOrder.id}/payment/verify`, { method: 'POST' });
  check(
    'mismatch moves to attention',
    mismatch.body?.state === 'attention' && mismatch.body?.order?.paymentStatus === 'attention',
    mismatch.body
  );
  check(
    'mismatch does not decrement stock',
    readJson(STOCK_PATH, {})['prod-1'] === afterPaidStock,
    { afterPaidStock, now: readJson(STOCK_PATH, {})['prod-1'] }
  );

  console.log('\nexpired checkout');
  const expiredOrder = await createOrder('expired');
  const expiredPay = await request(`/api/orders/${expiredOrder.id}/pay`, { method: 'POST' });
  check('expired checkout created', expiredPay.status === 201, expiredPay.body);
  failSession(expiredPay.body.checkoutId);
  const expired = await request(`/api/orders/${expiredOrder.id}/payment/verify`, { method: 'POST' });
  check(
    'expired checkout fails the payment',
    expired.body?.state === 'failed' && expired.body?.order?.paymentStatus === 'failed',
    expired.body
  );
  check(
    'expired checkout leaves stock alone',
    readJson(STOCK_PATH, {})['prod-1'] === afterPaidStock,
    { afterPaidStock, now: readJson(STOCK_PATH, {})['prod-1'] }
  );

  console.log('\nunderpaid webhook (legacy signature)');
  const underpaidOrder = await createOrder('underpaid');
  const underpaidPay = await request(`/api/orders/${underpaidOrder.id}/pay`, { method: 'POST' });
  check('underpaid checkout created', underpaidPay.status === 201, underpaidPay.body);
  const underpaidEvent = JSON.stringify({
    id: 'evt_underpaid_1',
    type: 'collection.underpaid',
    data: {
      checkout_id: underpaidPay.body.checkoutId,
      reference: underpaidPay.body.order.paymentReference,
      amount: '10.00',
      currency: 'GHS',
    },
  });
  const legacy = signLegacy(underpaidEvent);
  const underpaid = await rawPost('/api/payments/bachs/webhook', underpaidEvent, {
    'X-Bachs-Timestamp': legacy.timestamp,
    'X-Bachs-Signature': legacy.signature,
  });
  check('legacy signature accepted', underpaid.status === 200, underpaid.body);
  check('underpaid moves to attention', underpaid.body?.state === 'attention', underpaid.body);
  check(
    'underpaid does not decrement stock',
    readJson(STOCK_PATH, {})['prod-1'] === afterPaidStock,
    { afterPaidStock, now: readJson(STOCK_PATH, {})['prod-1'] }
  );

  console.log('\nno_payment_required is not fulfilment');
  const freeOrder = await createOrder('no-payment');
  const freePay = await request(`/api/orders/${freeOrder.id}/pay`, { method: 'POST' });
  check('no-payment checkout created', freePay.status === 201, freePay.body);
  const freeEvent = JSON.stringify({
    id: 'evt_free_1',
    type: 'checkout.completed',
    data: {
      checkout_id: freePay.body.checkoutId,
      reference: freePay.body.order.paymentReference,
      payment_status: 'no_payment_required',
    },
  });
  const free = await rawPost('/api/payments/bachs/webhook', freeEvent, {
    'X-Bachs-Signature-V2': signV2(freeEvent),
  });
  check('free checkout ignored', free.body?.ignored === true, free.body);
  const stillOpen = await request(`/api/orders/${freeOrder.id}`);
  check('order not marked paid', stillOpen.body?.order?.paymentStatus === 'processing', stillOpen.body?.order);

  console.log('\nsecret exposure');
  const publicSettings = await request('/api/payments/settings');
  const serialised = JSON.stringify(publicSettings.body);
  check('public settings never expose API key', !serialised.includes(API_KEY), publicSettings.body);
  check('public settings never expose webhook secret', !serialised.includes(WEBHOOK_SECRET), publicSettings.body);
}

main()
  .catch((error) => {
    failures += 1;
    console.error(error);
  })
  .finally(() => {
    server.kill();
    stub.close();
    restore(ORDERS_PATH, ordersBackup);
    restore(STOCK_PATH, stockBackup);
    if (serverLog && failures) {
      console.log('\nserver log:\n' + serverLog.slice(-4000));
    }
    console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
    process.exitCode = failures ? 1 : 0;
  });
