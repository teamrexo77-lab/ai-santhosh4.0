# Santhosh AI 4.1.1 — Feature status

## Implemented in this source package
- [x] Existing chat interface retained.
- [x] Existing Groq chat proxy retained; GROQ_API_KEY stays server-side.
- [x] Firebase Google Authentication initialized from Vercel public configuration endpoint.
- [x] Vercel server-side billing API using Firebase Admin SDK.
- [x] Server-side admin email allowlist using ADMIN_EMAILS.
- [x] Separate responsive and animated admin.html using the main app's charcoal / muted-blue palette.
- [x] Five fixed subscription plans: ₹19 / ₹39 / ₹59 / ₹79 / ₹99.
- [x] Plan prices and durations locked server-side; admin can only publish/hide presets.
- [x] Coupon creation, percentage/fixed discounts, usage limits, per-account limits, start/end dates, plan targeting, revoke and re-enable.
- [x] Coupon usage counters and stale pending reservation cleanup when billing endpoints run.
- [x] FamGateway order creation and server-side payment verification path.
- [x] Subscription activation only after verified status and matching amount (or a valid 100% coupon).
- [x] Admin metrics for users, subscribers, paid/pending orders and verified revenue.
- [x] User, subscriber, payment and coupon tables with search filters.
- [x] CSV export and admin action log.
- [x] Firestore browser rules deny all direct access.
- [x] Vercel environment-variable template and setup guide.

## Not yet completed / must be verified before production
- [ ] Upload/deploy this source to the existing Vercel project.
- [ ] Add all required Vercel Environment Variables.
- [ ] Publish firestore.rules in Firebase Console.
- [ ] Confirm FamGateway's current create-order endpoint and exact verification response schema with the merchant provider.
- [ ] Test Google sign-in, admin allowlist, coupon lifecycle and payment verification in a test environment.
- [ ] Confirm successful settlement/refund process with the payment provider.

This package is source code, not a live deployment. No live payment has been tested.
