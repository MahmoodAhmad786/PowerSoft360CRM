import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import type { ChatChannel, ChatMessageType } from './src/types/cms.ts';
import type {
  MetaChannelStatusResponse,
  MetaDeliveryError,
  MetaInboundWebhookEvent,
  MetaSendMessageRequest,
  MetaWhatsAppTemplate,
} from './src/types/meta.ts';

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
  authUid?: string;
  authEmail?: string;
}

interface FirebaseConfigFile {
  projectId: string;
}

const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function loadFirebaseProjectId(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as FirebaseConfigFile;
    return String(parsed.projectId || '').trim();
  } catch {
    return '';
  }
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();

function getGraphVersion(): string {
  const raw = String(process.env.META_GRAPH_VERSION || 'v21.0').trim();
  return /^v\d+\.\d+$/.test(raw) ? raw : 'v21.0';
}

function sanitizeGraphSegment(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9_.\-]/g, '');
}

function normalizePhoneForWhatsApp(raw?: string): string {
  if (!raw) return '';
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('03')) {
    digits = `92${digits.slice(1)}`;
  } else if (digits.length === 10 && digits.startsWith('3')) {
    digits = `92${digits}`;
  }
  return digits;
}

function sha256Equal(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// ==========================================
// FIREBASE ID TOKEN VERIFICATION (NO IAM NEEDED)
// ==========================================

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpiresAtMs = 0;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < certsExpiresAtMs && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }

  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new Error('Unable to fetch Firebase verification certificates.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.max(60, parseInt(maxAgeMatch[1], 10)) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAtMs = now + ttlSec * 1000;
  return cachedCerts;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const jsonStr = Buffer.from(padded, 'base64').toString('utf8');
  return JSON.parse(jsonStr) as T;
}

async function verifyFirebaseIdToken(
  token: string
): Promise<{ uid: string; email?: string }> {
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Firebase project configuration is missing on server.');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Bearer token.');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token signing algorithm.');
  }

  const certs = await getGooglePublicCerts();
  let certPem = certs[header.kid];
  if (!certPem) {
    certsExpiresAtMs = 0;
    const refreshed = await getGooglePublicCerts();
    certPem = refreshed[header.kid];
  }
  if (!certPem) {
    throw new Error('Token key identifier is not recognized.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signatureBytes = Buffer.from(
    sigB64.replace(/-/g, '+').replace(/_/g, '/'),
    'base64'
  );
  if (!verifier.verify(certPem, signatureBytes)) {
    throw new Error('Invalid token signature.');
  }

  const payload = decodeBase64UrlJson<{
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
  }>(payloadB64);

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Token issuer mismatch.');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Token subject missing.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Authentication token expired.');
  }
  if (typeof payload.iat === 'number' && payload.iat > nowSec + 300) {
    throw new Error('Token issued-at timestamp is invalid.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
  };
}

async function requireWorkspaceAuth(
  req: RawBodyRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match?.[1]) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const decoded = await verifyFirebaseIdToken(match[1].trim());
    if (decoded.email && decoded.email.toLowerCase().endsWith('@axiomledger.app')) {
      res.status(403).json({
        error: 'Employee self-service accounts cannot access ERP messaging endpoints.',
      });
      return;
    }

    req.authUid = decoded.uid;
    req.authEmail = decoded.email;
    next();
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Unauthorized request.',
    });
  }
}

// ==========================================
// IN-MEMORY META WEBHOOK BUFFER + PROFILE CACHE
// ==========================================

const MAX_PENDING_EVENTS = 500;
const pendingWebhookEvents: MetaInboundWebhookEvent[] = [];
const processedExternalIds = new Set<string>();
let lastWebhookAtIso: string | null = null;
let lastRealWebhookAtIso: string | null = null;
let lastDeliveryError: MetaDeliveryError | null = null;

const profileNameCache = new Map<string, { name: string; handle?: string; expiresAt: number }>();

