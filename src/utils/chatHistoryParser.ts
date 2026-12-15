import {
  ChatChannel,
  ChatMessageDirection,
  ChatMessageType,
  Customer,
} from '../types/cms';

export interface ParsedChatMessage {
  externalMessageId: string;
  direction: ChatMessageDirection;
  senderName: string;
  body: string;
  messageType: ChatMessageType;
  mediaCaption?: string;
  sentAtIso: string;
}

export interface ParsedConversationImport {
  externalThreadId: string;
  channel: ChatChannel;
  contactName: string;
  contactPhone?: string;
  contactHandle?: string;
  matchedCustomerId?: string;
  matchedCustomerName?: string;
  importSource: string;
  messages: ParsedChatMessage[];
}

export interface ChatHistoryParseResult {
  conversations: ParsedConversationImport[];
  formatDetected: 'whatsapp_txt' | 'csv' | 'json';
  skippedSystemCount: number;
  warnings: string[];
}

export function stableHashId(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xdeadbeef;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(36).padStart(7, '0');
  const part2 = (h2 >>> 0).toString(36).padStart(7, '0');
  return `${part1}${part2}`;
}

export function normalizePhoneDigits(raw?: string): string {
  if (!raw) return '';
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('03')) {
    digits = `92${digits.slice(1)}`;
  } else if (digits.length === 10 && digits.startsWith('3')) {
    digits = `92${digits}`;
  }
  return digits;
}

export function looksLikePhone(value?: string): boolean {
  if (!value) return false;
  const digits = value.replace(/\D/g, '');
  return digits.length >= 7 && /^[\d\s+\-().]+$/.test(value.trim());
}

export function matchCustomerToContact(
  customers: Customer[],
  contactName: string,
  contactPhone?: string,
  contactHandle?: string
): Customer | undefined {
  const normPhone = normalizePhoneDigits(contactPhone || (looksLikePhone(contactName) ? contactName : ''));
  const tail10 = normPhone.length >= 10 ? normPhone.slice(-10) : '';

  if (normPhone) {
    for (const c of customers) {
      const cMob = normalizePhoneDigits(c.mobile);
      const cPhone = normalizePhoneDigits(c.phone);
      if (
        (cMob && (cMob === normPhone || (tail10 && cMob.endsWith(tail10)))) ||
        (cPhone && (cPhone === normPhone || (tail10 && cPhone.endsWith(tail10))))
      ) {
        return c;
      }
    }
  }

  const cleanHandle = (contactHandle || '').trim().toLowerCase().replace(/^@/, '');
  const cleanName = contactName.trim().toLowerCase();

  if (cleanName.length >= 4 && !looksLikePhone(cleanName)) {
    for (const c of customers) {
      const comp = c.companyName.trim().toLowerCase();
      const person = c.contactPerson.trim().toLowerCase();
      if (comp === cleanName || person === cleanName) {
        return c;
      }
    }
  }

  if (cleanHandle.length >= 4) {
    for (const c of customers) {
      const emailPrefix = c.email.split('@')[0]?.trim().toLowerCase() || '';
      const comp = c.companyName.trim().toLowerCase();
      if (emailPrefix === cleanHandle || comp === cleanHandle) {
        return c;
      }
    }
  }

  return undefined;
}

