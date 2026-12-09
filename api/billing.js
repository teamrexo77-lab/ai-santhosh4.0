'use strict';

const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');

const PLANS = [
  { id: 'month-1', name: '1 Month', priceInr: 19, durationDays: 30, description: 'Premium access for 1 month' },
  { id: 'month-3', name: '3 Months', priceInr: 39, durationDays: 90, description: 'Premium access for 3 months' },
  { id: 'month-6', name: '6 Months', priceInr: 59, durationDays: 180, description: 'Premium access for 6 months' },
  { id: 'year-1', name: '1 Year', priceInr: 79, durationDays: 365, description: 'Premium access for 1 year' },
  { id: 'year-2', name: '2 Years', priceInr: 99, durationDays: 730, description: 'Premium access for 2 years' }
];
const CREATE_ORDER_URL = 'https://famgateway.in/api/create-order';
const VERIFY_ORDER_URL = 'https://famgateway.in/api/verify-order.php';

function services() {
  if (!getApps().length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT is missing in Vercel Environment Variables.');
    let account;
    try { account = JSON.parse(raw); } catch (_) { throw new Error('FIREBASE_SERVICE_ACCOUNT must contain valid JSON.'); }
    initializeApp({ credential: cert(account), projectId: process.env.FIREBASE_PROJECT_ID || account.project_id });
  }
  return { auth: getAuth(), db: getFirestore() };
}
const safeMoney = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const cleanCode = v => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40);
const isoText = ts => ts && typeof ts.toDate === 'function' ? ts.toDate().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '';
const dateValue = v => { if (!v) return null; const raw=String(v); const d = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : raw + '+05:30'); if (!Number.isFinite(d.getTime())) throw new Error('Invalid date.'); return Timestamp.fromDate(d); };

