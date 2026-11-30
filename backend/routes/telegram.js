// backend/routes/telegram.js
// Server-side Telegram Broadcast Proxy for SSG Announcements
// Keeps TELEGRAM_BOT_TOKEN and channel IDs strictly on the server (AGENTS.md compliant).

const express = require('express');
const axios = require('axios');
const https = require('https');
const crypto = require('crypto');
const router = express.Router();
const {
  authenticate,
  requireAccess,
  ANNOUNCEMENT_ROLES,
  ANNOUNCEMENT_OVERRIDES,
} = require('../middleware/auth');

const TELEGRAM_API = 'https://api.telegram.org';

// Force IPv4 on cloud hosts (e.g. Render) that lack outbound IPv6 routing,
// preventing Undici/Happy-Eyeballs `ETIMEDOUT` + `ENETUNREACH 2001:67c:...` on sendPhoto.
const ipv4HttpsAgent = new https.Agent({
  family: 4,
  keepAlive: true,
  timeout: 30000,
});

const TRANSIENT_NET_CODES = new Set([
  'ETIMEDOUT',
  'ENETUNREACH',
  'ECONNRESET',
  'EAI_AGAIN',
  'ECONNABORTED',
  'UND_ERR_CONNECT_TIMEOUT',
]);

const CHANNEL_LABELS = {
  faculty: 'Faculty',
  all_mayors: 'All Mayors',
};