function parseFlexibleDateTimeToIso(dateStr: string, timeStr?: string): string {
  const combined = `${dateStr || ''} ${timeStr || ''}`
    .replace(/[\u202f\u00a0]/g, ' ')
    .trim();

  if (!combined) {
    return new Date().toISOString();
  }

  // ISO-like check first (YYYY-MM-DD...)
  if (/^\d{4}-\d{2}-\d{2}/.test(combined)) {
    const dt = new Date(combined);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString();
    }
  }

  // Numeric date + optional time: DD/MM/YYYY, HH:MM(:SS)? (AM/PM)?
  const dmy = combined.match(
    /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([aApP]\.?[mM]\.?)?)?$/
  );
  if (dmy) {
    const p1 = parseInt(dmy[1], 10);
    const p2 = parseInt(dmy[2], 10);
    let year = parseInt(dmy[3], 10);
    if (year < 100) year += 2000;

    // Default DD/MM unless p2 > 12 (then MM/DD)
    let day = p1;
    let month = p2;
    if (p2 > 12 && p1 <= 12) {
      month = p1;
      day = p2;
    }

    let hour = dmy[4] ? parseInt(dmy[4], 10) : 12;
    const minute = dmy[5] ? parseInt(dmy[5], 10) : 0;
    const second = dmy[6] ? parseInt(dmy[6], 10) : 0;
    const ampm = dmy[7] ? dmy[7].replace(/\./g, '').toLowerCase() : '';

    if (ampm === 'pm' && hour < 12) hour += 12;
    if (ampm === 'am' && hour === 12) hour = 0;

    const dt = new Date(year, Math.max(0, month - 1), day, hour, minute, second);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString();
    }
  }

  const parsed = new Date(combined);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }

  return new Date().toISOString();
}

function classifyMessageType(body: string): ChatMessageType {
  const lower = body.trim().toLowerCase();
  if (
    lower === '<media omitted>' ||
    lower.includes('image omitted') ||
    lower.includes('sticker omitted') ||
    lower.includes('gif omitted')
  ) {
    return 'image';
  }
  if (lower.includes('document omitted') || /\.(pdf|docx?|xlsx?|csv)\b/i.test(lower)) {
    return 'document';
  }
  if (lower.includes('audio omitted') || lower.includes('ptt-')) {
    return 'audio';
  }
  return 'text';
}

function normalizeBusinessMatchers(names: string[]): string[] {
  return Array.from(
    new Set(
      names
        .map((n) => n.trim().toLowerCase())
        .filter((n) => n.length >= 2)
    )
  );
}

function isOutboundSender(sender: string, businessMatchers: string[]): boolean {
  const s = sender.trim().toLowerCase();
  if (!s) return false;
  if (s === 'you' || s === 'me' || s === 'agent' || s === 'admin' || s === 'support') {
    return true;
  }
  return businessMatchers.some((b) => s === b || s.includes(b));
}

function inferContactFromFileName(fileName?: string): { name?: string; phone?: string } {
  if (!fileName) return {};
  const base = fileName.replace(/\.[^.]+$/, '').trim();
  const waMatch = base.match(/whatsapp chat with\s+(.+)$/i);
  const rawTarget = (waMatch ? waMatch[1] : '').trim();
  if (!rawTarget) return {};
  if (looksLikePhone(rawTarget)) {
    return { name: rawTarget, phone: rawTarget };
  }
  return { name: rawTarget };
}

function finalizeMessages(
  channel: ChatChannel,
  threadKey: string,
  rawMsgs: Array<{
    direction: ChatMessageDirection;
    senderName: string;
    body: string;
    messageType: ChatMessageType;
    sentAtIso: string;
    externalMessageId?: string;
    mediaCaption?: string;
  }>
): ParsedChatMessage[] {
  const sorted = [...rawMsgs].sort((a, b) => a.sentAtIso.localeCompare(b.sentAtIso));
  const seenCounts = new Map<string, number>();

  return sorted
    .filter((m) => m.body.trim().length > 0)
    .map((m) => {
      const cleanBody = m.body.trim().slice(0, 4000);
      const cleanSender = (m.senderName.trim() || 'Contact').slice(0, 140);
      const baseFingerprint = `${channel}|${threadKey}|${m.sentAtIso}|${m.direction}|${cleanSender}|${cleanBody}`;
      const occ = (seenCounts.get(baseFingerprint) || 0) + 1;
      seenCounts.set(baseFingerprint, occ);

      const extId = m.externalMessageId?.trim()
        ? m.externalMessageId.trim().slice(0, 160)
        : `imp_${stableHashId(`${baseFingerprint}#${occ}`)}`;

      return {
        externalMessageId: extId,
        direction: m.direction,
        senderName: cleanSender,
        body: cleanBody,
        messageType: m.messageType,
        ...(m.mediaCaption?.trim() ? { mediaCaption: m.mediaCaption.trim().slice(0, 400) } : {}),
        sentAtIso: m.sentAtIso.slice(0, 40),
      };
    });
}

