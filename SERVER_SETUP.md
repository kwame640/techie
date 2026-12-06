# Business Registration Email Notification System

This document explains how to set up and run the backend server for the NKAY business registration email notification system.

## Overview

When a new business completes and submits the NKAY business registration form, the system automatically sends an email notification to the administrator with all the business information.

## Prerequisites

- Node.js installed on your system
- A Gmail account (or other SMTP email service)
- Basic knowledge of environment variables

## Installation

1. Install the new dependencies:
```bash
npm install
```

This will install:
- `express` - Web server framework
- `cors` - Cross-origin resource sharing
- `dotenv` - Environment variable management
- `nodemailer` - Email sending service

## Configuration

### 1. Set up Email Service

#### Option A: Gmail (Recommended)

1. Go to your Google Account settings
2. Enable 2-Factor Authentication
3. Generate an App Password:
   - Go to Security > 2-Step Verification > App passwords
   - Create a new app password for "Mail"
   - Copy the generated password

#### Option B: Other SMTP Services

You can use other email services like SendGrid, Mailgun, or your own SMTP server. Update the `.env` file accordingly.

### 2. Configure Environment Variables

Edit the `.env` file in the project root:

```env
# Server Configuration
PORT=3001

# Email Configuration (Gmail SMTP)
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_USER=your-email@gmail.com
EMAIL_PASS=your-app-password
EMAIL_FROM=noreply@nkay.com

# Administrator Email
ADMIN_EMAIL=admin@nkay.com
```

**Important:**
- Replace `your-email@gmail.com` with your Gmail address
- Replace `your-app-password` with the Gmail App Password you generated
- Replace `admin@nkay.com` with the administrator's email address

## Running the Server

### Start the Backend Server

In a separate terminal, run:

```bash
npm run server
```

The server will start on port 3001 (or the port specified in `.env`).

### Start the Frontend

In another terminal, run:

```bash
npm run dev
```

## How It Works

1. **User fills registration form** - Business owner completes the 3-step registration form
2. **Form validation** - Required fields are validated before submission
3. **API call** - Frontend sends POST request to `/api/business/register`
4. **Email notification** - Server sends formatted HTML email to administrator
5. **Success response** - User sees success screen with confirmation

## Email Template

The email sent to the administrator includes:

### Business Information
- Business Name
- Business Type
- Business Category
- Business Description

### Contact Information
- Business Email
- Business Phone
- Preferred Contact Method (Email/Phone/WhatsApp)

### Location Information
- Country
- Region
- City
- Business Address

### Registration Details
- Registration Date
- Status (Pending Review)

## API Endpoint

### POST /api/business/register

**Request Body:**
```json
{
  "businessName": "My Business",
  "businessType": "retail",
  "businessCategory": "electronics",
  "email": "business@example.com",
  "phone": "+233 XX XXX XXXX",
  "address": "123 Main Street",
  "city": "Accra",
  "region": "Greater Accra",
  "country": "Ghana",
  "preferredContactMethod": "email",
  "description": "Business description here",
  "logo": null
}
```

**Response:**
```json
{
  "success": true,
  "message": "Business registration submitted successfully"
}
```

## Troubleshooting

### Email Not Sending

1. **Check SMTP credentials** - Verify EMAIL_USER and EMAIL_PASS are correct
2. **Check firewall** - Ensure port 587 is not blocked
3. **Check Gmail settings** - Ensure "Less secure app access" is enabled if using older Gmail accounts
4. **Check logs** - Look for error messages in the server console

### Server Not Starting

1. **Check port availability** - Ensure port 3001 is not in use
2. **Check dependencies** - Run `npm install` to ensure all packages are installed
3. **Check Node.js version** - Ensure you're using a compatible Node.js version

### CORS Errors

If you encounter CORS errors when the frontend tries to connect to the backend:

1. The server is configured to allow CORS from all origins
2. If you need to restrict origins, modify the CORS configuration in `server/index.js`

## Security Notes

- **Never commit `.env` file** to version control
- **Use strong passwords** for email accounts
- **Consider using environment-specific configs** for development and production
- **Implement rate limiting** in production to prevent abuse
- **Add authentication** to protect the API endpoints

## Production Deployment

For production deployment:

1. Use a production-grade email service (SendGrid, Mailgun, AWS SES)
2. Use environment variables for all sensitive data
3. Implement proper error handling and logging
4. Add rate limiting and authentication
5. Use HTTPS for all communications
6. Set up monitoring and alerts

## Checkout & Paystack Payments

The storefront checkout (`/customer/checkout`) creates the order on the server.
The server never trusts prices sent by the browser: it prices every item from
`server/data/catalogue.json`.