function readEnvFirst(names) {
  for (const name of names) {
    const direct = process.env[name];
    if (typeof direct === 'string' && direct.trim()) {
      return direct.trim().replace(/^['"]+|['"]+$/g, '').trim();
    }
  }
  // Handle accidental whitespace around env key names in cloud dashboards
  const wanted = new Set(names);
  for (const [k, v] of Object.entries(process.env)) {
    if (wanted.has(k.trim()) && typeof v === 'string' && v.trim()) {
      return v.trim().replace(/^['"]+|['"]+$/g, '').trim();
    }
  }
  return '';
}

function getBotToken() {
  return readEnvFirst([
    'TELEGRAM_BOT_TOKEN',
    'TELEGRAM_BOT_API',
    'VITE_TELEGRAM_BOT_TOKEN',
    'VITE_TELEGRAM_BOT_API',
  ]);
}

function getChatId(channel) {
  if (channel === 'faculty') {
    return readEnvFirst([
      'TELEGRAM_FACULTY_CHAT_ID',
      'TELEGRAM_CTUDBFACULTIES_CHANNELID',
      'VITE_TELEGRAM_FACULTY_CHAT_ID',
      'VITE_TELEGRAM_CTUDBFACULTIES_CHANNELID',
    ]);
  }
  if (channel === 'all_mayors') {
    return readEnvFirst([
      'TELEGRAM_MAYORS_CHAT_ID',
      'TELEGRAM_CTUDBALLMAYORS_CHANNELID',
      'VITE_TELEGRAM_MAYORS_CHAT_ID',
      'VITE_TELEGRAM_CTUDBALLMAYORS_CHANNELID',
    ]);
  }
  return '';
}

function redactToken(text, token) {
  let safe = String(text || '');
  if (token) safe = safe.split(token).join('[redacted]');
  return safe.replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, '[redacted]');
}

let customTransport = null;
function setTransportForTest(fn) {
  customTransport = fn;
}

function isTransientNetworkError(err) {
  const code = err?.code || err?.cause?.code || '';
  if (TRANSIENT_NET_CODES.has(code)) return true;
  const msg = String(err?.message || '');
  return /ETIMEDOUT|ENETUNREACH|ECONNRESET|EAI_AGAIN|socket hang up/i.test(msg);
}

async function callTelegramApi(token, method, payload, isMultipart = false) {
  const url = `${TELEGRAM_API}/bot${token}/${method}`;
  const attempt = async () => {
    if (customTransport) {
      return customTransport({ method: 'POST', url, data: payload, isMultipart });
    }
    if (isMultipart) {
      const body = payload?.body;
      const contentType = payload?.contentType || 'multipart/form-data';
      const res = await axios.post(url, body, {
        headers: {
          'Content-Type': contentType,
          ...(Buffer.isBuffer(body) ? { 'Content-Length': body.length } : {}),
        },
        httpsAgent: ipv4HttpsAgent,
        timeout: 30000,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        validateStatus: () => true,
      });
      const json = res?.data;
      if (res.status < 200 || res.status >= 300 || !json?.ok) {
        const err = new Error(json?.description || `Upload failed (${res.status}).`);
        err.response = { status: res.status, data: json };
        throw err;
      }
      return { data: json };
    }
    return axios.post(url, payload, {
      headers: { 'Content-Type': 'application/json' },
      httpsAgent: ipv4HttpsAgent,
      timeout: 20000,
    });
  };

  try {
    return await attempt();
  } catch (err) {
    if (isTransientNetworkError(err)) {
      console.warn(`[Telegram] Transient network error on ${method} (${err.code || err.message}); retrying once via IPv4…`);
      return attempt();
    }
    throw err;
  }
}

function buildPhotoMultipartPayload(chatId, imageBase64) {
  const [header, base64] = String(imageBase64 || '').split(',');
  if (!base64) {
    throw new Error('The attached image could not be read.');
  }
  const mime = header.match(/data:(.*?);/)?.[1] || 'image/jpeg';
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const buffer = Buffer.from(base64, 'base64');
  const boundary = `----ShirioTelegramBoundary${crypto.randomBytes(12).toString('hex')}`;

  const parts = [
    Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="chat_id"\r\n\r\n` +
        `${String(chatId)}\r\n` +
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="photo"; filename="announcement.${ext}"\r\n` +
        `Content-Type: ${mime}\r\n\r\n`,
      'utf8'
    ),
    buffer,
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  ];

  return {
    body: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

/**
 * GET /api/telegram/status
 * Reports boolean readiness per channel without revealing tokens or chat IDs.
 */
router.get('/status', (req, res) => {
  const hasToken = Boolean(getBotToken());
  const facultyReady = hasToken && Boolean(getChatId('faculty'));
  const mayorsReady = hasToken && Boolean(getChatId('all_mayors'));
  res.status(200).json({
    success: true,
    ok: true,
    configured: facultyReady || mayorsReady,
    channels: {
      faculty: facultyReady,
      all_mayors: mayorsReady,
    },
  });
});

/**
 * POST /api/telegram/send
 * Dispatches an announcement (HTML text + optional photo) to a configured Telegram channel.
 */
  router.post('/send', authenticate, requireAccess(ANNOUNCEMENT_ROLES, ANNOUNCEMENT_OVERRIDES), async (req, res) => {
    const { channel, message, imageBase64 } = req.body || {};

    if (!channel || !CHANNEL_LABELS[channel]) {
      return res.status(400).json({
        success: false,
        ok: false,
        error: `"${channel || ''}" is not a known Telegram channel.`,
      });
    }

    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({
        success: false,
        ok: false,
        error: 'Announcement message text is required.',
      });
    }

    const token = getBotToken();
    if (!token) {
      return res.status(503).json({
        success: false,
        ok: false,
        error: 'Telegram is not configured on the server (TELEGRAM_BOT_TOKEN).',
      });
    }

    const chatId = getChatId(channel);
    if (!chatId) {
      return res.status(503).json({
        success: false,
        ok: false,
        error: `No channel ID configured on the server for ${CHANNEL_LABELS[channel]}.`,
      });
    }

    let messageId = null;
    try {
      const response = await callTelegramApi(token, 'sendMessage', {
        chat_id: chatId,
        text: message,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: '❤️ Seen',
                callback_data: 'reaction_heart',
              },
            ],
          ],
        },
      });
      const payload = response?.data;
      if (!payload?.ok) {
        const desc = redactToken(payload?.description || 'Telegram sendMessage failed.', token);
        return res.status(502).json({ success: false, ok: false, error: desc });
      }
      messageId = payload.result?.message_id ?? null;
    } catch (err) {
      const rawDesc = err?.response?.data?.description || err.message || 'Could not reach Telegram.';
      const safeDesc = redactToken(rawDesc, token);
      return res.status(502).json({ success: false, ok: false, error: safeDesc });
    }

    if (!imageBase64) {
      return res.status(200).json({
        success: true,
        ok: true,
        messageId,
        photo: { status: 'skipped' },
      });
    }

    try {
      const multipart = buildPhotoMultipartPayload(chatId, imageBase64);
      await callTelegramApi(token, 'sendPhoto', multipart, true);
      return res.status(200).json({
        success: true,
        ok: true,
        messageId,
        photo: { status: 'sent' },
      });
    } catch (photoErr) {
      const rawDesc =
        photoErr?.response?.data?.description ||
        photoErr.message ||
        'The photo could not be sent.';
      return res.status(200).json({
        success: true,
        ok: true,
        messageId,
        photo: {
          status: 'failed',
          error: redactToken(rawDesc, token),
        },
      });
    }
  });

  /**
   * POST /api/telegram/delete
   * Removes a previously sent Telegram message from the target channel.
   */
    router.post('/delete', authenticate, requireAccess(ANNOUNCEMENT_ROLES, ANNOUNCEMENT_OVERRIDES), async (req, res) => {
      const { channel, messageId } = req.body || {};

      if (!channel || !CHANNEL_LABELS[channel]) {
        return res.status(400).json({
          success: false,
          ok: false,
          deleted: false,
          error: `"${channel || ''}" is not a known Telegram channel.`,
        });
      }
      if (!messageId) {
        return res.status(200).json({
          success: false,
          ok: false,
          deleted: false,
          error: 'No Telegram message was recorded for this channel.',
        });
      }

      const token = getBotToken();
      const chatId = getChatId(channel);
      if (!token || !chatId) {
        return res.status(200).json({
          success: false,
          ok: false,
          deleted: false,
          error: 'Telegram is not configured on the server.',
        });
      }

      try {
        await callTelegramApi(token, 'deleteMessage', {
          chat_id: chatId,
          message_id: messageId,
        });
        return res.status(200).json({ success: true, ok: true, deleted: true });
      } catch (err) {
        const rawDesc =
          err?.response?.data?.description ||
          err.message ||
          'The message could not be deleted.';
        return res.status(200).json({
          success: false,
          ok: false,
          deleted: false,
          error: redactToken(rawDesc, token),
        });
      }
    });

    router.__setTransportForTest = setTransportForTest;
    router.buildPhotoMultipartPayload = buildPhotoMultipartPayload;

    module.exports = router;