function parseWhatsAppTxt(
  content: string,
  options: {
    fileName?: string;
    channel: ChatChannel;
    businessMatchers: string[];
    overrideContactName?: string;
    overrideContactPhone?: string;
    customers: Customer[];
  }
): { conversation: ParsedConversationImport | null; skippedSystemCount: number; warnings: string[] } {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  // Android: "25/11/2026, 2:32 pm - Sender: Body"
  const androidRegex =
    /^(\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}),\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[\s\u202f\u00a0]*[aApP]\.?[mM]\.?)?)\s*-\s*(.*)$/;
  // iOS: "[25/11/2026, 14:32:10] Sender: Body"
  const iosRegex =
    /^\[(\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}),\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[\s\u202f\u00a0]*[aApP]\.?[mM]\.?)?)\]\s*(.*)$/;

  const collected: Array<{
    direction: ChatMessageDirection;
    senderName: string;
    body: string;
    messageType: ChatMessageType;
    sentAtIso: string;
  }> = [];

  let skippedSystemCount = 0;
  let currentMsg: (typeof collected)[number] | null = null;

  for (const rawLine of lines) {
    const cleanLine = rawLine.replace(/^[\u200e\u200f\ufeff]+/, '');
    const m = cleanLine.match(androidRegex) || cleanLine.match(iosRegex);

    if (m) {
      if (currentMsg) {
        collected.push(currentMsg);
        currentMsg = null;
      }

      const datePart = m[1];
      const timePart = m[2];
      const rest = m[3];

      const colonIdx = rest.indexOf(': ');
      if (colonIdx === -1) {
        // System notice such as E2E encryption banner or group metadata event
        skippedSystemCount++;
        continue;
      }

      const sender = rest.slice(0, colonIdx).trim();
      const body = rest.slice(colonIdx + 2).replace(/^[\u200e\u200f]+/, '');

      if (
        !sender ||
        body.toLowerCase().includes('messages and calls are end-to-end encrypted')
      ) {
        skippedSystemCount++;
        continue;
      }

      const sentAtIso = parseFlexibleDateTimeToIso(datePart, timePart);
      const direction: ChatMessageDirection = isOutboundSender(sender, options.businessMatchers)
        ? 'outbound'
        : 'inbound';

      currentMsg = {
        direction,
        senderName: sender,
        body,
        messageType: classifyMessageType(body),
        sentAtIso,
      };
    } else if (currentMsg) {
      currentMsg.body = `${currentMsg.body}\n${cleanLine}`.trimEnd();
      currentMsg.messageType = classifyMessageType(currentMsg.body);
    }
  }

  if (currentMsg) {
    collected.push(currentMsg);
  }

  if (collected.length === 0) {
    return {
      conversation: null,
      skippedSystemCount,
      warnings: ['No valid WhatsApp timestamped messages found in text. Check format or channel selection.'],
    };
  }

  const fromFile = inferContactFromFileName(options.fileName);
  const firstInbound = collected.find((m) => m.direction === 'inbound');
  const inferredName =
    options.overrideContactName?.trim() ||
    fromFile.name ||
    firstInbound?.senderName ||
    'WhatsApp Contact';
  const inferredPhone =
    options.overrideContactPhone?.trim() ||
    fromFile.phone ||
    (looksLikePhone(firstInbound?.senderName) ? firstInbound?.senderName : undefined);

  const normPhone = normalizePhoneDigits(inferredPhone);
  const threadKey = normPhone || inferredName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const externalThreadId = `${options.channel}_${threadKey}`.slice(0, 160);
  const matched = matchCustomerToContact(options.customers, inferredName, inferredPhone);

  return {
    conversation: {
      externalThreadId,
      channel: options.channel,
      contactName: inferredName.slice(0, 140),
      ...(inferredPhone ? { contactPhone: inferredPhone.slice(0, 40) } : {}),
      ...(matched ? { matchedCustomerId: matched.id, matchedCustomerName: matched.companyName } : {}),
      importSource: options.fileName ? options.fileName.slice(0, 120) : 'WhatsApp Export Paste',
      messages: finalizeMessages(options.channel, externalThreadId, collected),
    },
    skippedSystemCount,
    warnings: [],
  };
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const clean = text.replace(/^\ufeff/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) {
    rows.push(row);
  }
  return rows;
}

