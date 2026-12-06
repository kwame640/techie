/**
 * End-to-end Paystack hosted-checkout flow against a local stub of the
 * Paystack API.
 *
 * The stub implements:
 *   POST /transaction/initialize
 *   GET  /transaction/verify/{reference}
 *
 * The real NKAY server is started against the stub and exercises:
 *   create order -> hosted checkout -> pending -> signed webhook -> paid once
 *   duplicate webhook -> no double stock decrement
 *   invalid signature -> rejected
 *   amount mismatch -> attention, stock untouched
 *   abandoned transaction -> failed
 *   payment settings never expose the secret key or webhook secret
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

const API_KEY = 'sk_test_stub_secret_key';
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
// Paystack stub
// ---------------------------------------------------------------------------
const transactions = new Map();
let transactionSeq = 0;
let lastCreate = null;
let lastAuthorization = null;

function transactionSnapshot(reference) {
  return transactions.get(String(reference || ''));
}

function completeTransaction(reference, { amount, currency = 'GHS', status = 'success', channel = 'mobile_money' } = {}) {
  const transaction = transactionSnapshot(reference);
  if (!transaction) return;
  if (amount !== undefined) transaction.amount = amount;
  transaction.currency = currency;
  transaction.status = status;
  transaction.channel = channel;
  transaction.paid_at = status === 'success' ? new Date().toISOString() : null;
  transaction.gateway_response = status === 'success' ? 'Successful' : 'Transaction abandoned';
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

    if (req.method === 'POST' && url.pathname === '/transaction/initialize') {
      lastAuthorization = String(req.headers.authorization || '');
      let payload;
      try {
        payload = JSON.parse(raw || '{}');
      } catch {
        return send(400, { status: false, message: 'invalid json' });
      }
      transactionSeq += 1;
      const reference = String(payload?.reference || `ref_${transactionSeq}`);
      const transaction = {
        id: transactionSeq + 1000,
        domain: 'test',
        status: 'pending',
        reference,
        amount: Number(payload?.amount),
        currency: String(payload?.currency || 'GHS').toUpperCase(),
        channel: null,
        paid_at: null,
        created_at: new Date().toISOString(),
        metadata: payload?.metadata ? JSON.parse(payload.metadata) : {},
        gateway_response: 'Pending',
      };
      transactions.set(reference, transaction);
      lastCreate = { payload, reference, transaction };
      return send(200, {
        status: true,
        message: 'Authorization URL created',
        data: {
          authorization_url: `${STUB_BASE}/checkout/${reference}`,
          access_code: `acc_${transactionSeq}`,
          reference,
        },
      });
    }

    const match = url.pathname.match(/^\/transaction\/verify\/([^/]+)$/);
    if (req.method === 'GET' && match) {
      const transaction = transactions.get(decodeURIComponent(match[1]));
      if (!transaction) return send(404, { status: false, message: 'Transaction reference not found' });
      return send(200, { status: true, message: 'Verification successful', data: transaction });
    }

    return send(404, { status: false, message: 'not found' });
  });
});

function signLegacy(rawBody, secret = API_KEY) {
  return createHmac('sha512', secret).update(rawBody, 'utf8').digest('hex');
}

function signV2(rawBody, timestamp = Math.floor(Date.now() / 1000), secret = WEBHOOK_SECRET) {
  const signature = createHmac('sha512', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  return `t=${timestamp},v1=whk_test:${signature}`;
}

const ordersBackup = fs.existsSync(ORDERS_PATH) ? fs.readFileSync(ORDERS_PATH, 'utf-8') : null;
const stockBackup = fs.existsSync(STOCK_PATH) ? fs.readFileSync(STOCK_PATH, 'utf-8') : null;

const server = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(APP_PORT),
    PAYSTACK_SECRET_KEY: API_KEY,
    PAYSTACK_WEBHOOK_SECRET: WEBHOOK_SECRET,
    PAYSTACK_ENV: 'test',
    PAYSTACK_BASE_URL: STUB_BASE,
    PAYSTACK_CURRENCY: 'GHS',
    PAYSTACK_CHANNELS: 'card,mobile_money',
    PAYSTACK_CHECKOUT_EXPIRES_MINUTES: '30',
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
  check('health reports paystack', health.body?.payments?.method === 'paystack', health.body);
  check('health reports configured', health.body?.payments?.configured === true, health.body);
  check('health reports test mode', health.body?.payments?.mode === 'test', health.body);
  check('health reports webhook configured', health.body?.payments?.webhookConfigured === true, health.body);
  check('health reports webhook secret set', health.body?.payments?.webhookSecretSet === true, health.body);
  check('health reports GHS', health.body?.payments?.currency === 'GHS', health.body);
  check('local storage fallback', health.body?.storage?.mode === 'local-json', health.body);

  const settings = await request('/api/payments/settings');
  check('public settings enabled', settings.body?.settings?.enabled === true, settings.body);
  check('public settings method paystack', settings.body?.settings?.method === 'paystack', settings.body);
  check('public settings provider name', settings.body?.settings?.providerName === 'Paystack', settings.body);
  check(
    'public settings payment methods',
    Array.isArray(settings.body?.settings?.paymentMethods) &&
      settings.body.settings.paymentMethods.includes('mobile_money') &&
      settings.body.settings.paymentMethods.includes('card'),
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
        idempotencyKey: `paystack-test-${suffix}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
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
  check('access code stored on order', pay.body?.order?.paymentCheckoutId === 'acc_1', pay.body?.order);
  check('bearer secret key used', lastAuthorization === `Bearer ${API_KEY}`, lastAuthorization);
  check('amount sent as pesewas integer', lastCreate?.payload?.amount === 250000, lastCreate?.payload);
  check('currency sent', lastCreate?.payload?.currency === 'GHS', lastCreate?.payload);
  check(
    'channels sent',
    Array.isArray(lastCreate?.payload?.channels) &&
      lastCreate.payload.channels.includes('mobile_money') &&
      lastCreate.payload.channels.includes('card'),
    lastCreate?.payload
  );
  check('reference persisted on order', lastCreate?.payload?.reference === pay.body?.order?.paymentReference, {
    sent: lastCreate?.payload?.reference,
    stored: pay.body?.order?.paymentReference,
  });
  check(
    'callback URL points back to the order',
    lastCreate?.payload?.callback_url === `${BASE}/order/${encodeURIComponent(order.id)}`,
    lastCreate?.payload?.callback_url
  );
  const sentMetadata = JSON.parse(lastCreate?.payload?.metadata || '{}');
  check('order id in metadata', sentMetadata.order_id === order.id, sentMetadata);
  check('order number in metadata', sentMetadata.order_number === order.orderNumber, sentMetadata);

  const seqAfterCreate = transactionSeq;
  const reuse = await request(`/api/orders/${order.id}/pay`, { method: 'POST' });
  check('open checkout is reused', reuse.status === 200 && reuse.body?.reused === true, reuse.body);
  check('reuse does not create a new transaction', transactionSeq === seqAfterCreate, { seqAfterCreate, transactionSeq });

  console.log('\npending until Paystack confirms');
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
  completeTransaction(lastCreate.reference, { amount: 250000, channel: 'mobile_money' });
  const paidEvent = JSON.stringify({
    event: 'charge.success',
    data: {
      id: lastCreate.transaction.id,
      reference: lastCreate.reference,
      status: 'success',
      amount: 250000,
      currency: 'GHS',
      channel: 'mobile_money',
      paid_at: new Date().toISOString(),
      metadata: { order_id: order.id, order_number: order.orderNumber },
    },
  });

  const paid = await rawPost('/api/payments/paystack/webhook', paidEvent, {
    'x-paystack-signature': signLegacy(paidEvent),
  });
  check('webhook returns paid', paid.body?.state === 'paid', paid.body);

  const paidOrder = await request(`/api/orders/${order.id}`);
  check('order paid after webhook', paidOrder.body?.order?.paymentStatus === 'paid', paidOrder.body?.order);
  check('amount paid recorded', paidOrder.body?.order?.amountPaid === 2500, paidOrder.body?.order?.amountPaid);
  check(
    'Paystack transaction id stored',
    String(paidOrder.body?.order?.paymentTransactionId) === String(lastCreate.transaction.id),
    paidOrder.body?.order?.paymentTransactionId
  );
  check('payment channel stored', paidOrder.body?.order?.paymentMethod === 'mobile_money', paidOrder.body?.order?.paymentMethod);
  check('payment provider stored', paidOrder.body?.order?.paymentProvider === 'paystack', paidOrder.body?.order?.paymentProvider);

  const afterPaidStock = readJson(STOCK_PATH, {})['prod-1'];
  check('stock decremented once', afterPaidStock === startingStock - 1, { startingStock, afterPaidStock });

  const duplicate = await rawPost('/api/payments/paystack/webhook', paidEvent, {
    'x-paystack-signature': signLegacy(paidEvent),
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
  const tampered = await rawPost('/api/payments/paystack/webhook', paidEvent, {
    'x-paystack-signature': signLegacy(paidEvent, 'wrong-secret'),
  });
  check('invalid signature rejected', tampered.status === 400, tampered.body);

  const unknownEvent = JSON.stringify({
    event: 'charge.success',
    data: { id: 999999, reference: 'NK-UNKNOWN', status: 'success', amount: 100, currency: 'GHS' },
  });
  const unknown = await rawPost('/api/payments/paystack/webhook', unknownEvent, {
    'x-paystack-signature': signLegacy(unknownEvent),
  });
  check('unknown reference ignored', unknown.status === 200 && unknown.body?.ignored === true, unknown.body);

  console.log('\nnew Paystack-Signature header');
  const signedOrder = await createOrder('signed');
  const signedPay = await request(`/api/orders/${signedOrder.id}/pay`, { method: 'POST' });
  check('signed checkout created', signedPay.status === 201, signedPay.body);
  completeTransaction(signedPay.body.reference || lastCreate.reference, { amount: 250000, channel: 'card' });
  const signedReference = signedPay.body.reference || lastCreate.reference;
  const signedEvent = JSON.stringify({
    event: 'charge.success',
    data: {
      id: lastCreate.transaction.id,
      reference: signedReference,
      status: 'success',
      amount: 250000,
      currency: 'GHS',
      channel: 'card',
      paid_at: new Date().toISOString(),
      metadata: { order_id: signedOrder.id, order_number: signedOrder.orderNumber },
    },
  });
  const signed = await rawPost('/api/payments/paystack/webhook', signedEvent, {
    'Paystack-Signature': signV2(signedEvent),
  });
  check('Paystack-Signature accepted', signed.status === 200 && signed.body?.state === 'paid', signed.body);

  console.log('\namount mismatch');
  const mismatchOrder = await createOrder('mismatch');
  const mismatchPay = await request(`/api/orders/${mismatchOrder.id}/pay`, { method: 'POST' });
  check('mismatch checkout created', mismatchPay.status === 201, mismatchPay.body);
  completeTransaction(mismatchPay.body.reference || lastCreate.reference, { amount: 100 });
  const mismatchReference = mismatchPay.body.reference || lastCreate.reference;
  completeTransaction(mismatchReference, { amount: 100 });
  const mismatch = await request(`/api/orders/${mismatchOrder.id}/payment/verify`, { method: 'POST' });
  check(
    'mismatch moves to attention',
    mismatch.body?.state === 'attention' && mismatch.body?.order?.paymentStatus === 'attention',
    mismatch.body
  );
  check(
    'mismatch does not decrement stock',
    readJson(STOCK_PATH, {})['prod-1'] === afterPaidStock - 1,
    { expected: afterPaidStock - 1, now: readJson(STOCK_PATH, {})['prod-1'] }
  );

  console.log('\nabandoned transaction');
  const abandonedOrder = await createOrder('abandoned');
  const abandonedPay = await request(`/api/orders/${abandonedOrder.id}/pay`, { method: 'POST' });
  check('abandoned checkout created', abandonedPay.status === 201, abandonedPay.body);
  const abandonedReference = abandonedPay.body.reference || lastCreate.reference;
  completeTransaction(abandonedReference, { status: 'abandoned' });
  const abandoned = await request(`/api/orders/${abandonedOrder.id}/payment/verify`, { method: 'POST' });
  check(
    'abandoned transaction fails the payment',
    abandoned.body?.state === 'failed' && abandoned.body?.order?.paymentStatus === 'failed',
    abandoned.body
  );
  check(
    'abandoned transaction leaves stock alone',
    readJson(STOCK_PATH, {})['prod-1'] === afterPaidStock - 1,
    { expected: afterPaidStock - 1, now: readJson(STOCK_PATH, {})['prod-1'] }
  );

  console.log('\nsecret exposure');
  const publicSettings = await request('/api/payments/settings');
  const serialised = JSON.stringify(publicSettings.body);
  check('public settings never expose secret key', !serialised.includes(API_KEY), publicSettings.body);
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
