import type { ChatChannel, ChatMessageDirection, ChatMessageType } from './cms.ts';

export interface MetaDeliveryError {
  atIso: string;
  recipient: string;
  code?: number;
  message: string;
}

export interface MetaChannelStatusResponse {
  webhookUrl: string;
  graphVersion: string;
  webhookVerifyTokenSet: boolean;
  appSecretSet: boolean;
  whatsappReady: boolean;
  wabaTemplatesReady: boolean;
  messengerReady: boolean;
  instagramReady: boolean;
  pendingQueueCount: number;
  lastWebhookAtIso: string | null;
  lastRealWebhookAtIso?: string | null;
  lastDeliveryError?: MetaDeliveryError | null;
}

export interface MetaInboundWebhookEvent {
  eventId: string;
  channel: ChatChannel;
  externalThreadId: string;
  externalMessageId: string;
  direction: ChatMessageDirection;
  contactName: string;
  contactPhone?: string;
  contactHandle?: string;
  senderName: string;
  body: string;
  messageType: ChatMessageType;
  mediaCaption?: string;
  sentAtIso: string;
  isSimulated?: boolean;
}

export interface MetaWhatsAppTemplate {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  bodyText: string;
  parameterCount: number;
}

export interface MetaSendMessageRequest {
  channel: ChatChannel;
  recipientPhone?: string;
  recipientThreadId?: string;
  mode: 'text' | 'template';
  text?: string;
  templateName?: string;
  templateLanguage?: string;
  templateParams?: string[];
}

export interface MetaSendMessageResponse {
  ok: boolean;
  externalMessageId: string;
  sentAtIso: string;
  channel: ChatChannel;
}