function normalizeChannelValue(raw: string | undefined, fallback: ChatChannel): ChatChannel {
  const v = (raw || '').trim().toLowerCase();
  if (v.includes('insta') || v === 'ig') return 'instagram';
  if (v.includes('face') || v.includes('mess') || v === 'fb') return 'facebook';
  if (v.includes('whats') || v === 'wa') return 'whatsapp';
  return fallback;
}

function parseCsvHistory(
  content: string,
  options: {
    fileName?: string;
    channel: ChatChannel;
    businessMatchers: string[];
    overrideContactName?: string;
    overrideContactPhone?: string;
    customers: Customer[];
  }
): { conversations: ParsedConversationImport[]; skippedSystemCount: number; warnings: string[] } {
  const rows = parseCsvRows(content);
  if (rows.length < 2) {
    return {
      conversations: [],
      skippedSystemCount: 0,
      warnings: ['CSV file must contain a header row and at least one message row.'],
    };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_'));
  const findCol = (candidates: string[]) =>
    headers.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

  const bodyIdx = findCol(['message', 'body', 'text', 'content', 'msg']);
  const senderIdx = findCol(['sender', 'from', 'author', 'sender_name']);
  const contactIdx = findCol(['contact_name', 'contact', 'customer', 'client', 'recipient', 'name']);
  const phoneIdx = findCol(['phone', 'mobile', 'wa_id', 'whatsapp', 'number']);
  const handleIdx = findCol(['handle', 'username', 'ig_handle', 'fb_id']);
  const threadIdx = findCol(['thread_id', 'conversation_id', 'chat_id', 'external_thread_id', 'thread']);
  const dirIdx = findCol(['direction', 'type', 'in_out']);
  const dateIdx = findCol(['timestamp', 'sent_at', 'sentatiso', 'date_time', 'datetime', 'date', 'time']);
  const channelIdx = findCol(['channel', 'platform', 'source_channel']);
  const extMsgIdx = findCol(['message_id', 'external_message_id', 'msg_id', 'id']);

  if (bodyIdx === -1) {
    return {
      conversations: [],
      skippedSystemCount: 0,
      warnings: ['CSV header needs a message/body/text column.'],
    };
  }

  const grouped = new Map<
    string,
    {
      channel: ChatChannel;
      externalThreadId: string;
      contactName: string;
      contactPhone?: string;
      contactHandle?: string;
      messages: Array<{
        direction: ChatMessageDirection;
        senderName: string;
        body: string;
        messageType: ChatMessageType;
        sentAtIso: string;
        externalMessageId?: string;
      }>;
    }
  >();

  let skipped = 0;

  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    const body = (cols[bodyIdx] || '').trim();
    if (!body) {
      skipped++;
      continue;
    }

    const rowChannel = normalizeChannelValue(channelIdx >= 0 ? cols[channelIdx] : undefined, options.channel);
    const rawDir = (dirIdx >= 0 ? cols[dirIdx] : '').trim().toLowerCase();
    const senderRaw = (senderIdx >= 0 ? cols[senderIdx] : '').trim();

    let direction: ChatMessageDirection = 'inbound';
    if (['out', 'outbound', 'sent', 'agent', 'business', 'reply'].some((k) => rawDir.includes(k))) {
      direction = 'outbound';
    } else if (['in', 'inbound', 'received', 'customer', 'client'].some((k) => rawDir.includes(k))) {
      direction = 'inbound';
    } else if (senderRaw && isOutboundSender(senderRaw, options.businessMatchers)) {
      direction = 'outbound';
    }

    const contactName =
      options.overrideContactName?.trim() ||
      (contactIdx >= 0 ? cols[contactIdx]?.trim() : '') ||
      (direction === 'inbound' ? senderRaw : '') ||
      (phoneIdx >= 0 ? cols[phoneIdx]?.trim() : '') ||
      'Social Contact';

    const contactPhone =
      options.overrideContactPhone?.trim() ||
      (phoneIdx >= 0 ? cols[phoneIdx]?.trim() : '') ||
      (looksLikePhone(contactName) ? contactName : undefined);

    const contactHandle = handleIdx >= 0 ? cols[handleIdx]?.trim() : undefined;

    const rawThread = threadIdx >= 0 ? cols[threadIdx]?.trim() : '';
    const normPhone = normalizePhoneDigits(contactPhone);
    const threadSeed =
      rawThread ||
      normPhone ||
      (contactHandle ? contactHandle.toLowerCase() : '') ||
      contactName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const externalThreadId = `${rowChannel}_${threadSeed}`.slice(0, 160);

    const sentAtIso = parseFlexibleDateTimeToIso(dateIdx >= 0 ? cols[dateIdx] || '' : '');
    const senderName = senderRaw || (direction === 'outbound' ? 'PowerSoft360' : contactName);

    let group = grouped.get(externalThreadId);
    if (!group) {
      group = {
        channel: rowChannel,
        externalThreadId,
        contactName: contactName.slice(0, 140),
        ...(contactPhone ? { contactPhone: contactPhone.slice(0, 40) } : {}),
        ...(contactHandle ? { contactHandle: contactHandle.slice(0, 120) } : {}),
        messages: [],
      };
      grouped.set(externalThreadId, group);
    }

    group.messages.push({
      direction,
      senderName,
      body,
      messageType: classifyMessageType(body),
      sentAtIso,
      externalMessageId: extMsgIdx >= 0 ? cols[extMsgIdx]?.trim() : undefined,
    });
  }

  const conversations: ParsedConversationImport[] = Array.from(grouped.values()).map((g) => {
    const matched = matchCustomerToContact(options.customers, g.contactName, g.contactPhone, g.contactHandle);
    return {
      externalThreadId: g.externalThreadId,
      channel: g.channel,
      contactName: g.contactName,
      ...(g.contactPhone ? { contactPhone: g.contactPhone } : {}),
      ...(g.contactHandle ? { contactHandle: g.contactHandle } : {}),
      ...(matched ? { matchedCustomerId: matched.id, matchedCustomerName: matched.companyName } : {}),
      importSource: options.fileName ? options.fileName.slice(0, 120) : 'CSV Chat Import',
      messages: finalizeMessages(g.channel, g.externalThreadId, g.messages),
    };
  });

  return {
    conversations,
    skippedSystemCount: skipped,
    warnings: conversations.length === 0 ? ['No valid message rows found in CSV.'] : [],
  };
}

