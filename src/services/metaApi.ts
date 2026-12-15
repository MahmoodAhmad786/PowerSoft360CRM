import { auth } from '../firebase';
import type { ChatChannel } from '../types/cms';
import type {
  MetaChannelStatusResponse,
  MetaInboundWebhookEvent,
  MetaSendMessageRequest,
  MetaSendMessageResponse,
  MetaWhatsAppTemplate,
} from '../types/meta';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Firebase session required for Meta API access.');
  }
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function parseJsonResponse<T>(resp: Response): Promise<T> {
  const text = await resp.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // Non-JSON response
    }
  }
  if (!resp.ok) {
    const errMsg =
      (typeof parsed.error === 'string' && parsed.error) ||
      text ||
      `Request failed with HTTP ${resp.status}`;
    throw new Error(errMsg);
  }
  return parsed as T;
}

export async function fetchMetaChannelStatus(): Promise<MetaChannelStatusResponse> {
  const headers = await getAuthHeaders();
  const resp = await fetch('/api/meta/status', { headers });
  return parseJsonResponse<MetaChannelStatusResponse>(resp);
}

export async function fetchPendingMetaWebhookEvents(): Promise<MetaInboundWebhookEvent[]> {
  const headers = await getAuthHeaders();
  const resp = await fetch('/api/meta/pending', { headers });
  const data = await parseJsonResponse<{ events?: MetaInboundWebhookEvent[] }>(resp);
  return Array.isArray(data.events) ? data.events : [];
}

export async function acknowledgeMetaWebhookEvents(eventIds: string[]): Promise<void> {
  if (eventIds.length === 0) return;
  const headers = await getAuthHeaders();
  const resp = await fetch('/api/meta/ack', {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventIds }),
  });
  await parseJsonResponse<{ acknowledged: number }>(resp);
}

export async function sendMetaLiveMessage(
  payload: MetaSendMessageRequest
): Promise<MetaSendMessageResponse> {
  const headers = await getAuthHeaders();
  const resp = await fetch('/api/meta/send', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<MetaSendMessageResponse>(resp);
}

export async function fetchMetaWhatsAppTemplates(): Promise<{
  templates: MetaWhatsAppTemplate[];
  configured: boolean;
}> {
  const headers = await getAuthHeaders();
  const resp = await fetch('/api/meta/templates', { headers });
  return parseJsonResponse<{ templates: MetaWhatsAppTemplate[]; configured: boolean }>(resp);
}

export async function simulateInboundMetaWebhook(payload: {
  channel: ChatChannel;
  contactName: string;
  contactPhone?: string;
  contactHandle?: string;
  body: string;
}): Promise<MetaInboundWebhookEvent> {
  const headers = await getAuthHeaders();
  const resp = await fetch('/api/meta/simulate-inbound', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse<{ ok: boolean; event: MetaInboundWebhookEvent }>(resp);
  return data.event;
}