NKAY collects payments through **Paystack hosted checkout**. Customers pay with
card or mobile money on Paystack's page. The flow is:

1. Customer fills in delivery details and places the order. The order is created
   with `paymentStatus: "pending"`.
2. When the customer continues to payment, the server calls
   `POST /transaction/initialize` with the exact order total expressed in
   **minor units** (pesewas for GHS — `250000` means ₵2,500.00), a unique
   `reference`, and `callback_url` set to
   `${PUBLIC_APP_URL}/order/:orderId`. Paystack returns an `authorization_url`,
   an `access_code` and the `reference`. The browser is redirected to
   `authorization_url` to pay.
3. NKAY never sees the customer's card or mobile money PIN — payment happens
   entirely on Paystack's hosted page.
4. After paying, Paystack redirects the customer back to
   `${PUBLIC_APP_URL}/order/:orderId?reference=...`. The redirect is only a
   hint — it never marks the order paid.
5. Paystack sends a signed webhook (`charge.success`, `charge.failed`) to
   `${PUBLIC_SERVER_URL}/api/payments/paystack/webhook`. The webhook only
   triggers a re-check — the body is never trusted.
6. The server verifies the payment with
   `GET /transaction/verify/{reference}` and only marks the order paid when
   Paystack reports the charge successful, and the amount and currency match
   the order exactly.
7. On a verified payment the order becomes `paid` / `confirmed` and stock is
   decremented exactly once, inside one Firestore transaction.
8. If the webhook is delayed or never arrives, the order page polls the server
   and a background reconciler re-checks live transactions.
9. If Paystack confirms money but the order cannot be fulfilled automatically
   (stock sold out, amount mismatch, unexpected currency), the order moves to
   `paymentStatus: "attention"`. The customer is told not to pay again and an
   admin arranges a refund.

The browser can never mark an order paid. It can only ask the server to
re-check, and the server decides from Paystack's transaction verification
response.

### 1. Regenerate the product catalogue

Prices and stock are generated from the frontend product data:

```bash
npm run sync:catalogue
```

Run this whenever products or prices change in `src/data/marketplaceData.ts` or
`src/data/products.ts`.

### 2. Get Paystack credentials

1. Create a Paystack account and open the dashboard.
2. Copy a **secret key** from **Settings → API Keys & Webhooks**. Test keys
   start with `sk_test_`; live keys start with `sk_live_`.
3. Add a webhook endpoint pointing at
   `${PUBLIC_SERVER_URL}/api/payments/paystack/webhook` and subscribe to
   `charge.success` and `charge.failed`.
4. Copy the webhook signing secret if one is shown — this is
   `PAYSTACK_WEBHOOK_SECRET`.

Test mode uses `https://api.paystack.co`; live uses the same base URL with live
credentials. The mode is set by `PAYSTACK_ENV` (`test` or `live`) and/or
`PAYSTACK_BASE_URL`. Checkout stays disabled until `PAYSTACK_SECRET_KEY` is
present.

The bots and the checkout page never see the secret key or webhook secret.
Webhook signatures are verified against `Paystack-Signature`, which carries
`{timestamp}.{hex HMAC-SHA512}` segments keyed by `PAYSTACK_WEBHOOK_SECRET`
(`whsec_...`; comma-separate multiple secrets during rotation); the signature
timestamp must be within `PAYSTACK_WEBHOOK_TOLERANCE_SECONDS` of now. When no
webhook secret is
configured the server falls back to the legacy `x-paystack-signature` header,
computed as an HMAC-SHA512 of the raw body keyed by the secret key. The raw
body is captured before JSON parsing.

### 3. Environment variables

Copy `.env.example` to `.env` and fill in:

```env
# Required for checkout to accept payments
PAYSTACK_SECRET_KEY=sk_test_...

# Recommended: webhook signing secret (whsec_...)
PAYSTACK_WEBHOOK_SECRET=

# "test" or "live"
PAYSTACK_ENV=test

# Optional overrides (defaults shown)
PAYSTACK_BASE_URL=https://api.paystack.co
PAYSTACK_CURRENCY=GHS
PAYSTACK_CHANNELS=card,mobile_money
PAYSTACK_TIMEOUT_MS=20000
PAYSTACK_CHECKOUT_EXPIRES_MINUTES=1440
PAYSTACK_WEBHOOK_TOLERANCE_SECONDS=300
PAYSTACK_WEBHOOK_URL=

# Public URL of the storefront, e.g. https://nkay.example
PUBLIC_APP_URL=https://nkay.example

# Public HTTPS base URL of this server, e.g. https://api.nkay.example
# The webhook becomes ${PUBLIC_SERVER_URL}/api/payments/paystack/webhook
# Falls back to PUBLIC_APP_URL when omitted.
PUBLIC_SERVER_URL=https://api.nkay.example
```