function decodeMetaExportString(value: string): string {
  // Meta GDPR JSON exports sometimes encode UTF-8 bytes as Latin-1 escape sequences
  try {
    if (/[\u00c2-\u00f4][\u0080-\u00bf]/.test(value)) {
      return decodeURIComponent(escape(value));
    }
  } catch {
    // Fallback to raw string
  }
  return value;
}

function parseJsonHistory(
  content: string,
  options: {
    fileName?: string;
    channel: ChatChannel;
    businessMatchers: string[];
    overrideContactName?: string;
    overrideContactPhone?: string;
    customers: Customer[];
  }
): { conversations: ParsedConversationImport[]; skippedSystemCount: number; warnings: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return {
      conversations: [],
      skippedSystemCount: 0,
      warnings: ['Invalid JSON syntax. Please upload a valid JSON chat export.'],
    };
  }

  const grouped = new Map<
    string,
    {
      channel: ChatChannel;
      externalThreadId: string;
      contactName: string;
      contactPhone?: string;
      contactHandle?: string;
      messages: Array<{
        direction: ChatMessageDirection;
        senderName: string;
        body: string;
        messageType: ChatMessageType;
        sentAtIso: string;
        externalMessageId?: string;
      }>;
    }
  >();

  const pushMessage = (
    threadChannel: ChatChannel,
    threadId: string,
    contactName: string,
    contactPhone: string | undefined,
    contactHandle: string | undefined,
    msg: {
      direction: ChatMessageDirection;
      senderName: string;
      body: string;
      messageType: ChatMessageType;
      sentAtIso: string;
      externalMessageId?: string;
    }
  ) => {
    let group = grouped.get(threadId);
    if (!group) {
      group = {
        channel: threadChannel,
        externalThreadId: threadId,
        contactName: contactName.slice(0, 140),
        ...(contactPhone ? { contactPhone: contactPhone.slice(0, 40) } : {}),
        ...(contactHandle ? { contactHandle: contactHandle.slice(0, 120) } : {}),
        messages: [],
      };
      grouped.set(threadId, group);
    }
    group.messages.push(msg);
  };

  // Case A: Meta Messenger / Instagram GDPR JSON ({ participants: [...], messages: [...] })
  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    Array.isArray((parsed as { messages?: unknown[] }).messages)
  ) {
    const obj = parsed as {
      title?: string;
      thread_path?: string;
      participants?: Array<{ name?: string }>;
      messages: Array<{
        sender_name?: string;
        timestamp_ms?: number;
        timestamp?: string;
        content?: string;
        body?: string;
        text?: string;
        photos?: unknown[];
        audio_files?: unknown[];
        files?: unknown[];
        id?: string;
      }>;
    };

    const participantNames = (obj.participants || [])
      .map((p) => decodeMetaExportString(p.name || '').trim())
      .filter(Boolean);
    const nonBusinessParticipant = participantNames.find(
      (n) => !isOutboundSender(n, options.businessMatchers)
    );
    const contactName =
      options.overrideContactName?.trim() ||
      nonBusinessParticipant ||
      decodeMetaExportString(obj.title || '') ||
      'Social Contact';
    const threadId = `${options.channel}_${(obj.thread_path || contactName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')}`.slice(0, 160);

    for (const m of obj.messages) {
      const sender = decodeMetaExportString(m.sender_name || contactName).trim();
      const rawText = decodeMetaExportString(m.content || m.body || m.text || '').trim();
      let body = rawText;
      let messageType: ChatMessageType = 'text';
      if (!body && m.photos?.length) {
        body = `[Photo attachment (${m.photos.length})]`;
        messageType = 'image';
      } else if (!body && m.audio_files?.length) {
        body = `[Audio message (${m.audio_files.length})]`;
        messageType = 'audio';
      } else if (!body && m.files?.length) {
        body = `[Document attachment (${m.files.length})]`;
        messageType = 'document';
      }
      if (!body) continue;

      const sentAtIso = m.timestamp_ms
        ? new Date(m.timestamp_ms).toISOString()
        : parseFlexibleDateTimeToIso(m.timestamp || '');

      const direction: ChatMessageDirection = isOutboundSender(sender, options.businessMatchers)
        ? 'outbound'
        : 'inbound';

      pushMessage(
        options.channel,
        threadId,
        contactName,
        options.overrideContactPhone?.trim(),
        undefined,
        {
          direction,
          senderName: sender,
          body,
          messageType: messageType === 'text' ? classifyMessageType(body) : messageType,
          sentAtIso,
          externalMessageId: m.id,
        }
      );
    }
  } else {
    // Case B: Array of messages or { data / conversations: [...] }
    const list: Array<Record<string, unknown>> = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { data?: unknown[] }).data)
        ? ((parsed as { data: unknown[] }).data as Array<Record<string, unknown>>)
        : Array.isArray((parsed as { conversations?: unknown[] }).conversations)
          ? ((parsed as { conversations: unknown[] }).conversations as Array<Record<string, unknown>>)
          : [];

    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      // Check if item is a conversation object with nested messages[]
      if (Array.isArray(item.messages)) {
        const ch = normalizeChannelValue(String(item.channel || ''), options.channel);
        const cName =
          options.overrideContactName?.trim() ||
          String(item.contactName || item.contact_name || item.title || 'Social Contact').trim();
        const cPhone =
          options.overrideContactPhone?.trim() ||
          (item.contactPhone || item.phone ? String(item.contactPhone || item.phone).trim() : undefined);
        const cHandle = item.contactHandle || item.handle ? String(item.contactHandle || item.handle).trim() : undefined;
        const tId = String(
          item.externalThreadId ||
            item.threadId ||
            `${ch}_${normalizePhoneDigits(cPhone) || cName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`
        ).slice(0, 160);

        for (const sub of item.messages as Array<Record<string, unknown>>) {
          const body = String(sub.body || sub.message || sub.text || sub.content || '').trim();
          if (!body) continue;
          const sender = String(sub.senderName || sub.sender || sub.from || cName).trim();
          const dirRaw = String(sub.direction || '').toLowerCase();
          const direction: ChatMessageDirection =
            dirRaw === 'outbound' || dirRaw === 'out' || isOutboundSender(sender, options.businessMatchers)
              ? 'outbound'
              : 'inbound';
          const sentAtIso = sub.timestamp_ms
            ? new Date(Number(sub.timestamp_ms)).toISOString()
            : parseFlexibleDateTimeToIso(String(sub.sentAtIso || sub.timestamp || sub.sentAt || ''));

          pushMessage(ch, tId, cName, cPhone, cHandle, {
            direction,
            senderName: sender,
            body,
            messageType: classifyMessageType(body),
            sentAtIso,
            externalMessageId: sub.externalMessageId || sub.id ? String(sub.externalMessageId || sub.id) : undefined,
          });
        }
      } else {
        const body = String(item.body || item.message || item.text || item.content || '').trim();
        if (!body) continue;
        const ch = normalizeChannelValue(String(item.channel || item.platform || ''), options.channel);
        const sender = String(item.senderName || item.sender || item.from || '').trim();
        const dirRaw = String(item.direction || item.type || '').toLowerCase();
        const direction: ChatMessageDirection =
          dirRaw === 'outbound' ||
          dirRaw === 'out' ||
          dirRaw === 'sent' ||
          (sender && isOutboundSender(sender, options.businessMatchers))
            ? 'outbound'
            : 'inbound';
        const cPhone =
          options.overrideContactPhone?.trim() ||
          (item.contactPhone || item.phone || item.mobile
            ? String(item.contactPhone || item.phone || item.mobile).trim()
            : undefined);
        const cHandle =
          item.contactHandle || item.handle || item.username
            ? String(item.contactHandle || item.handle || item.username).trim()
            : undefined;
        const cName =
          options.overrideContactName?.trim() ||
          String(
            item.contactName ||
              item.contact_name ||
              item.customerName ||
              (direction === 'inbound' ? sender : '') ||
              cPhone ||
              cHandle ||
              'Social Contact'
          ).trim();
        const tId = String(
          item.externalThreadId ||
            item.threadId ||
            item.conversationId ||
            `${ch}_${normalizePhoneDigits(cPhone) || cHandle || cName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`
        ).slice(0, 160);
        const sentAtIso = item.timestamp_ms
          ? new Date(Number(item.timestamp_ms)).toISOString()
          : parseFlexibleDateTimeToIso(
              String(item.sentAtIso || item.timestamp || item.sent_at || item.date || '')
            );

        pushMessage(ch, tId, cName, cPhone, cHandle, {
          direction,
          senderName: sender || (direction === 'outbound' ? 'PowerSoft360' : cName),
          body,
          messageType: classifyMessageType(body),
          sentAtIso,
          externalMessageId:
            item.externalMessageId || item.id ? String(item.externalMessageId || item.id) : undefined,
        });
      }
    }
  }

  const conversations: ParsedConversationImport[] = Array.from(grouped.values()).map((g) => {
    const matched = matchCustomerToContact(options.customers, g.contactName, g.contactPhone, g.contactHandle);
    return {
      externalThreadId: g.externalThreadId,
      channel: g.channel,
      contactName: g.contactName,
      ...(g.contactPhone ? { contactPhone: g.contactPhone } : {}),
      ...(g.contactHandle ? { contactHandle: g.contactHandle } : {}),
      ...(matched ? { matchedCustomerId: matched.id, matchedCustomerName: matched.companyName } : {}),
      importSource: options.fileName ? options.fileName.slice(0, 120) : 'JSON Chat Import',
      messages: finalizeMessages(g.channel, g.externalThreadId, g.messages),
    };
  });

  return {
    conversations,
    skippedSystemCount: 0,
    warnings: conversations.length === 0 ? ['No chat messages detected inside the JSON payload.'] : [],
  };
}

