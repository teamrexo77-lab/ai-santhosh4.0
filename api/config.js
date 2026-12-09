'use strict';

module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }); }
  const firebase = {
    apiKey: process.env.FIREBASE_API_KEY || '',
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || '',
    projectId: process.env.FIREBASE_PROJECT_ID || '',
    appId: process.env.FIREBASE_APP_ID || ''
  };
  if (!firebase.apiKey || !firebase.authDomain || !firebase.projectId || !firebase.appId) return res.status(503).json({ error: 'Firebase public configuration is incomplete. Check Vercel Environment Variables.' });
  return res.status(200).json({ firebase });
};
