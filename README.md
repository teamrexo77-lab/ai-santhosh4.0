# Santhosh AI 4.1.1 — Vercel Environment Edition

This update keeps the existing Santhosh AI interface, its dark charcoal / muted-blue design, Google sign-in, and Groq chat proxy. Billing and the separate animated `admin.html` dashboard now run through Vercel serverless API routes. Firebase is used for Authentication and Firestore storage. **Google Cloud Shell and Firebase Cloud Functions are not required.**

## Included

- `index.html` — existing Santhosh AI chat app; its Admin option opens `/admin.html` for allowlisted admins.
- `admin.html` — animated, responsive admin panel using the same palette as the main app.
- `api/chat.js` — existing Groq chat proxy; keeps `GROQ_API_KEY` server-side.
- `api/billing.js` — server-side authentication, fixed plans, coupon rules, payment order creation, payment verification, subscription records and admin reporting.
- `api/config.js` — serves only the public Firebase web configuration from Vercel environment variables.
- `firestore.rules` — denies all browser-side Firestore access; the Vercel backend uses Firebase Admin SDK.

## 20 admin / business features

1. Registered-account count.
2. Total subscription records.
3. Active subscriber count.
4. Successful payment count.
5. Pending payment count.
6. Verified revenue total (based on the latest 1,000 orders loaded by the dashboard).
7. Recent payment overview.
8. Searchable payment history.
9. Searchable subscriber list.
10. Searchable registered-user list.
11. Five fixed subscription plans.
12. Server-locked plan prices and durations.
13. Publish / hide each plan.
14. Create percentage coupons.
15. Create fixed-INR coupons.
16. Set maximum total coupon uses.
17. Set per-account coupon limits.
18. Schedule coupon start and expiry dates.
19. Target coupons to one plan or all plans.
20. Revoke / re-enable coupons while preserving usage history.

The dashboard also includes purchases and verified revenue broken down by plan, CSV export, manual refresh, searchable lists and an admin activity log.

The dashboard also includes purchases and verified revenue broken down by plan, CSV export, manual refresh, searchable lists and an admin activity log.

Also included: CSV payment export, manual refresh, coupon usage counters, and an admin activity log for coupon and plan changes. The dashboard displays up to 300 rows in each detail list; summary counts are calculated from up to 1,000 recent orders, up to 1,000 subscription records and up to 10,000 Firebase accounts.

## Fixed plans

| Plan | Price | Duration |
|---|---:|---:|
| 1 Month | ₹19 | 30 days |
| 3 Months | ₹39 | 90 days |
| 6 Months | ₹59 | 180 days |
| 1 Year | ₹79 | 365 days |
| 2 Years | ₹99 | 730 days |

Prices and durations are defined in `api/billing.js`, not submitted by the browser. The admin panel cannot create custom plans or change prices/durations. It can only publish or hide one of these five presets.

## Vercel Environment Variables

In Vercel, open the existing Santhosh AI project → **Settings → Environment Variables**. Add the following variables for the **Production** environment (and Preview too, if you use preview deployments):

| Name | Value |
|---|---|
| `GROQ_API_KEY` | Keep your existing value. Do not replace it. |
| `FIREBASE_PROJECT_ID` | `santhosh-434ee` |
| `FIREBASE_API_KEY` | Firebase web app API key (public client configuration). |
| `FIREBASE_AUTH_DOMAIN` | `santhosh-434ee.firebaseapp.com` |
| `FIREBASE_APP_ID` | Firebase web app ID. |
| `FIREBASE_SERVICE_ACCOUNT` | Complete service-account JSON, pasted as one value. This is private. |
| `ADMIN_EMAILS` | Admin Google account email(s), comma-separated. |
| `FAMGATEWAY_API_KEY` | Merchant API key. This is private. |
| `APP_BASE_URL` | `https://santhosh-ai-4.vercel.app` |

After adding or changing variables, redeploy the Vercel project for the new values to take effect.

