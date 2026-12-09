const ALLOWED_MODELS = new Set([
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b'
]);

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'GROQ_API_KEY is not configured in Vercel.' });

  const body = req.body || {};
  const model = typeof body.model === 'string' && ALLOWED_MODELS.has(body.model)
    ? body.model : 'openai/gpt-oss-120b';
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 100) {
    return res.status(400).json({ error: 'A valid messages array is required.' });
  }

  const messages = body.messages.map(m => {
    if (!m || !['system', 'user', 'assistant'].includes(m.role)) throw new Error('Invalid message role');
    if (typeof m.content === 'string') return { role: m.role, content: m.content.slice(0, 100000) };
    if (Array.isArray(m.content)) {
      const content = m.content.filter(p => p && (p.type === 'text' || p.type === 'image_url'));
      return { role: m.role, content };
    }
    throw new Error('Invalid message content');
  });

  const temperature = Number.isFinite(Number(body.temperature)) ? Math.min(2, Math.max(0, Number(body.temperature))) : 0.7;
  const max_tokens = Number.isFinite(Number(body.max_tokens)) ? Math.min(8192, Math.max(64, Math.floor(Number(body.max_tokens)))) : 2048;

  let upstream;
  try {
    upstream = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, temperature, max_tokens, stream: true })
    });
  } catch (err) {
    return res.status(502).json({ error: 'Could not connect to the AI service.' });
  }

  if (!upstream.ok) {
    const detail = await upstream.text();
    let message = 'Groq request failed.';
    try { message = JSON.parse(detail).error?.message || message; } catch (_) {}
    return res.status(upstream.status).json({ error: message });
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  try {
    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch (err) {
    if (!res.headersSent) return res.status(502).json({ error: 'AI stream interrupted.' });
    res.end();
  }
};