Secrets are read only on the server and are never sent to the browser. Checkout is
disabled until `PAYSTACK_SECRET_KEY` exists. `/api/health` reports the payment
configuration and, when something is missing, `missing` lists the variable
names so the checkout shows a setup message instead of accepting money.

### 4. Admin operations

Open **Admin → Orders & payments**. The filters are **Needs attention**,
**In progress**, **Awaiting payment**, **Paid**, **Not confirmed** and
**All orders**.

The top card shows whether Paystack is configured, whether test or live keys
are in use, the currency and channels, the webhook URL and whether it is
HTTPS, which credentials are set, the API base URL and the checkout window.
Configuration is environment-based, so there is nothing to edit in the
dashboard.

For any unpaid order, **Re-check with Paystack** fetches the latest transaction
via `GET /transaction/verify/{reference}` and applies the same verification
rules as the customer flow. Use it when a customer says they paid but the page
has not updated.

**Needs attention** means Paystack confirmed money but automatic fulfilment
was not safe. Never ask that customer to pay again. Compare the amount paid and
the order total, then refund or fulfil manually.

An unpaid checkout expires after `PAYSTACK_CHECKOUT_EXPIRES_MINUTES` (1440 —
24 hours — by default). The customer can start a new payment from the order
page. The server reuses an open transaction while it is still valid and caps
how many attempts an order can have. Every new attempt gets a fresh
`reference`, because Paystack requires references to be unique.

### 5. Data storage

Orders and stock live in **Cloud Firestore** so they survive redeploys and are
shared by every serverless instance. The app reuses the Firebase service account
already used for OTPs and business registrations.

Set these environment variables (a Firebase service account key):

```env
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_CLIENT_EMAIL=firebase-adminsdk-xxxxx@your-project-id.iam.gserviceaccount.com
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
```

The private key can be pasted with literal `\n` sequences; the server normalises
it. Create the key in Firebase Console → **Project settings** → **Service
accounts** → **Generate new private key**.

Firestore collections:

| Collection | Document | Purpose |
|---|---|---|
| `orders` | one document per order id | Full order and payment record |
| `stock` | one document per product id, field `value` | Remaining units after sales |

No composite indexes are required.

**Fail-closed behaviour:** when `VERCEL` is set and Firebase is not configured,
`POST /api/orders` returns `503 ORDER_STORAGE_NOT_CONFIGURED` instead of writing
the order to `/tmp`. This prevents taking money for an order that could vanish.
`GET /api/health` reports it:

```json
"storage": { "mode": "local-json", "durable": false }
```

Set the three Firebase variables and redeploy until it reads
`{ "mode": "firestore", "durable": true }`.

Local development without Firebase still uses the JSON files under
`server/models/data/` (`orders.json`, `stock.json`), which are git-ignored. This
fallback is single-process only — never use it in production.

Stock is decremented inside the same Firestore transaction that marks the order
paid, so a webhook and a status poll arriving on different instances cannot both
reduce stock.

### 6. Testing without live credentials

`PAYSTACK_BASE_URL` exists so the integration can be exercised against a local
stub. Run:

```bash
npm run test:payments
```

The test starts a stub Paystack API and the real server, then covers hosted
checkout initialisation, signed webhooks, duplicate delivery, amount mismatch,
expiry, failed charges, and secret exposure. It never calls the real Paystack
API and does not change live data.

For a real test-mode test, set `PAYSTACK_ENV=test` with a test secret key and
webhook secret, deploy public `PUBLIC_APP_URL` and `PUBLIC_SERVER_URL` values,
and pay with the test card or mobile money credentials Paystack provides.
Paystack refuses localhost callback URLs, so the callback page must be publicly
reachable.

The integration is also safe to test manually:

- Submitting the same order twice with the same `idempotencyKey` returns the
  original order instead of creating a second one.
- A webhook and a page poll arriving together mark the order paid once.
- A webhook for an unknown reference is acknowledged and ignored.
- A webhook only triggers a Paystack transaction verification; the body is never
  trusted.
- An invalid or stale webhook signature is rejected before any processing.
- A paid amount or currency that does not match the order never decrements stock;
  the order becomes `attention`.
- An expired checkout can be replaced from the order page without double-charging.
- Missing or rejected Paystack credentials surface as a configuration error, not
  as a customer payment failure.



## Support

For issues or questions about the email notification system, please contact the development team.