### Firebase service-account value

The Vercel backend needs Firebase Admin SDK credentials to verify login tokens and securely access Firestore. An authorized project owner should create/download a service-account key from Firebase Console → Project settings → Service accounts. Paste the complete JSON into the Vercel variable named `FIREBASE_SERVICE_ACCOUNT` (not into the website, source files, chat, or a public variable). Never commit or share the JSON file. Restrict access to the Vercel project and rotate the key if it is exposed.

The Firebase web values (`FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID`) are public app configuration. The service-account JSON and payment API key are private server credentials.

### Admin activation

1. Choose the Google account that should administer the site.
2. Add its exact email address to `ADMIN_EMAILS` in Vercel. Multiple admin emails can be comma-separated.
3. Save and redeploy.
4. Sign into Santhosh AI with that Google account. The Admin option will appear; `/admin.html` also checks the allowlist on the server.
5. To revoke admin access, remove the email from `ADMIN_EMAILS` and redeploy.

Admin authorization is checked server-side against a verified Firebase ID token and the Vercel-only allowlist. A browser-side flag cannot grant admin access.

## Firebase Console setup

1. Confirm Firebase Authentication → Sign-in method → Google is enabled.
2. In Authentication → Settings → Authorized domains, include `santhosh-ai-4.vercel.app` and any custom domain you use.
3. Confirm Cloud Firestore exists.
4. Open Firestore → Rules, replace the rules with the contents of `firestore.rules`, and Publish. This intentionally blocks browser access; the Vercel backend uses Firebase Admin SDK.

## FamGateway payment setup and important verification note

Set `FAMGATEWAY_API_KEY` only in Vercel Environment Variables. Do not put it in `index.html`, `admin.html`, browser storage, public source, or a `NEXT_PUBLIC_` / `VITE_` variable. The server creates payment orders and checks the provider's verification response before activating a subscription. It checks the reported status and amount; a browser redirect alone never activates a plan.

**Do not accept live payments until the merchant account owner has confirmed the current FamGateway API endpoint and response schema.** The previous package's documentation review found inconsistencies: the create-order guide and REST reference name different endpoint paths, and the verification/webhook details need confirmation. This update retains the known integration path pending confirmation. No live payment has been run or verified as part of preparing this ZIP. The payment merchant account, provider onboarding, identity/KYC and credentials must be managed by an eligible adult or authorized business representative where required.

## Security and deployment notes

- `FIREBASE_SERVICE_ACCOUNT` and `FAMGATEWAY_API_KEY` are server-only Vercel variables. Never prefix them with `NEXT_PUBLIC_` or `VITE_`.
- Firebase public web configuration is intentionally returned by `/api/config`; it is not an Admin SDK credential.
- Firestore browser rules deny direct reads/writes to billing data.
- Admin email allowlisting is enforced inside `/api/billing`, after Firebase ID-token verification.
- Fixed prices are checked on the server. Client-side price edits cannot change the charge.
- Payment confirmation is idempotent for an order and verifies the amount before subscription activation.
- Coupon revocation prevents future use but retains the coupon record and counts.
- Expired pending-order coupon reservations are cleaned opportunistically when the billing/dashboard endpoints run; this build does not use a scheduled background job.
- The dashboard's summary covers the latest 1,000 orders and up to 1,000 subscription records, and lists up to 300 rows per section. It is intended for a small initial deployment, not high-volume accounting.
- Before production, test the full flow with a low-value transaction under adult supervision and confirm provider settlement and refunds independently.

## Deployment

This ZIP contains the updated project source. Keep the existing Vercel project and its existing `GROQ_API_KEY`. Replace the deployed project files with the contents of this ZIP using a deployment method supported by your existing Vercel project. Environment variables alone do not upload or deploy changed source code. After deployment, set the variables above, publish Firestore rules, then test Google sign-in, admin access, coupons, and payment verification before enabling real sales.