async function resolveMetaProfile(
  channel: 'facebook' | 'instagram',
  userId: string
): Promise<{ name: string; handle?: string }> {
  const safeId = sanitizeGraphSegment(userId);
  const fallback =
    channel === 'instagram'
      ? { name: `Instagram User ${safeId.slice(-6)}` }
      : { name: `Messenger User ${safeId.slice(-6)}` };

  if (!safeId) return fallback;

  const cached = profileNameCache.get(`${channel}:${safeId}`);
  if (cached && cached.expiresAt > Date.now()) {
    return { name: cached.name, handle: cached.handle };
  }

  const token = (process.env.META_PAGE_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN || '').trim();
  if (!token) return fallback;

  try {
    const fields = channel === 'instagram' ? 'name,username' : 'name,first_name,last_name';
    const url = `https://graph.facebook.com/${getGraphVersion()}/${safeId}?fields=${fields}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return fallback;
    const data = (await resp.json()) as {
      name?: string;
      username?: string;
      first_name?: string;
      last_name?: string;
    };
    const resolvedName =
      (data.name || `${data.first_name || ''} ${data.last_name || ''}`.trim() || data.username || '').trim() ||
      fallback.name;
    const resolvedHandle = data.username ? `@${data.username.replace(/^@/, '')}` : undefined;
    profileNameCache.set(`${channel}:${safeId}`, {
      name: resolvedName,
      handle: resolvedHandle,
      expiresAt: Date.now() + 6 * 60 * 60 * 1000,
    });
    return { name: resolvedName, handle: resolvedHandle };
  } catch {
    return fallback;
  }
}

function enqueueWebhookEvent(event: MetaInboundWebhookEvent): void {
  const dedupeKey = `${event.channel}:${event.externalMessageId}`;
  if (processedExternalIds.has(dedupeKey)) {
    return;
  }
  processedExternalIds.add(dedupeKey);
  if (processedExternalIds.size > 4000) {
    const first = processedExternalIds.values().next().value;
    if (first) processedExternalIds.delete(first);
  }

  pendingWebhookEvents.push(event);
  if (pendingWebhookEvents.length > MAX_PENDING_EVENTS) {
    pendingWebhookEvents.shift();
  }
  lastWebhookAtIso = new Date().toISOString();
}

function extractWhatsAppMessageBody(msg: Record<string, unknown>): {
  body: string;
  messageType: ChatMessageType;
  mediaCaption?: string;
} {
  const type = String(msg.type || 'text').toLowerCase();

  if (type === 'text') {
    const textObj = msg.text as { body?: string } | undefined;
    return {
      body: String(textObj?.body || '').trim() || '(Empty WhatsApp message)',
      messageType: 'text',
    };
  }
  if (type === 'image') {
    const imgObj = msg.image as { caption?: string; id?: string } | undefined;
    const cap = imgObj?.caption?.trim();
    return {
      body: cap ? `[Image] ${cap}` : '[Image attachment received via WhatsApp]',
      messageType: 'image',
      mediaCaption: cap,
    };
  }
  if (type === 'document') {
    const docObj = msg.document as { filename?: string; caption?: string } | undefined;
    const label = docObj?.filename || docObj?.caption || 'Document';
    return {
      body: `[Document: ${label}]`,
      messageType: 'document',
      mediaCaption: docObj?.caption?.trim(),
    };
  }
  if (type === 'audio' || type === 'voice') {
    return {
      body: '[Voice / Audio message received via WhatsApp]',
      messageType: 'audio',
    };
  }
  if (type === 'video') {
    const vidObj = msg.video as { caption?: string } | undefined;
    return {
      body: vidObj?.caption ? `[Video] ${vidObj.caption}` : '[Video received via WhatsApp]',
      messageType: 'image',
      mediaCaption: vidObj?.caption?.trim(),
    };
  }
  if (type === 'button') {
    const btn = msg.button as { text?: string } | undefined;
    return {
      body: btn?.text ? `[Button reply] ${btn.text}` : '[Button reply]',
      messageType: 'text',
    };
  }
  if (type === 'interactive') {
    const inter = msg.interactive as {
      button_reply?: { title?: string };
      list_reply?: { title?: string };
    } | undefined;
    const title = inter?.button_reply?.title || inter?.list_reply?.title || 'Interactive reply';
    return { body: title, messageType: 'text' };
  }
  if (type === 'location') {
    const loc = msg.location as { latitude?: number; longitude?: number; name?: string } | undefined;
    const coords =
      typeof loc?.latitude === 'number' && typeof loc?.longitude === 'number'
        ? `${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}`
        : 'Shared location';
    return {
      body: loc?.name ? `[Location: ${loc.name} (${coords})]` : `[Location: ${coords}]`,
      messageType: 'text',
    };
  }
  if (type === 'reaction') {
    const react = msg.reaction as { emoji?: string } | undefined;
    return {
      body: react?.emoji ? `Reacted with ${react.emoji}` : '[Reaction]',
      messageType: 'text',
    };
  }

  return {
    body: `[WhatsApp ${type} message]`,
    messageType: 'text',
  };
}

function extractSocialMessagingBody(messageObj: Record<string, unknown>): {
  body: string;
  messageType: ChatMessageType;
} {
  const text = typeof messageObj.text === 'string' ? messageObj.text.trim() : '';
  if (text) {
    return { body: text, messageType: 'text' };
  }
  const attachments = Array.isArray(messageObj.attachments)
    ? (messageObj.attachments as Array<{ type?: string }>)
    : [];
  if (attachments.length > 0) {
    const firstType = String(attachments[0]?.type || 'file').toLowerCase();
    if (firstType === 'image') return { body: '[Image attachment]', messageType: 'image' };
    if (firstType === 'audio') return { body: '[Audio message]', messageType: 'audio' };
    return { body: `[${firstType} attachment]`, messageType: 'document' };
  }
  return { body: '[Message received]', messageType: 'text' };
}

async function processMetaWebhookPayload(payload: Record<string, unknown>): Promise<number> {
  const objectType = String(payload.object || '').toLowerCase();
  const entries = Array.isArray(payload.entry)
    ? (payload.entry as Array<Record<string, unknown>>)
    : [];
  let added = 0;

  if (objectType === 'whatsapp_business_account') {
    for (const entry of entries) {
      const changes = Array.isArray(entry.changes)
        ? (entry.changes as Array<Record<string, unknown>>)
        : [];
      for (const change of changes) {
        const value = (change.value || {}) as Record<string, unknown>;
        const contacts = Array.isArray(value.contacts)
          ? (value.contacts as Array<{ wa_id?: string; profile?: { name?: string } }>)
          : [];
        const contactLookup = new Map<string, string>();
        for (const c of contacts) {
          if (c.wa_id && c.profile?.name) {
            contactLookup.set(String(c.wa_id), String(c.profile.name));
          }
        }

        const msgs = Array.isArray(value.messages)
          ? (value.messages as Array<Record<string, unknown>>)
          : [];
        for (const msg of msgs) {
          const from = String(msg.from || '').trim();
          const msgId = String(msg.id || '').trim() || `wa_${crypto.randomUUID()}`;
          if (!from) continue;

          const contactName = (contactLookup.get(from) || `+${from}`).slice(0, 140);
          const phoneDisplay = from.startsWith('+') ? from : `+${from}`;
          const tsNum = Number(msg.timestamp);
          const sentAtIso =
            !Number.isNaN(tsNum) && tsNum > 0
              ? new Date(tsNum * 1000).toISOString()
              : new Date().toISOString();

          const extracted = extractWhatsAppMessageBody(msg);
          enqueueWebhookEvent({
            eventId: `ev_${crypto.randomUUID()}`,
            channel: 'whatsapp',
            externalThreadId: `whatsapp_${normalizePhoneForWhatsApp(from) || from}`.slice(0, 160),
            externalMessageId: msgId.slice(0, 160),
            direction: 'inbound',
            contactName,
            contactPhone: phoneDisplay.slice(0, 40),
            senderName: contactName,
            body: extracted.body.slice(0, 4000),
            messageType: extracted.messageType,
            mediaCaption: extracted.mediaCaption?.slice(0, 400),
            sentAtIso: sentAtIso.slice(0, 40),
          });
          added++;
        }

        const statuses = Array.isArray(value.statuses)
          ? (value.statuses as Array<Record<string, unknown>>)
          : [];
        for (const st of statuses) {
          const statusVal = String(st.status || '').toLowerCase();
          if (statusVal !== 'failed') continue;
          const recipient = String(st.recipient_id || '').trim();
          const stId = String(st.id || '').trim() || crypto.randomUUID();
          const errs = Array.isArray(st.errors)
            ? (st.errors as Array<{ code?: number; title?: string; message?: string; error_data?: { details?: string } }>)
            : [];
          const firstErr = errs[0];
          const errCode = typeof firstErr?.code === 'number' ? firstErr.code : undefined;
          const errMsg =
            firstErr?.error_data?.details ||
            firstErr?.message ||
            firstErr?.title ||
            'Meta could not deliver this WhatsApp message.';
          const nowIso = new Date().toISOString();

          lastDeliveryError = {
            atIso: nowIso,
            recipient: recipient ? (recipient.startsWith('+') ? recipient : `+${recipient}`) : 'Unknown recipient',
            code: errCode,
            message: errMsg.slice(0, 300),
          };

          if (recipient) {
            const phoneDisplay = recipient.startsWith('+') ? recipient : `+${recipient}`;
            const codeTag = errCode ? ` #${errCode}` : '';
            enqueueWebhookEvent({
              eventId: `ev_${crypto.randomUUID()}`,
              channel: 'whatsapp',
              externalThreadId: `whatsapp_${normalizePhoneForWhatsApp(recipient) || recipient}`.slice(0, 160),
              externalMessageId: `wa_status_fail_${stId}`.slice(0, 160),
              direction: 'outbound',
              contactName: phoneDisplay.slice(0, 140),
              contactPhone: phoneDisplay.slice(0, 40),
              senderName: 'Meta Delivery Status',
              body: `[Meta Delivery Failed${codeTag}] ${errMsg}`.slice(0, 4000),
              messageType: 'system',
              sentAtIso: nowIso.slice(0, 40),
            });
            added++;
          }
        }
      }
    }
    return added;
  }

  if (objectType === 'page' || objectType === 'instagram') {
    const channel: ChatChannel = objectType === 'instagram' ? 'instagram' : 'facebook';
    const ownAccountId =
      channel === 'instagram'
        ? (process.env.META_IG_ACCOUNT_ID || '').trim()
        : (process.env.META_PAGE_ID || '').trim();

    for (const entry of entries) {
      const messaging = Array.isArray(entry.messaging)
        ? (entry.messaging as Array<Record<string, unknown>>)
        : [];
      for (const item of messaging) {
        const messageObj = item.message as Record<string, unknown> | undefined;
        if (!messageObj) continue;

        const sender = item.sender as { id?: string } | undefined;
        const recipient = item.recipient as { id?: string } | undefined;
        const senderId = String(sender?.id || '').trim();
        const recipientId = String(recipient?.id || '').trim();
        const isEcho = Boolean(messageObj.is_echo) || (ownAccountId && senderId === ownAccountId);
        const peerId = isEcho ? recipientId : senderId;
        if (!peerId) continue;

        const mid = String(messageObj.mid || '').trim() || `${channel}_${crypto.randomUUID()}`;
        const tsNum = Number(item.timestamp);
        const sentAtIso =
          !Number.isNaN(tsNum) && tsNum > 0
            ? new Date(tsNum).toISOString()
            : new Date().toISOString();

        const profile = await resolveMetaProfile(channel, peerId);
        const extracted = extractSocialMessagingBody(messageObj);

        enqueueWebhookEvent({
          eventId: `ev_${crypto.randomUUID()}`,
          channel,
          externalThreadId: `${channel}_${sanitizeGraphSegment(peerId)}`.slice(0, 160),
          externalMessageId: mid.slice(0, 160),
          direction: isEcho ? 'outbound' : 'inbound',
          contactName: profile.name.slice(0, 140),
          contactHandle: (profile.handle || peerId).slice(0, 120),
          senderName: (isEcho ? 'PowerSoft360' : profile.name).slice(0, 140),
          body: extracted.body.slice(0, 4000),
          messageType: extracted.messageType,
          sentAtIso: sentAtIso.slice(0, 40),
        });
        added++;
      }
    }
    return added;
  }

  return 0;
}