async function identity(req, admin = false) {
  const { auth, db } = services();
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw Object.assign(new Error('Please sign in with Google.'), { status: 401 });
  let user;
  try { user = await auth.verifyIdToken(token, true); }
  catch (_) { throw Object.assign(new Error('Your login has expired. Sign in again.'), { status: 401 }); }
  const emails = String(process.env.ADMIN_EMAILS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  const isAdmin = !!user.email && emails.includes(user.email.toLowerCase());
  if (admin && !isAdmin) throw Object.assign(new Error('Administrator access is not enabled for this account.'), { status: 403 });
  await db.collection('appUsers').doc(user.uid).set({ uid: user.uid, email: user.email || '', name: user.name || '', photoURL: user.picture || '', lastSeenAt: FieldValue.serverTimestamp() }, { merge: true });
  return { user, isAdmin, auth, db };
}
function planById(id) { return PLANS.find(p => p.id === String(id || '')); }
async function activePlan(db, id) {
  const p = planById(id);
  if (!p) throw Object.assign(new Error('Choose one of the available fixed plans.'), { status: 400 });
  const setting = await db.collection('planSettings').doc(p.id).get();
  if (setting.exists && setting.data().active === false) throw Object.assign(new Error('This plan is currently unavailable.'), { status: 409 });
  return p;
}
async function couponQuote(db, input, plan, uid) {
  const code = cleanCode(input);
  if (!code) return { code: null, discountAmount: 0, finalAmount: plan.priceInr };
  const snap = await db.collection('coupons').doc(code).get();
  if (!snap.exists) throw Object.assign(new Error('Coupon code was not found.'), { status: 404 });
  const c = snap.data(), now = Date.now();
  if (c.active !== true) throw Object.assign(new Error('This coupon has been revoked or disabled.'), { status: 409 });
  if (c.startsAt && c.startsAt.toMillis() > now) throw Object.assign(new Error('This coupon is not active yet.'), { status: 409 });
  if (c.endsAt && c.endsAt.toMillis() < now) throw Object.assign(new Error('This coupon has expired.'), { status: 409 });
  if (Array.isArray(c.planIds) && !c.planIds.includes('*') && !c.planIds.includes(plan.id)) throw Object.assign(new Error('This coupon does not apply to this plan.'), { status: 409 });
  const use = await db.collection('couponUserUses').doc(`${code}__${uid}`).get();
  const usedByUser = use.exists ? Number(use.data().count || 0) + Number(use.data().reservedCount || 0) : 0;
  if (Number(c.maxUsesPerUser || 1) > 0 && usedByUser >= Number(c.maxUsesPerUser || 1)) throw Object.assign(new Error('You have reached this coupon use limit.'), { status: 409 });
  if (Number(c.maxUses || 0) > 0 && Number(c.usedCount || 0) + Number(c.reservedCount || 0) >= Number(c.maxUses)) throw Object.assign(new Error('This coupon has reached its usage limit.'), { status: 409 });
  const raw = c.discountType === 'fixed' ? Number(c.discountValue) : plan.priceInr * Number(c.discountValue) / 100;
  const discountAmount = Math.min(plan.priceInr, safeMoney(raw));
  return { code, discountAmount, finalAmount: safeMoney(plan.priceInr - discountAmount) };
}
async function activateFree(db, uid, user, plan, quote) {
  const orderId = `FREE_${Date.now()}_${uid.slice(0, 8)}`;
  await db.runTransaction(async tx => {
    const subRef = db.collection('subscriptions').doc(uid);
    const sub = await tx.get(subRef);
    let couponSnap = null, useSnap = null;
    const cRef = quote.code ? db.collection('coupons').doc(quote.code) : null;
    const uRef = quote.code ? db.collection('couponUserUses').doc(`${quote.code}__${uid}`) : null;
    if (cRef) [couponSnap, useSnap] = await Promise.all([tx.get(cRef), tx.get(uRef)]);
    if (cRef) {
      if (!couponSnap.exists || couponSnap.data().active !== true) throw new Error('Coupon is no longer available.');
      const c = couponSnap.data(), count = Number(useSnap.exists ? useSnap.data().count || 0 : 0), reserved = Number(useSnap.exists ? useSnap.data().reservedCount || 0 : 0);
      if (c.maxUses > 0 && Number(c.usedCount || 0) + Number(c.reservedCount || 0) >= Number(c.maxUses)) throw new Error('Coupon usage limit reached.');
      if (count + reserved >= Number(c.maxUsesPerUser || 1)) throw new Error('Your coupon usage limit is reached.');
    }
    const now = Date.now(), priorExpiry = sub.exists && sub.data().expiresAt && sub.data().expiresAt.toMillis() > now ? sub.data().expiresAt.toMillis() : now;
    tx.set(subRef, { uid, email: user.email || '', planId: plan.id, planName: plan.name, status: 'active', startedAt: Timestamp.fromMillis(now), expiresAt: Timestamp.fromMillis(priorExpiry + plan.durationDays * 86400000), updatedAt: FieldValue.serverTimestamp(), lastOrderId: orderId }, { merge: true });
    tx.create(db.collection('paymentOrders').doc(orderId), { orderId, uid, email: user.email || '', planId: plan.id, planName: plan.name, amount: 0, payableAmount: 0, couponCode: quote.code, status: 'paid', createdAt: FieldValue.serverTimestamp(), paidAt: FieldValue.serverTimestamp() });
    if (cRef) { tx.update(cRef, { usedCount: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }); tx.set(uRef, { count: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }, { merge: true }); }
  });
  return { free: true, orderId, planName: plan.name, amount: 0 };
}
async function releaseReservation(db, orderId, order) {
  const orderRef = db.collection('paymentOrders').doc(orderId);
  await db.runTransaction(async tx => {
    const o = await tx.get(orderRef);
    if (!o.exists || o.data().status !== 'pending') return;
    tx.update(orderRef, { status: 'expired', expiredAt: FieldValue.serverTimestamp() });
    if (order.couponCode) {
      const cRef = db.collection('coupons').doc(order.couponCode), uRef = db.collection('couponUserUses').doc(`${order.couponCode}__${order.uid}`);
      const [c, u] = await Promise.all([tx.get(cRef), tx.get(uRef)]);
      if (c.exists) tx.update(cRef, { reservedCount: Math.max(0, Number(c.data().reservedCount || 0) - 1), updatedAt: FieldValue.serverTimestamp() });
      if (u.exists) tx.update(uRef, { reservedCount: Math.max(0, Number(u.data().reservedCount || 0) - 1), updatedAt: FieldValue.serverTimestamp() });
    }
  });
}
async function completePayment(db, uid, orderId, utr) {
  const orderRef = db.collection('paymentOrders').doc(orderId), subRef = db.collection('subscriptions').doc(uid);
  const orderSnap = await orderRef.get();
  if (!orderSnap.exists || orderSnap.data().uid !== uid) throw Object.assign(new Error('Payment order not found.'), { status: 404 });
  const order = orderSnap.data();
  if (order.status === 'paid') return { paid: true, alreadyPaid: true };
  if (order.status !== 'pending') return { paid: false };
  await db.runTransaction(async tx => {
    const [o, s] = await Promise.all([tx.get(orderRef), tx.get(subRef)]);
    if (!o.exists || o.data().status !== 'pending') { if (o.exists && o.data().status === 'paid') return; throw new Error('This order is no longer pending.'); }
    let cRef = null, uRef = null, c = null, u = null, utrRef = null;
    if (order.couponCode) { cRef = db.collection('coupons').doc(order.couponCode); uRef = db.collection('couponUserUses').doc(`${order.couponCode}__${uid}`); [c, u] = await Promise.all([tx.get(cRef), tx.get(uRef)]); }
    if (utr) { utrRef = db.collection('paymentRefs').doc(String(utr)); const t = await tx.get(utrRef); if (t.exists && t.data().orderId !== orderId) throw new Error('This payment reference has already been used.'); }
    const now = Date.now(), expiry = s.exists && s.data().expiresAt && s.data().expiresAt.toMillis() > now ? s.data().expiresAt.toMillis() : now;
    tx.set(subRef, { uid, email: order.email || '', planId: order.planId, planName: order.planName, status: 'active', startedAt: Timestamp.fromMillis(now), expiresAt: Timestamp.fromMillis(expiry + Number(order.durationDays) * 86400000), updatedAt: FieldValue.serverTimestamp(), lastOrderId: orderId }, { merge: true });
    tx.update(orderRef, { status: 'paid', paidAt: FieldValue.serverTimestamp(), utr: utr || null });
    if (cRef && c && c.exists) { tx.update(cRef, { usedCount: FieldValue.increment(1), reservedCount: Math.max(0, Number(c.data().reservedCount || 0) - 1), updatedAt: FieldValue.serverTimestamp() }); tx.set(uRef, { count: Number(u.exists ? u.data().count || 0 : 0) + 1, reservedCount: Math.max(0, Number(u.exists ? u.data().reservedCount || 0 : 0) - 1), updatedAt: FieldValue.serverTimestamp() }, { merge: true }); }
    if (utrRef) tx.create(utrRef, { orderId, uid, createdAt: FieldValue.serverTimestamp() });
  });
  return { paid: true, alreadyPaid: false };
}
async function cleanupOldOrders(db) {
  const cutoff = Date.now() - 15 * 60 * 1000;
  const pending = await db.collection('paymentOrders').where('status','==','pending').limit(500).get();
  for (const snap of pending.docs) {
    const created = snap.data().createdAt;
    if (created && created.toMillis() < cutoff) {
      try { await releaseReservation(db, snap.id, snap.data()); } catch (e) { console.error('Could not release stale coupon reservation', snap.id, e.message); }
    }
  }
}

async function dashboard(db, auth) {
  const [subSnap, orderSnap, couponSnap, settingsSnap, auditSnap] = await Promise.all([
    db.collection('subscriptions').limit(1000).get(), db.collection('paymentOrders').orderBy('createdAt', 'desc').limit(1000).get(),
    db.collection('coupons').orderBy('createdAt', 'desc').limit(300).get(), db.collection('planSettings').get(), db.collection('adminAudit').orderBy('createdAt','desc').limit(100).get()
  ]);
  const users = []; let pageToken;
  do { const page = await auth.listUsers(1000, pageToken); users.push(...page.users); pageToken = page.pageToken; } while (pageToken && users.length < 10000);
  const subs = subSnap.docs.map(d => { const x = d.data(); return { uid: d.id, email: x.email || '', planName: x.planName || x.planId || '', status: x.status || 'unknown', expiresAt: isoText(x.expiresAt), active: x.status === 'active' && x.expiresAt && x.expiresAt.toMillis() > Date.now() }; });
  const orders = orderSnap.docs.map(d => { const x = d.data(); return { orderId: d.id, uid: x.uid, email: x.email || '', planName: x.planName || '', amount: Number(x.payableAmount ?? x.amount ?? 0), status: x.status || '', createdAt: isoText(x.createdAt), paidAt: isoText(x.paidAt), couponCode: x.couponCode || '' }; });
  const coupons = couponSnap.docs.map(d => { const x = d.data(); return { code: d.id, discountType: x.discountType, discountValue: x.discountValue, maxUses: x.maxUses || 0, maxUsesPerUser: x.maxUsesPerUser || 1, usedCount: x.usedCount || 0, reservedCount: x.reservedCount || 0, active: x.active === true, endsAt: isoText(x.endsAt), planIds: x.planIds || ['*'] }; });
  const settings = Object.fromEntries(settingsSnap.docs.map(d => [d.id, d.data()]));
  const userRows = users.map(u => ({ uid: u.uid, email: u.email || '', name: u.displayName || '', createdAt: u.metadata.creationTime || '', lastSignIn: u.metadata.lastSignInTime || '', disabled: u.disabled }));
  const audit = auditSnap.docs.map(d => ({ actor:d.data().actor || '', action:d.data().action || '', target:d.data().target || '', at:isoText(d.data().createdAt) }));
  const paid = orders.filter(o => o.status === 'paid');
  const activeSubs = subs.filter(s => s.active);
  const planSales = PLANS.map(p => { const matches=paid.filter(o => o.planName===p.name); return { planId:p.id, planName:p.name, purchases:matches.length, revenue:safeMoney(matches.reduce((n,o)=>n+o.amount,0)) }; });
  return {
    metrics: { totalUsers: users.length, totalSubscribers: subs.length, activeSubscribers: activeSubs.length, paidOrders: paid.length, pendingOrders: orders.filter(o => o.status === 'pending').length, totalRevenue: safeMoney(paid.reduce((n, o) => n + o.amount, 0)), totalCoupons: coupons.length, activeCoupons: coupons.filter(c => c.active).length },
    plans: PLANS.map(p => ({ ...p, active: !(settings[p.id] && settings[p.id].active === false) })), planSales, coupons, subscriptions: subs.slice(0, 300), orders: orders.slice(0, 300), users: userRows.slice(0, 300), audit
  };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }); }
  try {
    const body = req.body || {};
    const action = String(body.action || '');
    const isAdminAction = ['getAdminDashboard','createCoupon','setCouponActive','setPlanActive'].includes(action);
    const { user, isAdmin, auth, db } = await identity(req, isAdminAction);
    if (action === 'admin-check') return res.status(200).json({ isAdmin });
    if (action === 'getBillingOverview') {
      const [sub, pending, settings] = await Promise.all([db.collection('subscriptions').doc(user.uid).get(), db.collection('paymentOrders').where('uid','==',user.uid).limit(30).get(), db.collection('planSettings').get()]);
      const flags = Object.fromEntries(settings.docs.map(d => [d.id,d.data()]));
      let subscription = null;
      if (sub.exists) { const s = sub.data(); subscription = { planId:s.planId, planName:s.planName, status:s.status === 'active' && s.expiresAt && s.expiresAt.toMillis() > Date.now() ? 'active':'expired', expiresAtText:isoText(s.expiresAt) }; }
      return res.status(200).json({ plans: PLANS.filter(p => !(flags[p.id] && flags[p.id].active === false)), subscription, pendingOrders:pending.docs.filter(d => d.data().status==='pending').slice(0,5).map(d => ({orderId:d.id,createdAt:isoText(d.data().createdAt)})) });
    }
    if (action === 'quotePlan') {
      await cleanupOldOrders(db);
      const p = await activePlan(db, body.planId), q = await couponQuote(db, body.couponCode, p, user.uid);
      return res.status(200).json({ planId:p.id, planName:p.name, baseAmount:p.priceInr, discountAmount:q.discountAmount, finalAmount:q.finalAmount });
    }
    if (action === 'createPaymentOrder') {
      await cleanupOldOrders(db);
      const p = await activePlan(db, body.planId), q = await couponQuote(db, body.couponCode, p, user.uid);
      if (q.finalAmount <= 0) return res.status(200).json(await activateFree(db,user.uid,user,p,q));
      const apiKey = process.env.FAMGATEWAY_API_KEY;
      if (!apiKey) throw Object.assign(new Error('FAMGATEWAY_API_KEY is not configured in Vercel.'), { status: 503 });
      const baseUrl = process.env.APP_BASE_URL || 'https://santhosh-ai-4.vercel.app';
      const providerRes = await fetch(CREATE_ORDER_URL, { method:'POST', signal:AbortSignal.timeout(15000), headers:{'Content-Type':'application/json','Accept':'application/json','X-Api-Key':apiKey}, body:JSON.stringify({ amount:q.finalAmount, customer_name:user.name || user.email || 'Santhosh AI user', customer_email:user.email || undefined, redirect_url:`${baseUrl}/?payment=return` }) });
      const pd = await providerRes.json().catch(()=>({}));
      if (!providerRes.ok || pd.status !== 'success' || !pd.data || !pd.data.order_id || !pd.data.checkout_url) throw Object.assign(new Error('FamGateway did not return a valid checkout order. Confirm its current API endpoint and response format.'), { status:502 });
      const orderId = String(pd.data.order_id), checkout = new URL(String(pd.data.checkout_url));
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(orderId) || checkout.origin !== 'https://famgateway.in') throw Object.assign(new Error('FamGateway returned an invalid order or checkout URL.'), { status:502 });
      const payableAmount = safeMoney(pd.data.payable_amount ?? pd.data.amount ?? q.finalAmount);
      await db.runTransaction(async tx => {
        if (q.code) {
          const cRef=db.collection('coupons').doc(q.code), uRef=db.collection('couponUserUses').doc(`${q.code}__${user.uid}`), [c,u]=await Promise.all([tx.get(cRef),tx.get(uRef)]);
          if (!c.exists || c.data().active !== true) throw new Error('Coupon is no longer active.');
          const cd=c.data(), count=Number(u.exists?u.data().count||0:0), reserved=Number(u.exists?u.data().reservedCount||0:0);
          if (cd.endsAt && cd.endsAt.toMillis()<Date.now()) throw new Error('Coupon has expired.');
          if (count+reserved>=Number(cd.maxUsesPerUser||1) || (Number(cd.maxUses||0)>0 && Number(cd.usedCount||0)+Number(cd.reservedCount||0)>=Number(cd.maxUses))) throw new Error('Coupon usage limit reached.');
          tx.update(cRef,{reservedCount:FieldValue.increment(1),updatedAt:FieldValue.serverTimestamp()}); tx.set(uRef,{reservedCount:FieldValue.increment(1),updatedAt:FieldValue.serverTimestamp()},{merge:true});
        }
        tx.create(db.collection('paymentOrders').doc(orderId),{orderId,uid:user.uid,email:user.email||'',planId:p.id,planName:p.name,durationDays:p.durationDays,amount:q.finalAmount,payableAmount,couponCode:q.code,status:'pending',checkoutUrl:checkout.toString(),createdAt:FieldValue.serverTimestamp()});
      });
      return res.status(200).json({free:false,orderId,planName:p.name,amount:payableAmount,checkoutUrl:checkout.toString()});
    }
    if (action === 'confirmPayment') {
      const orderId=String(body.orderId||'').trim(); if(!orderId || orderId.length>100) throw Object.assign(new Error('Invalid order ID.'),{status:400});
      const snap=await db.collection('paymentOrders').doc(orderId).get(); if(!snap.exists || snap.data().uid!==user.uid) throw Object.assign(new Error('Payment order not found.'),{status:404});
      const order=snap.data(); if(order.status==='paid') return res.status(200).json({paid:true,alreadyPaid:true}); if(order.status!=='pending') return res.status(200).json({paid:false});
      const apiKey=process.env.FAMGATEWAY_API_KEY; if(!apiKey) throw Object.assign(new Error('FAMGATEWAY_API_KEY is not configured.'),{status:503});
      const vr=await fetch(`${VERIFY_ORDER_URL}?order_id=${encodeURIComponent(orderId)}`,{headers:{Accept:'application/json','X-Api-Key':apiKey},signal:AbortSignal.timeout(15000)}); const verification=await vr.json().catch(()=>({}));
      if(!vr.ok) throw Object.assign(new Error('Payment status could not be checked.'),{status:502});
      const d=verification.data||verification, status=String(d.payment_status||d.status||verification.payment_status||verification.status||'').toLowerCase(), amount=Number(d.payable_amount??d.amount??verification.payable_amount??verification.amount);
      if(['expired','cancelled','canceled'].includes(status)){await releaseReservation(db,orderId,order);return res.status(200).json({paid:false,expired:true});}
      const valid=Number.isFinite(amount)&&(Math.round(amount*100)===Math.round(Number(order.payableAmount)*100)||Math.round(amount*100)===Math.round(Number(order.amount)*100));
      if(status!=='success'||!valid) return res.status(200).json({paid:false});
      return res.status(200).json(await completePayment(db,user.uid,orderId,d.utr||d.transaction_id||verification.utr||null));
    }
    if (action === 'getAdminDashboard') { await cleanupOldOrders(db); return res.status(200).json(await dashboard(db,auth)); }
    if (action === 'createCoupon') {
      const code=cleanCode(body.code), type=body.discountType==='fixed'?'fixed':'percent', value=Number(body.discountValue), max=Number(body.maxUses||0), per=Number(body.maxUsesPerUser||1);
      if(!code||!Number.isFinite(value)||value<=0||(type==='percent'&&value>100)||(type==='fixed'&&value>99)||!Number.isInteger(max)||max<0||!Number.isInteger(per)||per<1||per>100) throw Object.assign(new Error('Invalid coupon settings. Fixed discounts cannot exceed ₹99.'),{status:400});
      const starts=dateValue(body.startsAt), ends=dateValue(body.endsAt); if(starts&&ends&&ends.toMillis()<=starts.toMillis()) throw Object.assign(new Error('Expiry must be later than start time.'),{status:400});
      const planId=body.planId==='*'||!body.planId?'*':(planById(body.planId)||{}).id; if(!planId) throw Object.assign(new Error('Select a valid plan.'),{status:400});
      await db.collection('coupons').doc(code).create({code,discountType:type,discountValue:value,maxUses:max,maxUsesPerUser:per,planIds:[planId],startsAt:starts,endsAt:ends,active:true,usedCount:0,reservedCount:0,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});
      await db.collection('adminAudit').add({actor:user.email,action:'coupon_created',target:code,createdAt:FieldValue.serverTimestamp()});
      return res.status(200).json({ok:true});
    }
    if (action === 'setCouponActive') {
      const code=cleanCode(body.code); if(!code) throw Object.assign(new Error('Invalid coupon code.'),{status:400});
      await db.collection('coupons').doc(code).update({active:body.active===true,updatedAt:FieldValue.serverTimestamp()});
      await db.collection('adminAudit').add({actor:user.email,action:body.active===true?'coupon_enabled':'coupon_revoked',target:code,createdAt:FieldValue.serverTimestamp()});
      return res.status(200).json({ok:true});
    }
    if (action === 'setPlanActive') {
      const p=planById(body.planId); if(!p) throw Object.assign(new Error('Invalid fixed plan.'),{status:400});
      await db.collection('planSettings').doc(p.id).set({active:body.active===true,updatedAt:FieldValue.serverTimestamp()},{merge:true});
      await db.collection('adminAudit').add({actor:user.email,action:body.active===true?'plan_enabled':'plan_disabled',target:p.id,createdAt:FieldValue.serverTimestamp()});
      return res.status(200).json({ok:true});
    }
    throw Object.assign(new Error('Unknown billing action.'),{status:400});
  } catch (err) {
    console.error('billing api:', err.message);
    return res.status(err.status || 500).json({error:err.status ? err.message : 'The billing service could not complete this request. Check server configuration and logs.'});
  }
};