export function parseChatHistoryInput(options: {
  content: string;
  fileName?: string;
  defaultChannel: ChatChannel;
  businessNames: string[];
  overrideContactName?: string;
  overrideContactPhone?: string;
  customers: Customer[];
}): ChatHistoryParseResult {
  const trimmed = options.content.trim();
  if (!trimmed) {
    return {
      conversations: [],
      formatDetected: 'whatsapp_txt',
      skippedSystemCount: 0,
      warnings: ['Paste chat history or select a .txt, .csv, or .json export file.'],
    };
  }

  const businessMatchers = normalizeBusinessMatchers(options.businessNames);
  const lowerName = (options.fileName || '').toLowerCase();

  if (lowerName.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const res = parseJsonHistory(trimmed, {
      fileName: options.fileName,
      channel: options.defaultChannel,
      businessMatchers,
      overrideContactName: options.overrideContactName,
      overrideContactPhone: options.overrideContactPhone,
      customers: options.customers,
    });
    return {
      ...res,
      formatDetected: 'json',
    };
  }

  if (lowerName.endsWith('.csv') || (!lowerName.endsWith('.txt') && /^(?:[^,\n]+,){2,}/.test(trimmed.split('\n')[0] || ''))) {
    const res = parseCsvHistory(trimmed, {
      fileName: options.fileName,
      channel: options.defaultChannel,
      businessMatchers,
      overrideContactName: options.overrideContactName,
      overrideContactPhone: options.overrideContactPhone,
      customers: options.customers,
    });
    return {
      ...res,
      formatDetected: 'csv',
    };
  }

  const waRes = parseWhatsAppTxt(trimmed, {
    fileName: options.fileName,
    channel: options.defaultChannel,
    businessMatchers,
    overrideContactName: options.overrideContactName,
    overrideContactPhone: options.overrideContactPhone,
    customers: options.customers,
  });

  return {
    conversations: waRes.conversation ? [waRes.conversation] : [],
    formatDetected: 'whatsapp_txt',
    skippedSystemCount: waRes.skippedSystemCount,
    warnings: waRes.warnings,
  };
}