function buildWebhookPublicUrl(req: Request): string {
  const configuredAppUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configuredAppUrl && configuredAppUrl !== 'MY_APP_URL') {
    return `${configuredAppUrl}/api/meta/webhook`;
  }
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
  return `${proto}://${host}/api/meta/webhook`;
}

// ==========================================
// EXPRESS SERVER SETUP
// ==========================================

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = buf;
      },
    })
  );

  // 1. Meta Webhook Verification Handshake (Public endpoint verified via META_WEBHOOK_VERIFY_TOKEN)
  app.get('/api/meta/webhook', (req: Request, res: Response) => {
    const mode = String(req.query['hub.mode'] || '');
    const token = String(req.query['hub.verify_token'] || '');
    const challenge = String(req.query['hub.challenge'] || '');
    const expectedToken = String(process.env.META_WEBHOOK_VERIFY_TOKEN || '').trim();

    if (!expectedToken) {
      res.status(503).send('META_WEBHOOK_VERIFY_TOKEN is not configured on the server.');
      return;
    }

    if (mode === 'subscribe' && token && sha256Equal(token, expectedToken)) {
      res.status(200).type('text/plain').send(challenge);
      return;
    }

    res.status(403).send('Forbidden: invalid webhook verify token.');
  });

  // 2. Meta Webhook Event Receiver (Verified via X-Hub-Signature-256 + META_APP_SECRET)
  app.post('/api/meta/webhook', async (req: RawBodyRequest, res: Response) => {
    const appSecret = String(process.env.META_APP_SECRET || '').trim();
    if (!appSecret) {
      res.status(503).json({
        error: 'META_APP_SECRET is not configured on the server.',
      });
      return;
    }

    const sigHeader = String(req.headers['x-hub-signature-256'] || '');
    const rawBody = req.rawBody;
    if (!sigHeader.startsWith('sha256=') || !rawBody) {
      res.status(403).json({ error: 'Missing X-Hub-Signature-256 header.' });
      return;
    }

    const expectedSig = `sha256=${crypto
      .createHmac('sha256', appSecret)
      .update(rawBody)
      .digest('hex')}`;

    if (!sha256Equal(sigHeader, expectedSig)) {
      res.status(403).json({ error: 'Invalid webhook signature.' });
      return;
    }

    try {
      lastRealWebhookAtIso = new Date().toISOString();
      const payload = (req.body || {}) as Record<string, unknown>;
      await processMetaWebhookPayload(payload);
      res.status(200).type('text/plain').send('EVENT_RECEIVED');
    } catch {
      // Return 200 to prevent Meta infinite retry storms on malformed optional payloads
      res.status(200).type('text/plain').send('EVENT_RECEIVED');
    }
  });

  // 3. Authenticated ERP Status Endpoint (Returns readiness flags only — NEVER secrets)
  app.get('/api/meta/status', requireWorkspaceAuth, (req: Request, res: Response) => {
    const accessToken = String(process.env.META_ACCESS_TOKEN || '').trim();
    const pageAccessToken = String(process.env.META_PAGE_ACCESS_TOKEN || accessToken).trim();
    const waPhoneId = String(process.env.META_WA_PHONE_NUMBER_ID || '').trim();
    const wabaId = String(process.env.META_WABA_ID || '').trim();
    const pageId = String(process.env.META_PAGE_ID || '').trim();
    const igAccountId = String(process.env.META_IG_ACCOUNT_ID || '').trim();

    const status: MetaChannelStatusResponse = {
      webhookUrl: buildWebhookPublicUrl(req),
      graphVersion: getGraphVersion(),
      webhookVerifyTokenSet: Boolean(String(process.env.META_WEBHOOK_VERIFY_TOKEN || '').trim()),
      appSecretSet: Boolean(String(process.env.META_APP_SECRET || '').trim()),
      whatsappReady: Boolean(accessToken && waPhoneId),
      wabaTemplatesReady: Boolean(accessToken && wabaId),
      messengerReady: Boolean(pageAccessToken && pageId),
      instagramReady: Boolean(pageAccessToken && igAccountId),
      pendingQueueCount: pendingWebhookEvents.length,
      lastWebhookAtIso,
      lastRealWebhookAtIso,
      lastDeliveryError,
    };

    res.json(status);
  });

  // 4. Authenticated Pending Webhook Queue Poll + Ack
  app.get('/api/meta/pending', requireWorkspaceAuth, (_req: Request, res: Response) => {
    res.json({ events: pendingWebhookEvents });
  });

  app.post('/api/meta/ack', requireWorkspaceAuth, (req: Request, res: Response) => {
    const ids = Array.isArray(req.body?.eventIds)
      ? (req.body.eventIds as unknown[]).map((v) => String(v))
      : [];
    if (ids.length === 0) {
      res.json({ acknowledged: 0 });
      return;
    }
    const idSet = new Set(ids);
    let removed = 0;
    for (let i = pendingWebhookEvents.length - 1; i >= 0; i--) {
      if (idSet.has(pendingWebhookEvents[i].eventId)) {
        pendingWebhookEvents.splice(i, 1);
        removed++;
      }
    }
    res.json({ acknowledged: removed });
  });

  // 5. Authenticated Live Webhook Pipeline Test (Admins/Staff only)
  app.post('/api/meta/simulate-inbound', requireWorkspaceAuth, (req: Request, res: Response) => {
    const rawChannel = String(req.body?.channel || 'whatsapp').toLowerCase();
    const channel: ChatChannel =
      rawChannel === 'facebook' || rawChannel === 'instagram' ? rawChannel : 'whatsapp';
    const contactName = String(req.body?.contactName || 'Test Customer').trim().slice(0, 140);
    const contactPhone = String(req.body?.contactPhone || '').trim().slice(0, 40);
    const contactHandle = String(req.body?.contactHandle || '').trim().slice(0, 120);
    const body = String(req.body?.body || '').trim().slice(0, 4000);

    if (!body) {
      res.status(400).json({ error: 'Message text is required for webhook test.' });
      return;
    }

    const normPhone = normalizePhoneForWhatsApp(contactPhone);
    const threadSeed =
      channel === 'whatsapp'
        ? normPhone || contactName.toLowerCase().replace(/[^a-z0-9]+/g, '_')
        : (contactHandle || contactName).toLowerCase().replace(/[^a-z0-9]+/g, '_');

    const event: MetaInboundWebhookEvent = {
      eventId: `ev_${crypto.randomUUID()}`,
      channel,
      externalThreadId: `${channel}_${threadSeed}`.slice(0, 160),
      externalMessageId: `sim_${crypto.randomUUID()}`,
      direction: 'inbound',
      contactName,
      ...(contactPhone ? { contactPhone } : {}),
      ...(contactHandle ? { contactHandle } : {}),
      senderName: contactName,
      body,
      messageType: 'text',
      sentAtIso: new Date().toISOString(),
      isSimulated: true,
    };

    enqueueWebhookEvent(event);
    res.json({ ok: true, event });
  });

  // 6. Authenticated Approved WhatsApp Templates Fetch
  app.get('/api/meta/templates', requireWorkspaceAuth, async (_req: Request, res: Response) => {
    const accessToken = String(process.env.META_ACCESS_TOKEN || '').trim();
    const wabaId = sanitizeGraphSegment(String(process.env.META_WABA_ID || ''));
    if (!accessToken || !wabaId) {
      res.json({ templates: [], configured: false });
      return;
    }

    try {
      const url = `https://graph.facebook.com/${getGraphVersion()}/${wabaId}/message_templates?status=APPROVED&limit=50`;
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const json = (await resp.json()) as {
        data?: Array<{
          id?: string;
          name?: string;
          language?: string;
          category?: string;
          status?: string;
          components?: Array<{ type?: string; text?: string }>;
        }>;
        error?: { message?: string };
      };

      if (!resp.ok) {
        res.status(resp.status).json({
          error: json.error?.message || 'Meta Graph API rejected template lookup.',
        });
        return;
      }

      const templates: MetaWhatsAppTemplate[] = (json.data || []).map((t) => {
        const bodyComp = (t.components || []).find((c) => c.type === 'BODY');
        const bodyText = bodyComp?.text || '';
        const matches = bodyText.match(/\{\{\d+\}\}/g) || [];
        const uniqueNums = new Set(matches);
        return {
          id: String(t.id || t.name || crypto.randomUUID()),
          name: String(t.name || ''),
          language: String(t.language || 'en_US'),
          category: String(t.category || 'UTILITY'),
          status: String(t.status || 'APPROVED'),
          bodyText,
          parameterCount: uniqueNums.size,
        };
      });

      res.json({ templates, configured: true });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach Meta Graph API.',
      });
    }
  });

  // 7. Authenticated Outbound Message Sender (WhatsApp Cloud API / Messenger / Instagram DM)
  app.post('/api/meta/send', requireWorkspaceAuth, async (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<MetaSendMessageRequest>;
    const channel = body.channel;
    if (channel !== 'whatsapp' && channel !== 'facebook' && channel !== 'instagram') {
      res.status(400).json({ error: 'Invalid channel specified.' });
      return;
    }

    const mode = body.mode === 'template' ? 'template' : 'text';
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 4000) : '';
    const graphVersion = getGraphVersion();

    try {
      if (channel === 'whatsapp') {
        const accessToken = String(process.env.META_ACCESS_TOKEN || '').trim();
        const waPhoneNumberId = sanitizeGraphSegment(String(process.env.META_WA_PHONE_NUMBER_ID || ''));
        if (!accessToken || !waPhoneNumberId) {
          res.status(503).json({
            error:
              'WhatsApp Cloud API credentials (META_ACCESS_TOKEN, META_WA_PHONE_NUMBER_ID) are not configured on the server.',
          });
          return;
        }

        const toDigits = normalizePhoneForWhatsApp(
          body.recipientPhone || body.recipientThreadId?.replace(/^whatsapp_/, '')
        );
        if (!toDigits || toDigits.length < 7) {
          res.status(400).json({ error: 'Valid recipient WhatsApp phone number is required.' });
          return;
        }

        let waPayload: Record<string, unknown>;
        if (mode === 'template') {
          const tplName = String(body.templateName || '').trim();
          const tplLang = String(body.templateLanguage || 'en_US').trim();
          if (!tplName) {
            res.status(400).json({ error: 'WhatsApp template name is required.' });
            return;
          }
          const params = Array.isArray(body.templateParams)
            ? body.templateParams.map((p) => String(p).trim()).filter(Boolean)
            : [];

          waPayload = {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: toDigits,
            type: 'template',
            template: {
              name: tplName,
              language: { code: tplLang },
              ...(params.length > 0
                ? {
                    components: [
                      {
                        type: 'body',
                        parameters: params.map((p) => ({ type: 'text', text: p })),
                      },
                    ],
                  }
                : {}),
            },
          };
        } else {
          if (!text) {
            res.status(400).json({ error: 'Message text cannot be empty.' });
            return;
          }
          waPayload = {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: toDigits,
            type: 'text',
            text: {
              preview_url: false,
              body: text,
            },
          };
        }

        const graphResp = await fetch(
          `https://graph.facebook.com/${graphVersion}/${waPhoneNumberId}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(waPayload),
          }
        );

        const graphData = (await graphResp.json()) as {
          messages?: Array<{ id?: string }>;
          error?: { message?: string; code?: number };
        };

        if (!graphResp.ok) {
          res.status(graphResp.status >= 400 && graphResp.status < 600 ? graphResp.status : 502).json({
            error: graphData.error?.message || 'WhatsApp Cloud API delivery failed.',
          });
          return;
        }

        const externalMessageId = String(graphData.messages?.[0]?.id || `wamid_${crypto.randomUUID()}`);
        res.json({
          ok: true,
          externalMessageId,
          sentAtIso: new Date().toISOString(),
          channel,
        });
        return;
      }

      // Facebook Messenger or Instagram DM
      if (!text) {
        res.status(400).json({ error: 'Message text cannot be empty.' });
        return;
      }

      const pageToken = String(
        process.env.META_PAGE_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN || ''
      ).trim();
      const senderAssetId =
        channel === 'instagram'
          ? sanitizeGraphSegment(String(process.env.META_IG_ACCOUNT_ID || process.env.META_PAGE_ID || 'me'))
          : sanitizeGraphSegment(String(process.env.META_PAGE_ID || 'me'));

      if (!pageToken || !senderAssetId || senderAssetId === 'me') {
        res.status(503).json({
          error:
            channel === 'instagram'
              ? 'Instagram DM credentials (META_PAGE_ACCESS_TOKEN / META_ACCESS_TOKEN, META_IG_ACCOUNT_ID) are not configured on the server.'
              : 'Messenger credentials (META_PAGE_ACCESS_TOKEN / META_ACCESS_TOKEN, META_PAGE_ID) are not configured on the server.',
        });
        return;
      }

      const rawThread = String(body.recipientThreadId || '').trim();
      const recipientId = sanitizeGraphSegment(
        rawThread.replace(/^(facebook|instagram)_/, '')
      );
      if (!recipientId) {
        res.status(400).json({ error: 'Recipient Messenger/Instagram ID is required.' });
        return;
      }

      const graphResp = await fetch(
        `https://graph.facebook.com/${graphVersion}/${senderAssetId}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${pageToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            recipient: { id: recipientId },
            messaging_type: 'RESPONSE',
            message: { text },
          }),
        }
      );

      const graphData = (await graphResp.json()) as {
        message_id?: string;
        error?: { message?: string };
      };

      if (!graphResp.ok) {
        res.status(graphResp.status >= 400 && graphResp.status < 600 ? graphResp.status : 502).json({
          error: graphData.error?.message || `Meta ${channel} API delivery failed.`,
        });
        return;
      }

      res.json({
        ok: true,
        externalMessageId: String(graphData.message_id || `mid_${crypto.randomUUID()}`),
        sentAtIso: new Date().toISOString(),
        channel,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Meta Graph API request failed.',
      });
    }
  });

  const httpServer = http.createServer(app);

  // Frontend Vite Dev Middleware vs Production Static Assets
  if (!IS_PRODUCTION) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      // Prevent @vite/client from opening a failing WebSocket to port 24678 when HMR is disabled
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    accept() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
    data: {},
  };
}
export function injectQuery(url) { return url; }
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`PowerSoft360-CRM server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
