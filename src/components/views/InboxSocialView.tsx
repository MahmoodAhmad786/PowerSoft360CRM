import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Instagram,
  Link2,
  ListTodo,
  MessageCircle,
  MessageSquare,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Unlink,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../firebase';
import {
  ChatChannel,
  ChatConversation,
  ChatMessage,
  ChatMessageDirection,
  CompanyProfile,
  ConversationStatus,
  Customer,
  Invoice,
  ModuleKey,
  ModulePermissions,
  StaffUser,
  formatCurrency,
  todayIso,
} from '../../types/cms';
import type {
  MetaChannelStatusResponse,
  MetaWhatsAppTemplate,
} from '../../types/meta';
import {
  createOrOpenWhatsAppConversation,
  deleteChatConversation,
  importChatHistoryBatch,
  recordOutboundMetaMessage,
  saveTodoItem,
  sendManualChatMessage,
  updateChatConversation,
} from '../../services/cmsActions';
import {
  fetchMetaWhatsAppTemplates,
  sendMetaLiveMessage,
  simulateInboundMetaWebhook,
} from '../../services/metaApi';
import { parseChatHistoryInput } from '../../utils/chatHistoryParser';

interface InboxSocialViewProps {
  uid: string;
  actorName: string;
  conversations: ChatConversation[];
  customers: Customer[];
  invoices: Invoice[];
  staffUsers: StaffUser[];
  companyProfile: CompanyProfile | null;
  permissions: ModulePermissions;
  onNavigateModule: (mod: ModuleKey) => void;
  onShowAlertBanner?: (title: string, message: string, tone: 'info' | 'warning' | 'danger') => void;
  metaStatus?: MetaChannelStatusResponse | null;
  onRefreshMetaStatus?: () => Promise<void>;
  onSyncMetaEventsNow?: () => Promise<number>;
}

const CHANNEL_META: Record<
  ChatChannel,
  { label: string; short: string; iconBg: string; textClass: string }
> = {
  whatsapp: {
    label: 'WhatsApp',
    short: 'WA',
    iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900',
    textClass: 'text-emerald-700 dark:text-emerald-300',
  },
  facebook: {
    label: 'Facebook Messenger',
    short: 'FB',
    iconBg: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-900',
    textClass: 'text-blue-700 dark:text-blue-300',
  },
  instagram: {
    label: 'Instagram DM',
    short: 'IG',
    iconBg: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900',
    textClass: 'text-rose-700 dark:text-rose-300',
  },
};

function formatShortTimestamp(iso?: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 16);
  const now = new Date();
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  if (sameDay) {
    return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return dt.toLocaleDateString([], { day: '2-digit', month: 'short' });
}

function formatDayHeading(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10);
  return dt.toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
}

function formatMessageTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function sourceLabel(source: ChatMessage['source']): string {
  if (source === 'imported_history') return 'Imported';
  if (source === 'meta_webhook') return 'Meta Live';
  return 'CRM Log';
}

export const InboxSocialView: React.FC<InboxSocialViewProps> = ({
  uid,
  actorName,
  conversations,
  customers,
  invoices,
  staffUsers,
  companyProfile,
  permissions,
  onNavigateModule,
  onShowAlertBanner,
  metaStatus,
  onRefreshMetaStatus,
  onSyncMetaEventsNow,
}) => {
  const [channelFilter, setChannelFilter] = useState<'all' | ChatChannel>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ConversationStatus>('all');
  const [threadSearch, setThreadSearch] = useState('');
  const [selectedConvId, setSelectedConvId] = useState<string>('');

  // Live subcollection messages for selected thread
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messageSearch, setMessageSearch] = useState('');
  const [showMessageSearch, setShowMessageSearch] = useState(false);

  // Composer state
  const [composerMode, setComposerMode] = useState<'crm_log' | 'meta_text' | 'meta_template'>('crm_log');
  const [replyText, setReplyText] = useState('');
  const [replyDirection, setReplyDirection] = useState<ChatMessageDirection>('outbound');
  const [sendingReply, setSendingReply] = useState(false);
  const [liveSendNotice, setLiveSendNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingConv, setDeletingConv] = useState(false);
  const [deletingConvId, setDeletingConvId] = useState<string | null>(null);

  // WhatsApp Template Picker state
  const [waTemplates, setWaTemplates] = useState<MetaWhatsAppTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [templatesLoaded, setTemplatesLoaded] = useState(false);
  const [templatesConfigured, setTemplatesConfigured] = useState(false);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [selectedTemplateName, setSelectedTemplateName] = useState('');
  const [templateParams, setTemplateParams] = useState<string[]>([]);

  // Quick Follow-Up To-Do composer inside right pane
  const [todoFormOpen, setTodoFormOpen] = useState(false);
  const [todoTitle, setTodoTitle] = useState('');
  const [todoDueDate, setTodoDueDate] = useState(todayIso());
  const [todoNotes, setTodoNotes] = useState('');
  const [savingTodo, setSavingTodo] = useState(false);
  const [todoSavedNotice, setTodoSavedNotice] = useState<string | null>(null);

  // Import Chat History Modal state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importChannel, setImportChannel] = useState<ChatChannel>('whatsapp');
  const [importFileName, setImportFileName] = useState<string>('');
  const [importRawText, setImportRawText] = useState<string>('');
  const [businessSenderInput, setBusinessSenderInput] = useState<string>(() =>
    [companyProfile?.companyName, actorName, 'PowerSoft360'].filter(Boolean).join(', ')
  );
  const [overrideContactName, setOverrideContactName] = useState('');
  const [overrideContactPhone, setOverrideContactPhone] = useState('');
  const [importing, setImporting] = useState(false);
  const [importResultBanner, setImportResultBanner] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  // Meta Live Setup & Webhook Modal state
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [copiedWebhookUrl, setCopiedWebhookUrl] = useState(false);
  const [syncingWebhooks, setSyncingWebhooks] = useState(false);
  const [simChannel, setSimChannel] = useState<ChatChannel>('whatsapp');
  const [simName, setSimName] = useState('');
  const [simPhone, setSimPhone] = useState('');
  const [simHandle, setSimHandle] = useState('');
  const [simBody, setSimBody] = useState('Hello, please confirm status of our latest invoice.');
  const [simBusy, setSimBusy] = useState(false);
  const [simFeedback, setSimFeedback] = useState<string | null>(null);
  const [simError, setSimError] = useState<string | null>(null);

  // New WhatsApp Thread Modal state
  const [newWaModalOpen, setNewWaModalOpen] = useState(false);
  const [newWaCustomerId, setNewWaCustomerId] = useState('');
  const [newWaName, setNewWaName] = useState('');
  const [newWaPhone, setNewWaPhone] = useState('');
  const [newWaBusy, setNewWaBusy] = useState(false);
  const [newWaError, setNewWaError] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sortedConversations = useMemo(() => {
    return [...conversations].sort((a, b) =>
      (b.lastMessageAt || '').localeCompare(a.lastMessageAt || '')
    );
  }, [conversations]);

  const channelCounts = useMemo(() => {
    const counts = { all: conversations.length, whatsapp: 0, facebook: 0, instagram: 0 };
    for (const c of conversations) {
      counts[c.channel]++;
    }
    return counts;
  }, [conversations]);

  const filteredConversations = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    return sortedConversations.filter((c) => {
      if (channelFilter !== 'all' && c.channel !== channelFilter) return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.contactName.toLowerCase().includes(q) ||
        (c.contactPhone || '').toLowerCase().includes(q) ||
        (c.contactHandle || '').toLowerCase().includes(q) ||
        (c.customerName || '').toLowerCase().includes(q) ||
        (c.lastMessageText || '').toLowerCase().includes(q)
      );
    });
  }, [sortedConversations, channelFilter, statusFilter, threadSearch]);

  // Select first thread automatically when none selected or selected disappeared
  useEffect(() => {
    if (
      selectedConvId &&
      selectedConvId !== deletingConvId &&
      conversations.some((c) => c.id === selectedConvId)
    ) {
      return;
    }
    const nextFiltered = filteredConversations.find((c) => c.id !== deletingConvId);
    const nextAny = sortedConversations.find((c) => c.id !== deletingConvId);
    if (nextFiltered) {
      setSelectedConvId(nextFiltered.id);
    } else if (nextAny) {
      setSelectedConvId(nextAny.id);
    } else {
      setSelectedConvId('');
    }
  }, [selectedConvId, deletingConvId, conversations, filteredConversations, sortedConversations]);

  const selectedConv = useMemo(
    () =>
      selectedConvId && selectedConvId !== deletingConvId
        ? conversations.find((c) => c.id === selectedConvId) || null
        : null,
    [conversations, selectedConvId, deletingConvId]
  );

  // Subscribe to messages subcollection only while parent conversation exists and is not being deleted
  useEffect(() => {
    const activeConvId = selectedConv?.id;
    if (!activeConvId) {
      setMessages([]);
      setLoadingMessages(false);
      return;
    }

    setLoadingMessages(true);
    const msgsQuery = query(
      collection(db, 'conversations', activeConvId, 'messages'),
      orderBy('sentAtIso', 'asc')
    );

    const unsub = onSnapshot(
      msgsQuery,
      (snap) => {
        setMessages(snap.docs.map((d) => ({ id: d.id, ...d.data() } as ChatMessage)));
        setLoadingMessages(false);
      },
      (err) => {
        setLoadingMessages(false);
        handleFirestoreError(err, OperationType.LIST, `conversations/${activeConvId}/messages`);
      }
    );

    return () => unsub();
  }, [selectedConv?.id]);

  // Clear unread count when opening a conversation that has unread items
  useEffect(() => {
    if (!selectedConv || !permissions.edit || selectedConv.unreadCount <= 0) return;
    updateChatConversation(selectedConv.id, { unreadCount: 0 }).catch(() => {});
  }, [selectedConv?.id, selectedConv?.unreadCount, permissions.edit]);

  // Scroll to bottom when messages change (unless filtering)
  useEffect(() => {
    if (!messageSearch.trim()) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, selectedConvId, messageSearch]);

  const filteredMessages = useMemo(() => {
    const q = messageSearch.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) => m.body.toLowerCase().includes(q) || m.senderName.toLowerCase().includes(q)
    );
  }, [messages, messageSearch]);

  const linkedCustomer = useMemo(() => {
    if (!selectedConv?.customerId) return null;
    return customers.find((c) => c.id === selectedConv.customerId) || null;
  }, [selectedConv?.customerId, customers]);

  const linkedCustomerInvoices = useMemo(() => {
    if (!linkedCustomer) return { openCount: 0, unpaidTotal: 0 };
    const custInvs = invoices.filter((inv) => inv.customerId === linkedCustomer.id && inv.status !== 'Paid');
    return {
      openCount: custInvs.length,
      unpaidTotal: custInvs.reduce((sum, inv) => sum + (Number(inv.balanceDue) || 0), 0),
    };
  }, [linkedCustomer, invoices]);

  // 24-hour Meta Customer Service Window calculation
  const serviceWindow = useMemo(() => {
    if (!selectedConv?.lastInboundAt) {
      return { hasInbound: false, isOpen: false, remainingHours: 0, remainingMinutes: 0 };
    }
    const inboundMs = Date.parse(selectedConv.lastInboundAt);
    if (Number.isNaN(inboundMs)) {
      return { hasInbound: false, isOpen: false, remainingHours: 0, remainingMinutes: 0 };
    }
    const remainingMs = inboundMs + 24 * 60 * 60 * 1000 - Date.now();
    if (remainingMs <= 0) {
      return { hasInbound: true, isOpen: false, remainingHours: 0, remainingMinutes: 0 };
    }
    const remainingHours = Math.floor(remainingMs / (60 * 60 * 1000));
    const remainingMinutes = Math.floor((remainingMs % (60 * 60 * 1000)) / (60 * 1000));
    return { hasInbound: true, isOpen: true, remainingHours, remainingMinutes };
  }, [selectedConv?.lastInboundAt, messages.length]);

  const selectedChannelLiveReady = useMemo(() => {
    if (!selectedConv || !metaStatus) return false;
    if (selectedConv.channel === 'whatsapp') return metaStatus.whatsappReady;
    if (selectedConv.channel === 'facebook') return metaStatus.messengerReady;
    return metaStatus.instagramReady;
  }, [selectedConv, metaStatus]);

  const readyChannelCount = useMemo(() => {
    if (!metaStatus) return 0;
    return [metaStatus.whatsappReady, metaStatus.messengerReady, metaStatus.instagramReady].filter(Boolean).length;
  }, [metaStatus]);

  // Pick smart default composer mode when switching threads
  useEffect(() => {
    setLiveSendNotice(null);
    if (!selectedConv) return;
    if (selectedChannelLiveReady && serviceWindow.isOpen) {
      setComposerMode('meta_text');
    } else if (
      selectedConv.channel === 'whatsapp' &&
      metaStatus?.whatsappReady &&
      metaStatus?.wabaTemplatesReady &&
      !serviceWindow.isOpen
    ) {
      setComposerMode('meta_template');
    } else {
      setComposerMode('crm_log');
    }
  }, [selectedConv?.id, selectedChannelLiveReady, serviceWindow.isOpen, metaStatus?.whatsappReady, metaStatus?.wabaTemplatesReady]);

  const loadWhatsAppTemplates = async () => {
    setLoadingTemplates(true);
    setTemplatesError(null);
    try {
      const res = await fetchMetaWhatsAppTemplates();
      setWaTemplates(res.templates);
      setTemplatesConfigured(res.configured);
      setTemplatesLoaded(true);
      if (res.templates.length > 0) {
        setSelectedTemplateName((prev) =>
          res.templates.some((t) => t.name === prev) ? prev : res.templates[0].name
        );
      }
    } catch (err) {
      setTemplatesError(err instanceof Error ? err.message : 'Unable to fetch approved WhatsApp templates.');
      setTemplatesLoaded(true);
    } finally {
      setLoadingTemplates(false);
    }
  };

  useEffect(() => {
    if (composerMode === 'meta_template' && selectedConv?.channel === 'whatsapp' && !templatesLoaded) {
      loadWhatsAppTemplates();
    }
  }, [composerMode, selectedConv?.channel, templatesLoaded]);

  const selectedTemplate = useMemo(
    () => waTemplates.find((t) => t.name === selectedTemplateName) || null,
    [waTemplates, selectedTemplateName]
  );

  useEffect(() => {
    const count = selectedTemplate?.parameterCount || 0;
    setTemplateParams((prev) => {
      if (count === 0) return [];
      const next = Array.from({ length: count }, (_, i) => prev[i] || '');
      if (linkedCustomer && !next[0]) {
        next[0] = linkedCustomer.contactPerson || linkedCustomer.companyName;
      } else if (selectedConv && !next[0]) {
        next[0] = selectedConv.contactName;
      }
      return next;
    });
  }, [selectedTemplate?.name, selectedTemplate?.parameterCount, linkedCustomer?.id, selectedConv?.id]);

  // Import modal live parse preview
  const importParsePreview = useMemo(() => {
    if (!importModalOpen || !importRawText.trim()) return null;
    const businessNames = businessSenderInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return parseChatHistoryInput({
      content: importRawText,
      fileName: importFileName || undefined,
      defaultChannel: importChannel,
      businessNames,
      overrideContactName: overrideContactName || undefined,
      overrideContactPhone: overrideContactPhone || undefined,
      customers,
    });
  }, [
    importModalOpen,
    importRawText,
    importFileName,
    importChannel,
    businessSenderInput,
    overrideContactName,
    overrideContactPhone,
    customers,
  ]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportResultBanner(null);
    setImportFileName(file.name);
    try {
      const text = await file.text();
      setImportRawText(text);
    } catch {
      setImportError('Could not read the selected file.');
    }
  };

  const handleConfirmImport = async () => {
    if (!importParsePreview || importParsePreview.conversations.length === 0) {
      setImportError('No valid messages detected to import.');
      return;
    }
    setImporting(true);
    setImportError(null);
    setImportResultBanner(null);

    try {
      const res = await importChatHistoryBatch(
        uid,
        importParsePreview.conversations,
        conversations,
        customers
      );
      const summary = `Imported ${res.messagesImported} message${res.messagesImported === 1 ? '' : 's'} (${res.conversationsCreated} new thread${res.conversationsCreated === 1 ? '' : 's'}, ${res.conversationsUpdated} updated, ${res.duplicatesSkipped} duplicate${res.duplicatesSkipped === 1 ? '' : 's'} skipped).`;
      setImportResultBanner(summary);
      if (res.firstConversationId) {
        setSelectedConvId(res.firstConversationId);
      }
      onShowAlertBanner?.('Chat History Imported', summary, 'info');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import chat history.');
    } finally {
      setImporting(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConv) return;

    setSendingReply(true);
    setActionError(null);
    setLiveSendNotice(null);
    const staffSenderName = companyProfile?.companyName || actorName || 'PowerSoft360';

    try {
      if (composerMode === 'meta_text') {
        if (!replyText.trim()) return;
        const sent = await sendMetaLiveMessage({
          channel: selectedConv.channel,
          recipientPhone: selectedConv.contactPhone,
          recipientThreadId: selectedConv.externalThreadId,
          mode: 'text',
          text: replyText.trim(),
        });
        await recordOutboundMetaMessage(uid, selectedConv, {
          externalMessageId: sent.externalMessageId,
          body: replyText.trim(),
          senderName: staffSenderName,
          sentAtIso: sent.sentAtIso,
        });
        setReplyText('');
        setLiveSendNotice(
          selectedConv.channel === 'whatsapp'
            ? 'Accepted by WhatsApp Cloud API. Note: free-form text delivers only if this recipient replied on WhatsApp within the last 24h (and is in your Test "To" list if using a Sandbox number). Use WhatsApp Template to start a new chat.'
            : `Delivered via ${CHANNEL_META[selectedConv.channel].label} Cloud API.`
        );
        return;
      }

      if (composerMode === 'meta_template') {
        if (!selectedTemplate) {
          throw new Error('Select an approved WhatsApp template before sending.');
        }
        const cleanedParams = templateParams.map((p) => p.trim());
        if (cleanedParams.some((p) => !p)) {
          throw new Error('Fill in all required template placeholder parameters.');
        }
        const sent = await sendMetaLiveMessage({
          channel: 'whatsapp',
          recipientPhone: selectedConv.contactPhone,
          recipientThreadId: selectedConv.externalThreadId,
          mode: 'template',
          templateName: selectedTemplate.name,
          templateLanguage: selectedTemplate.language,
          templateParams: cleanedParams,
        });

        let previewBody = selectedTemplate.bodyText || `[WhatsApp Template: ${selectedTemplate.name}]`;
        cleanedParams.forEach((val, idx) => {
          previewBody = previewBody.replace(new RegExp(`\\{\\{${idx + 1}\\}\\}`, 'g'), val);
        });

        await recordOutboundMetaMessage(uid, selectedConv, {
          externalMessageId: sent.externalMessageId,
          body: previewBody,
          senderName: staffSenderName,
          sentAtIso: sent.sentAtIso,
        });
        setLiveSendNotice(`WhatsApp template "${selectedTemplate.name}" dispatched.`);
        return;
      }

      // Default: CRM Log Only
      if (!replyText.trim()) return;
      await sendManualChatMessage(uid, selectedConv, {
        body: replyText,
        senderName: replyDirection === 'outbound' ? staffSenderName : selectedConv.contactName,
        direction: replyDirection,
      });
      setReplyText('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to process message.');
    } finally {
      setSendingReply(false);
    }
  };

  const handleCopyWebhookUrl = async () => {
    const url =
      metaStatus?.webhookUrl ||
      (typeof window !== 'undefined' ? `${window.location.origin}/api/meta/webhook` : '');
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedWebhookUrl(true);
      window.setTimeout(() => setCopiedWebhookUrl(false), 2000);
    } catch {
      setSimError('Could not copy URL automatically — please select and copy the text box.');
    }
  };

  const handleManualWebhookSync = async () => {
    setSyncingWebhooks(true);
    setSimError(null);
    try {
      const synced = onSyncMetaEventsNow ? await onSyncMetaEventsNow() : 0;
      await onRefreshMetaStatus?.();
      setSimFeedback(
        synced > 0
          ? `Synced ${synced} inbound webhook message${synced === 1 ? '' : 's'} into Inbox.`
          : 'Webhook queue is up to date (0 pending events).'
      );
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Failed to synchronize pending webhooks.');
    } finally {
      setSyncingWebhooks(false);
    }
  };

  const handleSimulateInboundWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simBody.trim()) {
      setSimError('Enter a test message body.');
      return;
    }
    setSimBusy(true);
    setSimError(null);
    setSimFeedback(null);
    try {
      const ev = await simulateInboundMetaWebhook({
        channel: simChannel,
        contactName: simName.trim() || 'Test Customer',
        contactPhone: simChannel === 'whatsapp' ? simPhone.trim() || '+923001234567' : undefined,
        contactHandle: simChannel !== 'whatsapp' ? simHandle.trim() || '@test_customer' : undefined,
        body: simBody.trim(),
      });
      const synced = onSyncMetaEventsNow ? await onSyncMetaEventsNow() : 0;
      await onRefreshMetaStatus?.();
      setSimFeedback(
        `Simulated ${CHANNEL_META[ev.channel].label} inbound webhook queued and synced (${synced} event${synced === 1 ? '' : 's'} committed to Firestore).`
      );
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Failed to run webhook pipeline test.');
    } finally {
      setSimBusy(false);
    }
  };

  const handleOpenNewWhatsAppThread = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewWaBusy(true);
    setNewWaError(null);
    try {
      const convId = await createOrOpenWhatsAppConversation(
        uid,
        {
          contactName: newWaName,
          contactPhone: newWaPhone,
          customerId: newWaCustomerId || undefined,
        },
        conversations,
        customers
      );
      setSelectedConvId(convId);
      setNewWaModalOpen(false);
      setNewWaCustomerId('');
      setNewWaName('');
      setNewWaPhone('');
      setComposerMode('meta_template');
    } catch (err) {
      setNewWaError(err instanceof Error ? err.message : 'Could not start WhatsApp thread.');
    } finally {
      setNewWaBusy(false);
    }
  };

  const handleUpdateStatus = async (status: ConversationStatus) => {
    if (!selectedConv) return;
    setActionError(null);
    try {
      await updateChatConversation(selectedConv.id, { status });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update status.');
    }
  };

  const handleLinkCustomer = async (customerId: string) => {
    if (!selectedConv) return;
    setActionError(null);
    try {
      if (!customerId) {
        await updateChatConversation(selectedConv.id, { customerId: null, customerName: null });
      } else {
        const cust = customers.find((c) => c.id === customerId);
        if (!cust) return;
        await updateChatConversation(selectedConv.id, {
          customerId: cust.id,
          customerName: cust.companyName,
        });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update customer linkage.');
    }
  };

  const handleAssignStaff = async (staffUid: string) => {
    if (!selectedConv) return;
    setActionError(null);
    try {
      if (!staffUid) {
        await updateChatConversation(selectedConv.id, {
          assignedStaffUid: null,
          assignedStaffName: null,
        });
      } else {
        const staff = staffUsers.find((s) => s.uid === staffUid || s.id === staffUid);
        await updateChatConversation(selectedConv.id, {
          assignedStaffUid: staff?.uid || staffUid,
          assignedStaffName: staff?.displayName || 'Staff Member',
        });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not assign staff member.');
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    setDeletingConv(true);
    setDeletingConvId(convId);
    setActionError(null);
    if (selectedConvId === convId) {
      const next = sortedConversations.find((c) => c.id !== convId);
      setSelectedConvId(next ? next.id : '');
    }
    try {
      await deleteChatConversation(convId);
      setConfirmDeleteId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete conversation.');
    } finally {
      setDeletingConvId(null);
      setDeletingConv(false);
    }
  };

  const handleOpenTodoForm = () => {
    if (!selectedConv) return;
    setTodoSavedNotice(null);
    setTodoTitle(`Follow up (${CHANNEL_META[selectedConv.channel].label}): ${selectedConv.contactName}`);
    setTodoDueDate(todayIso());
    setTodoNotes(
      selectedConv.lastMessageText
        ? `Last message: "${selectedConv.lastMessageText.slice(0, 220)}"`
        : ''
    );
    setTodoFormOpen(true);
  };

  const handleSaveFollowUpTodo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConv || !todoTitle.trim()) return;
    setSavingTodo(true);
    setActionError(null);
    try {
      await saveTodoItem(uid, {
        title: todoTitle,
        notes: todoNotes,
        taskType: `${CHANNEL_META[selectedConv.channel].label} Follow-Up`,
        priority: 'High',
        category: 'Client Follow-Up',
        status: 'Pending',
        dueDate: todoDueDate || todayIso(),
        notifyEnabled: true,
        notifyBeforeMinutes: 30,
        linkedCustomerId: linkedCustomer?.id,
        linkedCustomerName: linkedCustomer?.companyName,
        createdByName: actorName,
      });
      setTodoFormOpen(false);
      setTodoSavedNotice('Follow-up To-Do created.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create To-Do task.');
    } finally {
      setSavingTodo(false);
    }
  };

  const openCount = useMemo(
    () => conversations.filter((c) => c.status === 'Open').length,
    [conversations]
  );
  const linkedCount = useMemo(
    () => conversations.filter((c) => Boolean(c.customerId)).length,
    [conversations]
  );
  const totalArchivedMessages = useMemo(
    () => conversations.reduce((sum, c) => sum + (Number(c.messageCount) || 0), 0),
    [conversations]
  );

  return (
    <div className="space-y-4">
      {/* Header Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <MessageSquare className="w-5 h-5 text-slate-800 dark:text-slate-200" />
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 tracking-tight">
              Inbox &amp; Social Import
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            WhatsApp, Facebook Messenger &amp; Instagram DM chat archive · {openCount} open ·{' '}
            {linkedCount} linked to customers ·{' '}
            <span className="tabular-nums font-medium text-slate-700 dark:text-slate-300">
              {totalArchivedMessages.toLocaleString()}
            </span>{' '}
            archived messages
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onSyncMetaEventsNow && (
            <button
              type="button"
              disabled={syncingWebhooks}
              onClick={handleManualWebhookSync}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
              title="Check server buffer for new Meta webhook events"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingWebhooks ? 'animate-spin' : ''}`} />
              Sync Webhooks
              {metaStatus && metaStatus.pendingQueueCount > 0 && (
                <span className="font-mono tabular-nums text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                  ({metaStatus.pendingQueueCount})
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setSimError(null);
              setSimFeedback(null);
              onRefreshMetaStatus?.();
              setSetupModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <Radio
              className={`w-3.5 h-3.5 ${
                readyChannelCount > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-400'
              }`}
            />
            <span>Meta Live Setup</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
              {readyChannelCount}/3
            </span>
          </button>

          {permissions.create && (
            <>
              <button
                type="button"
                onClick={() => {
                  setNewWaError(null);
                  setNewWaModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 text-xs font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-950/70 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                New WhatsApp
              </button>

              <button
                type="button"
                onClick={() => {
                  setImportError(null);
                  setImportResultBanner(null);
                  setImportModalOpen(true);
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                Import Chat History
              </button>
            </>
          )}
        </div>
      </div>

      {actionError && (
        <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 rounded-lg px-4 py-2.5 text-xs flex items-center justify-between gap-2">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-rose-500 hover:text-rose-700 dark:hover:text-rose-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 3-Pane Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-[310px_minmax(0,1fr)_300px] gap-4 items-stretch min-h-[640px]">
        {/* LEFT PANE: Conversations & Channel Filters */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col overflow-hidden max-h-[720px]">
          {/* Channel Filter Bar */}
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="grid grid-cols-4 gap-1 bg-slate-100 dark:bg-slate-950 p-1 rounded-lg">
              {(
                [
                  { id: 'all', label: 'All', count: channelCounts.all },
                  { id: 'whatsapp', label: 'WA', count: channelCounts.whatsapp },
                  { id: 'facebook', label: 'FB', count: channelCounts.facebook },
                  { id: 'instagram', label: 'IG', count: channelCounts.instagram },
                ] as const
              ).map((tab) => {
                const active = channelFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setChannelFilter(tab.id)}
                    className={`px-2 py-1.5 rounded-md text-xs font-medium transition-colors flex items-center justify-center gap-1 ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="text-[10px] font-mono tabular-nums text-slate-400">
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={threadSearch}
                  onChange={(e) => setThreadSearch(e.target.value)}
                  placeholder="Search name, phone, message..."
                  className="w-full pl-8 pr-7 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                />
                {threadSearch && (
                  <button
                    type="button"
                    onClick={() => setThreadSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label="Clear search"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | ConversationStatus)}
                aria-label="Filter by status"
                className="px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
              >
                <option value="all">All Status</option>
                <option value="Open">Open</option>
                <option value="Pending">Pending</option>
                <option value="Resolved">Resolved</option>
              </select>
            </div>
          </div>

          {/* Conversation List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
            {filteredConversations.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <MessageCircle className="w-7 h-7 text-slate-300 dark:text-slate-700 mx-auto" />
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {conversations.length === 0
                    ? 'No conversations imported yet'
                    : 'No conversations match your filter'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {conversations.length === 0
                    ? 'Use Import Chat History to upload WhatsApp .txt, CSV, or Meta JSON exports.'
                    : 'Try clearing the search query or switching channel tabs.'}
                </p>
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isSelected = conv.id === selectedConvId;
                const ch = CHANNEL_META[conv.channel];
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => {
                      setSelectedConvId(conv.id);
                      setConfirmDeleteId(null);
                      setTodoFormOpen(false);
                    }}
                    className={`w-full text-left px-3.5 py-3 transition-colors flex items-start gap-2.5 ${
                      isSelected
                        ? 'bg-slate-100 dark:bg-slate-800/80'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <span
                      className={`mt-0.5 shrink-0 w-7 h-7 rounded-md border text-[10px] font-bold font-mono flex items-center justify-center ${ch.iconBg}`}
                    >
                      {ch.short}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {conv.contactName}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                          {formatShortTimestamp(conv.lastMessageAt)}
                        </span>
                      </div>

                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {conv.customerName ? (
                          <span className="text-slate-700 dark:text-slate-300 font-medium">
                            {conv.customerName}
                          </span>
                        ) : (
                          conv.contactPhone || conv.contactHandle || ch.label
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-1">
                        <p className="text-xs text-slate-600 dark:text-slate-400 truncate">
                          {conv.lastMessageText}
                        </p>
                        {conv.unreadCount > 0 && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[10px] font-mono tabular-nums font-semibold">
                            {conv.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* CENTER PANE: Message Stream & CRM Reply Log */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col overflow-hidden max-h-[720px]">
          {!selectedConv ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-3">
              <MessageSquare className="w-10 h-10 text-slate-300 dark:text-slate-700" />
              <div className="space-y-1 max-w-sm">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Select or Import a Conversation
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Choose a thread from the left panel or import exported WhatsApp, Messenger, or Instagram chat history.
                </p>
              </div>
              {permissions.create && (
                <button
                  type="button"
                  onClick={() => setImportModalOpen(true)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import Chat History
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {selectedConv.contactName}
                    </h3>
                    <span className={`text-[11px] font-medium ${CHANNEL_META[selectedConv.channel].textClass}`}>
                      {CHANNEL_META[selectedConv.channel].label}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {[
                      selectedConv.contactPhone || selectedConv.contactHandle,
                      `${messages.length || selectedConv.messageCount} messages`,
                      selectedConv.importSource ? `Source: ${selectedConv.importSource}` : undefined,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowMessageSearch((v) => !v)}
                    className={`p-1.5 rounded-md border text-xs transition-colors ${
                      showMessageSearch
                        ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                    title="Search within conversation"
                  >
                    <Search className="w-3.5 h-3.5" />
                  </button>

                  {permissions.edit ? (
                    <select
                      value={selectedConv.status}
                      onChange={(e) => handleUpdateStatus(e.target.value as ConversationStatus)}
                      aria-label="Conversation status"
                      className="px-2.5 py-1 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                    >
                      <option value="Open">Open</option>
                      <option value="Pending">Pending</option>
                      <option value="Resolved">Resolved</option>
                    </select>
                  ) : (
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {selectedConv.status}
                    </span>
                  )}

                  {permissions.delete && (
                    confirmDeleteId === selectedConv.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={deletingConv}
                          onClick={() => handleDeleteConversation(selectedConv.id)}
                          className="px-2 py-1 rounded text-[11px] font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          {deletingConv ? 'Deleting...' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(selectedConv.id)}
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400"
                        title="Delete conversation and messages"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* Optional In-Thread Search Bar */}
              {showMessageSearch && (
                <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center gap-2">
                  <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={messageSearch}
                    onChange={(e) => setMessageSearch(e.target.value)}
                    placeholder="Filter messages in this conversation..."
                    className="flex-1 bg-transparent text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                  />
                  {messageSearch && (
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {filteredMessages.length} matches
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMessageSearch('');
                      setShowMessageSearch(false);
                    }}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Message Timeline */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/70 dark:bg-slate-950/60">
                {loadingMessages ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    Loading archived messages...
                  </div>
                ) : filteredMessages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    {messageSearch
                      ? 'No messages match your search query.'
                      : 'No messages found in this thread.'}
                  </div>
                ) : (
                  filteredMessages.map((msg, idx) => {
                    const prev = idx > 0 ? filteredMessages[idx - 1] : null;
                    const showDateDivider =
                      !prev || prev.sentAtIso.slice(0, 10) !== msg.sentAtIso.slice(0, 10);
                    const isOutbound = msg.direction === 'outbound';

                    return (
                      <React.Fragment key={msg.id}>
                        {showDateDivider && (
                          <div className="flex items-center justify-center py-1">
                            <span className="px-2.5 py-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md tabular-nums">
                              {formatDayHeading(msg.sentAtIso)}
                            </span>
                          </div>
                        )}

                        <div className={`flex ${isOutbound ? 'justify-end' : 'justify-start'}`}>
                          <div
                            className={`max-w-[82%] rounded-lg px-3.5 py-2.5 border ${
                              isOutbound
                                ? 'bg-slate-900 text-white border-slate-800 dark:bg-slate-800 dark:border-slate-700'
                                : 'bg-white text-slate-900 border-slate-200 dark:bg-slate-900 dark:text-slate-100 dark:border-slate-800'
                            }`}
                          >
                            <div
                              className={`flex items-center justify-between gap-3 text-[11px] mb-1 ${
                                isOutbound ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <span className="font-medium truncate">{msg.senderName}</span>
                              <span className="font-mono tabular-nums shrink-0">
                                {formatMessageTime(msg.sentAtIso)} · {sourceLabel(msg.source)}
                              </span>
                            </div>
                            <p className="text-xs leading-relaxed whitespace-pre-wrap break-words">
                              {msg.body}
                            </p>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
                <div ref={threadEndRef} />
              </div>

              {/* Message Composer */}
              {(permissions.create || permissions.edit) && (
                <form
                  onSubmit={handleSendReply}
                  className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5"
                >
                  {/* Delivery Mode Switcher & 24h Meta Customer Service Window Indicator */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActionError(null);
                          setLiveSendNotice(null);
                          setComposerMode('meta_text');
                        }}
                        className={`px-2.5 py-1 rounded border font-medium transition-colors ${
                          composerMode === 'meta_text'
                            ? 'bg-emerald-700 text-white border-emerald-700 dark:bg-emerald-600 dark:border-emerald-600'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        Send via Meta API
                      </button>

                      {selectedConv.channel === 'whatsapp' && (
                        <button
                          type="button"
                          onClick={() => {
                            setActionError(null);
                            setLiveSendNotice(null);
                            setComposerMode('meta_template');
                          }}
                          className={`px-2.5 py-1 rounded border font-medium transition-colors ${
                            composerMode === 'meta_template'
                              ? 'bg-emerald-700 text-white border-emerald-700 dark:bg-emerald-600 dark:border-emerald-600'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          WhatsApp Template
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setActionError(null);
                          setLiveSendNotice(null);
                          setComposerMode('crm_log');
                        }}
                        className={`px-2.5 py-1 rounded border font-medium transition-colors ${
                          composerMode === 'crm_log'
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        CRM Log Only
                      </button>
                    </div>

                    <div
                      className={`inline-flex items-center gap-1.5 font-medium tabular-nums ${
                        serviceWindow.isOpen
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      <Clock className="w-3 h-3 shrink-0" />
                      {serviceWindow.isOpen ? (
                        <span>
                          24h Window Open ({serviceWindow.remainingHours}h {serviceWindow.remainingMinutes}m left)
                        </span>
                      ) : (
                        <span>
                          {serviceWindow.hasInbound
                            ? '24h Window Expired · Use WhatsApp Template'
                            : 'No Inbound Webhook · Template / CRM Log'}
                        </span>
                      )}
                    </div>
                  </div>

                  {liveSendNotice && (
                    <div className="px-2.5 py-1.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-[11px] flex items-center justify-between gap-2">
                      <span>{liveSendNotice}</span>
                      <button
                        type="button"
                        onClick={() => setLiveSendNotice(null)}
                        className="text-emerald-600 hover:text-emerald-800 dark:text-emerald-300"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {composerMode === 'crm_log' && (
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="text-slate-500 dark:text-slate-400">Log entry as:</span>
                      <button
                        type="button"
                        onClick={() => setReplyDirection('outbound')}
                        className={`px-2 py-0.5 rounded border font-medium ${
                          replyDirection === 'outbound'
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Outbound Staff Reply
                      </button>
                      <button
                        type="button"
                        onClick={() => setReplyDirection('inbound')}
                        className={`px-2 py-0.5 rounded border font-medium ${
                          replyDirection === 'inbound'
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Inbound Customer Note
                      </button>
                    </div>
                  )}

                  {composerMode === 'meta_template' ? (
                    <div className="space-y-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          Approved WhatsApp Business Templates
                        </span>
                        <button
                          type="button"
                          disabled={loadingTemplates}
                          onClick={loadWhatsAppTemplates}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3 h-3 ${loadingTemplates ? 'animate-spin' : ''}`} />
                          Refresh
                        </button>
                      </div>

                      {templatesError && (
                        <div className="text-[11px] text-rose-700 dark:text-rose-300">
                          {templatesError}
                        </div>
                      )}

                      {!templatesConfigured && templatesLoaded ? (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Configure <code className="font-mono">META_ACCESS_TOKEN</code> and{' '}
                          <code className="font-mono">META_WABA_ID</code> on the server to load approved templates.
                        </div>
                      ) : waTemplates.length === 0 ? (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {loadingTemplates
                            ? 'Loading approved WhatsApp templates...'
                            : 'No approved templates returned for this WhatsApp Business Account.'}
                        </div>
                      ) : (
                        <>
                          <select
                            value={selectedTemplateName}
                            onChange={(e) => setSelectedTemplateName(e.target.value)}
                            aria-label="WhatsApp template"
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          >
                            {waTemplates.map((tpl) => (
                              <option key={tpl.id} value={tpl.name}>
                                {tpl.name} ({tpl.language} · {tpl.category})
                              </option>
                            ))}
                          </select>

                          {selectedTemplate?.bodyText && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded p-2 whitespace-pre-wrap">
                              {selectedTemplate.bodyText}
                            </p>
                          )}

                          {templateParams.length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {templateParams.map((val, idx) => (
                                <input
                                  key={idx}
                                  type="text"
                                  value={val}
                                  onChange={(e) => {
                                    const next = [...templateParams];
                                    next[idx] = e.target.value;
                                    setTemplateParams(next);
                                  }}
                                  placeholder={`Parameter {{${idx + 1}}}`}
                                  className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                                />
                              ))}
                            </div>
                          )}

                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={sendingReply || !selectedTemplate}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 dark:bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50"
                            >
                              <Send className="w-3.5 h-3.5" />
                              {sendingReply ? 'Sending...' : 'Send Template'}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-end gap-2">
                      <textarea
                        rows={2}
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                            e.preventDefault();
                            handleSendReply(e);
                          }
                        }}
                        placeholder={
                          composerMode === 'meta_text'
                            ? `Send live ${CHANNEL_META[selectedConv.channel].label} reply via Meta Cloud API (Ctrl+Enter)...`
                            : 'Log a CRM message or note into this thread (Ctrl+Enter to save)...'
                        }
                        className="flex-1 px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900/10 resize-none"
                      />
                      <button
                        type="submit"
                        disabled={
                          sendingReply ||
                          !replyText.trim() ||
                          (composerMode === 'meta_text' && !selectedChannelLiveReady)
                        }
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold disabled:opacity-50 ${
                          composerMode === 'meta_text'
                            ? 'bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-600 dark:hover:bg-emerald-700'
                            : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200'
                        }`}
                      >
                        <Send className="w-3.5 h-3.5" />
                        {sendingReply
                          ? composerMode === 'meta_text'
                            ? 'Sending...'
                            : 'Saving...'
                          : composerMode === 'meta_text'
                          ? 'Send Live'
                          : 'Save'}
                      </button>
                    </div>
                  )}

                  <p className="text-[11px] text-slate-400 dark:text-slate-500">
                    {composerMode === 'meta_text'
                      ? selectedChannelLiveReady
                        ? `Connected to Meta ${metaStatus?.graphVersion || 'v21.0'} · Replies send directly to customer and archive to Firestore.`
                        : `${CHANNEL_META[selectedConv.channel].label} server credentials not yet set — open Meta Live Setup or use CRM Log Only.`
                      : composerMode === 'meta_template'
                      ? 'Approved WhatsApp templates can re-open conversations outside the 24-hour customer service window.'
                      : 'CRM Log Only records internal staff notes or manually logged messages inside PowerSoft360-CRM.'}
                  </p>
                </form>
              )}
            </>
          )}
        </section>

        {/* RIGHT PANE: Customer Context, Linking & Quick ERP Actions */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-col gap-4 overflow-y-auto max-h-[720px]">
          {!selectedConv ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 text-center py-8">
              Customer details and CRM quick actions appear here when a thread is active.
            </div>
          ) : (
            <>
              {/* Customer Account Linkage */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Customer Ledger Link
                  </h4>
                  {linkedCustomer && permissions.edit && (
                    <button
                      type="button"
                      onClick={() => handleLinkCustomer('')}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-rose-600 dark:hover:text-rose-400"
                    >
                      <Unlink className="w-3 h-3" />
                      Unlink
                    </button>
                  )}
                </div>

                {permissions.edit && (
                  <select
                    value={selectedConv.customerId || ''}
                    onChange={(e) => handleLinkCustomer(e.target.value)}
                    aria-label="Link customer account"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100"
                  >
                    <option value="">-- Select Customer to Link --</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.companyName} ({c.mobile || c.code})
                      </option>
                    ))}
                  </select>
                )}

                {linkedCustomer ? (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2.5 bg-slate-50/70 dark:bg-slate-950/60">
                    {linkedCustomer.status === 'Blacklisted' && (
                      <div className="p-2.5 rounded-md bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-[11px] space-y-1">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>Customer Blacklisted</span>
                        </div>
                        {linkedCustomer.blacklistReason && (
                          <p className="leading-snug">{linkedCustomer.blacklistReason}</p>
                        )}
                      </div>
                    )}

                    <div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {linkedCustomer.companyName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {linkedCustomer.code || 'Customer'} · {linkedCustomer.status} ·{' '}
                        {linkedCustomer.loyaltyTier}
                      </div>
                    </div>

                    <dl className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px]">
                      <div>
                        <dt className="text-slate-400">Contact</dt>
                        <dd className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {linkedCustomer.contactPerson}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Mobile</dt>
                        <dd className="font-mono text-slate-800 dark:text-slate-200 truncate">
                          {linkedCustomer.mobile}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Ledger Balance</dt>
                        <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {formatCurrency(linkedCustomer.balance ?? 0)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Unpaid Invoices</dt>
                        <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {linkedCustomerInvoices.openCount} ({formatCurrency(linkedCustomerInvoices.unpaidTotal)})
                        </dd>
                      </div>
                    </dl>
                  </div>
                ) : (
                  <div className="border border-dashed border-slate-200 dark:border-slate-800 rounded-lg p-3 text-[11px] text-slate-500 dark:text-slate-400 flex items-start gap-2">
                    <Link2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    <span>
                      Not yet linked to a Chart of Accounts Customer. Select one above to view receivable balance and invoice status.
                    </span>
                  </div>
                )}
              </div>

              {/* Staff Assignment */}
              <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <UserCheck className="w-3.5 h-3.5" />
                  Assigned Staff
                </label>
                {permissions.edit ? (
                  <select
                    value={selectedConv.assignedStaffUid || ''}
                    onChange={(e) => handleAssignStaff(e.target.value)}
                    aria-label="Assign staff member"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100"
                  >
                    <option value="">Unassigned</option>
                    {staffUsers
                      .filter((s) => s.status === 'active')
                      .map((s) => (
                        <option key={s.id} value={s.uid}>
                          {s.displayName} ({s.roleName})
                        </option>
                      ))}
                  </select>
                ) : (
                  <div className="text-xs text-slate-700 dark:text-slate-300">
                    {selectedConv.assignedStaffName || 'Unassigned'}
                  </div>
                )}
              </div>

              {/* Quick Actions */}
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  ERP Quick Actions
                </h4>

                {todoSavedNotice && (
                  <div className="p-2 rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-[11px] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{todoSavedNotice}</span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={handleOpenTodoForm}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <span className="inline-flex items-center gap-2">
                      <ListTodo className="w-3.5 h-3.5 text-slate-500" />
                      Create Follow-Up To-Do
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigateModule('invoicing')}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <span className="inline-flex items-center gap-2">
                      <FileText className="w-3.5 h-3.5 text-slate-500" />
                      Open Service Invoices
                    </span>
                    <ExternalLink className="w-3 h-3 text-slate-400" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigateModule('accounting')}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <span className="inline-flex items-center gap-2">
                      <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
                      Open Customer Ledger
                    </span>
                    <ExternalLink className="w-3 h-3 text-slate-400" />
                  </button>
                </div>

                {todoFormOpen && (
                  <form
                    onSubmit={handleSaveFollowUpTodo}
                    className="mt-2 p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                        New Follow-Up Task
                      </span>
                      <button
                        type="button"
                        onClick={() => setTodoFormOpen(false)}
                        className="text-slate-400 hover:text-slate-600"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      required
                      value={todoTitle}
                      onChange={(e) => setTodoTitle(e.target.value)}
                      placeholder="Follow-up title"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="date"
                      required
                      value={todoDueDate}
                      onChange={(e) => setTodoDueDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                    <textarea
                      rows={2}
                      value={todoNotes}
                      onChange={(e) => setTodoNotes(e.target.value)}
                      placeholder="Context notes..."
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 resize-none"
                    />
                    <button
                      type="submit"
                      disabled={savingTodo}
                      className="w-full py-1.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold disabled:opacity-50"
                    >
                      {savingTodo ? 'Saving...' : 'Save To-Do Task'}
                    </button>
                  </form>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* IMPORT CHAT HISTORY MODAL */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Import WhatsApp &amp; Social Chat History
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Supports WhatsApp Export Chat (.txt), bulk CSV logs (.csv), and Meta/Instagram/Messenger JSON exports (.json).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Close import modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {importError && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
                  {importError}
                </div>
              )}

              {importResultBanner && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3">
                  <span>{importResultBanner}</span>
                  <button
                    type="button"
                    onClick={() => setImportModalOpen(false)}
                    className="px-2.5 py-1 rounded bg-emerald-700 text-white text-[11px] font-semibold shrink-0"
                  >
                    View Inbox
                  </button>
                </div>
              )}

              {/* Channel Selector + File Upload */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Default Channel
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'whatsapp', label: 'WhatsApp' },
                        { id: 'facebook', label: 'Facebook' },
                        { id: 'instagram', label: 'Instagram' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setImportChannel(opt.id)}
                        className={`py-2 px-2 rounded-md border text-xs font-medium transition-colors flex items-center justify-center gap-1 ${
                          importChannel === opt.id
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {opt.id === 'instagram' && <Instagram className="w-3.5 h-3.5" />}
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Upload Export File (.txt, .csv, .json)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".txt,.csv,.json,text/plain,text/csv,application/json"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 truncate"
                    >
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{importFileName || 'Choose .txt / .csv / .json file'}</span>
                    </button>
                    {importRawText && (
                      <button
                        type="button"
                        onClick={() => {
                          setImportRawText('');
                          setImportFileName('');
                          setImportResultBanner(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        className="px-2.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Matching & Overrides */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Business Sender Names (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={businessSenderInput}
                    onChange={(e) => setBusinessSenderInput(e.target.value)}
                    placeholder="PowerSoft360, Support"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Contact Name Override (Optional)
                  </label>
                  <input
                    type="text"
                    value={overrideContactName}
                    onChange={(e) => setOverrideContactName(e.target.value)}
                    placeholder="Auto-detected if blank"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Contact Phone Override (Optional)
                  </label>
                  <input
                    type="text"
                    value={overrideContactPhone}
                    onChange={(e) => setOverrideContactPhone(e.target.value)}
                    placeholder="+92 300 ..."
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Paste Area */}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Or Paste Chat History Text / CSV / JSON
                </label>
                <textarea
                  rows={6}
                  value={importRawText}
                  onChange={(e) => {
                    setImportRawText(e.target.value);
                    setImportResultBanner(null);
                  }}
                  placeholder={
                    'WhatsApp example:\n25/11/2026, 2:15 pm - Ali Raza: Please share latest invoice PDF.\n25/11/2026, 2:18 pm - PowerSoft360: Sent to your billing email.'
                  }
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                />
              </div>

              {/* Live Parse Preview */}
              {importParsePreview && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 bg-slate-50 dark:bg-slate-950 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Parse Preview · Format: {importParsePreview.formatDetected.toUpperCase()}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500">
                      {importParsePreview.conversations.length} conversation(s) ·{' '}
                      {importParsePreview.conversations.reduce((s, c) => s + c.messages.length, 0)}{' '}
                      message(s)
                      {importParsePreview.skippedSystemCount > 0
                        ? ` · ${importParsePreview.skippedSystemCount} system lines skipped`
                        : ''}
                    </span>
                  </div>

                  {importParsePreview.warnings.length > 0 && (
                    <div className="text-[11px] text-amber-700 dark:text-amber-300">
                      {importParsePreview.warnings.join(' ')}
                    </div>
                  )}

                  {importParsePreview.conversations.slice(0, 5).map((conv) => (
                    <div
                      key={conv.externalThreadId}
                      className="border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900 p-2.5 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {conv.contactName}
                          {conv.contactPhone ? ` (${conv.contactPhone})` : ''}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {conv.matchedCustomerName
                            ? `Auto-matched Customer: ${conv.matchedCustomerName}`
                            : 'No auto-matched Customer (can link manually after import)'}
                        </span>
                      </div>
                      <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                        {conv.messages.slice(0, 3).map((m) => (
                          <div key={m.externalMessageId} className="truncate">
                            <span className="font-mono text-slate-400">
                              [{m.direction === 'outbound' ? 'OUT' : 'IN'}]
                            </span>{' '}
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {m.senderName}:
                            </span>{' '}
                            {m.body}
                          </div>
                        ))}
                        {conv.messages.length > 3 && (
                          <div className="text-[10px] text-slate-400 font-mono">
                            + {conv.messages.length - 3} more message(s)
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Close
              </button>
              <button
                type="button"
                disabled={
                  importing ||
                  !importParsePreview ||
                  importParsePreview.conversations.length === 0
                }
                onClick={handleConfirmImport}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                {importing ? 'Importing to Firestore...' : 'Import to Firestore'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* META LIVE SETUP & WEBHOOK TEST MODAL */}
      {setupModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Meta Cloud API &amp; Live Webhook Integration
                  </h3>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Configure your Meta Developer Portal webhook and verify live channel readiness for WhatsApp, Messenger, and Instagram DM.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSetupModalOpen(false)}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Close Meta setup modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {/* Webhook Callback URL */}
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Meta Webhook Callback URL
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    Graph {metaStatus?.graphVersion || 'v21.0'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={
                      metaStatus?.webhookUrl ||
                      (typeof window !== 'undefined'
                        ? `${window.location.origin}/api/meta/webhook`
                        : '/api/meta/webhook')
                    }
                    className="flex-1 px-3 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                  />
                  <button
                    type="button"
                    onClick={handleCopyWebhookUrl}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {copiedWebhookUrl ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy URL</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Set this URL in your Meta App Dashboard (WhatsApp &gt; Configuration, Messenger &amp; Instagram &gt; Webhooks) using the exact Verify Token configured in server secrets (<code className="font-mono">META_WEBHOOK_VERIFY_TOKEN</code>).
                </p>
                {(metaStatus?.webhookUrl || (typeof window !== 'undefined' ? window.location.origin : '')).includes('ais-dev-') && (
                  <div className="p-2.5 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed">
                    <strong>Private Preview URL Notice:</strong> <code className="font-mono">ais-dev-...</code> requires Google login, so Meta&apos;s servers cannot push inbound WhatsApp messages or delivery failures here. Outbound <strong>WhatsApp Template</strong> sends still work from preview—for live inbound webhooks, deploy to a public Published URL or custom subdomain (or set <code className="font-mono">APP_URL</code>).
                  </div>
                )}
              </div>

              {metaStatus?.lastDeliveryError && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-[11px] text-rose-800 dark:text-rose-200 space-y-1">
                  <div className="font-semibold flex items-center justify-between gap-2">
                    <span>
                      Latest Meta Delivery Failure
                      {metaStatus.lastDeliveryError.code ? ` (#${metaStatus.lastDeliveryError.code})` : ''}
                    </span>
                    <span className="font-mono text-[10px]">
                      {metaStatus.lastDeliveryError.recipient} · {formatShortTimestamp(metaStatus.lastDeliveryError.atIso)}
                    </span>
                  </div>
                  <p>{metaStatus.lastDeliveryError.message}</p>
                </div>
              )}

              {/* Channel & Security Readiness Matrix */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Server Environment Readiness
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    Secrets are stored strictly on server environment variables
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {[
                    {
                      title: 'Webhook Verification & Signature',
                      ready: Boolean(metaStatus?.webhookVerifyTokenSet && metaStatus?.appSecretSet),
                      vars: 'META_WEBHOOK_VERIFY_TOKEN · META_APP_SECRET',
                      detail:
                        metaStatus?.webhookVerifyTokenSet && metaStatus?.appSecretSet
                          ? 'Verify handshake & HMAC-SHA256 verification active'
                          : 'Set both variables in server Secrets to accept Meta webhooks',
                    },
                    {
                      title: 'WhatsApp Cloud API',
                      ready: Boolean(metaStatus?.whatsappReady),
                      vars: 'META_ACCESS_TOKEN · META_WA_PHONE_NUMBER_ID · META_WABA_ID',
                      detail: metaStatus?.whatsappReady
                        ? metaStatus?.wabaTemplatesReady
                          ? 'Text & approved WABA templates ready'
                          : 'Text replies ready (add META_WABA_ID for templates)'
                        : 'Pending WhatsApp Cloud credentials',
                    },
                    {
                      title: 'Facebook Messenger',
                      ready: Boolean(metaStatus?.messengerReady),
                      vars: 'META_PAGE_ACCESS_TOKEN · META_PAGE_ID',
                      detail: metaStatus?.messengerReady
                        ? 'Page Messaging webhook & outbound replies ready'
                        : 'Pending Facebook Page token & Page ID',
                    },
                    {
                      title: 'Instagram Direct Messages',
                      ready: Boolean(metaStatus?.instagramReady),
                      vars: 'META_PAGE_ACCESS_TOKEN · META_IG_ACCOUNT_ID',
                      detail: metaStatus?.instagramReady
                        ? 'Instagram DM webhook & outbound replies ready'
                        : 'Pending IG Professional Account ID & token',
                    },
                  ].map((item) => (
                    <div
                      key={item.title}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {item.title}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            item.ready
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {item.ready ? 'Configured' : 'Needs Setup'}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {item.vars}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        {item.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Queue & Sync Telemetry Summary */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                  <span>
                    Pending Buffer:{' '}
                    <strong className="font-mono text-slate-900 dark:text-slate-100">
                      {metaStatus?.pendingQueueCount ?? 0}
                    </strong>
                  </span>
                  <span>·</span>
                  <span>
                    Last Real Meta Webhook:{' '}
                    <strong className="font-mono text-slate-900 dark:text-slate-100">
                      {metaStatus?.lastRealWebhookAtIso
                        ? formatShortTimestamp(metaStatus.lastRealWebhookAtIso)
                        : 'None yet'}
                    </strong>
                  </span>
                  <span>·</span>
                  <span>
                    Last Queue Activity:{' '}
                    <strong className="font-mono text-slate-900 dark:text-slate-100">
                      {metaStatus?.lastWebhookAtIso
                        ? formatShortTimestamp(metaStatus.lastWebhookAtIso)
                        : 'None yet'}
                    </strong>
                  </span>
                </div>

                {onSyncMetaEventsNow && (
                  <button
                    type="button"
                    disabled={syncingWebhooks}
                    onClick={handleManualWebhookSync}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${syncingWebhooks ? 'animate-spin' : ''}`} />
                    {syncingWebhooks ? 'Syncing...' : 'Sync Pending Webhooks Now'}
                  </button>
                )}
              </div>

              {/* Test Inbound Webhook Pipeline */}
              <form
                onSubmit={handleSimulateInboundWebhook}
                className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
              >
                <div>
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Test Inbound Webhook Pipeline
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Simulates a verified Meta webhook event through the backend buffer into Firestore with automatic Customer auto-matching.
                  </p>
                </div>

                {simError && (
                  <div className="p-2.5 rounded-md bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-[11px] text-rose-700 dark:text-rose-300">
                    {simError}
                  </div>
                )}

                {simFeedback && (
                  <div className="p-2.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-700 dark:text-emerald-300">
                    {simFeedback}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Channel
                    </label>
                    <select
                      value={simChannel}
                      onChange={(e) => setSimChannel(e.target.value as ChatChannel)}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="whatsapp">WhatsApp</option>
                      <option value="facebook">Facebook Messenger</option>
                      <option value="instagram">Instagram DM</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Sender Name
                    </label>
                    <input
                      type="text"
                      value={simName}
                      onChange={(e) => setSimName(e.target.value)}
                      placeholder="Ali Raza"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {simChannel === 'whatsapp' ? 'Phone (E.164)' : 'Social Handle'}
                    </label>
                    {simChannel === 'whatsapp' ? (
                      <input
                        type="text"
                        value={simPhone}
                        onChange={(e) => setSimPhone(e.target.value)}
                        placeholder="+923001234567"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    ) : (
                      <input
                        type="text"
                        value={simHandle}
                        onChange={(e) => setSimHandle(e.target.value)}
                        placeholder="@customer_handle"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    )}
                  </div>
                </div>

                <div className="flex items-end gap-2">
                  <input
                    type="text"
                    value={simBody}
                    onChange={(e) => setSimBody(e.target.value)}
                    placeholder="Test inbound customer message..."
                    className="flex-1 px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={simBusy || !simBody.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {simBusy ? 'Running Test...' : 'Send Test Webhook'}
                  </button>
                </div>
              </form>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end bg-slate-50 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setSetupModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* NEW WHATSAPP THREAD MODAL */}
      {newWaModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleOpenNewWhatsAppThread}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Start Live WhatsApp Conversation
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setNewWaModalOpen(false)}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Close new WhatsApp dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Opens a WhatsApp thread in Template mode so you can initiate delivery via an approved template (e.g. <code className="font-mono">hello_world</code>). If using Meta&apos;s Sandbox Test Number, add the recipient under <strong>API Setup → To</strong> first.
              </p>

              {newWaError && (
                <div className="p-2.5 rounded-md bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-[11px] text-rose-700 dark:text-rose-300">
                  {newWaError}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Prefill from CRM Customer (optional)
                </label>
                <select
                  value={newWaCustomerId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setNewWaCustomerId(id);
                    const c = customers.find((item) => item.id === id);
                    if (c) {
                      setNewWaName(c.contactPerson || c.companyName);
                      if (c.mobile) setNewWaPhone(c.mobile);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="">-- Enter manually or select customer --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.companyName} {c.mobile ? `(${c.mobile})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Contact Name
                </label>
                <input
                  type="text"
                  value={newWaName}
                  onChange={(e) => setNewWaName(e.target.value)}
                  placeholder="Mahmood Ahmad"
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  WhatsApp Phone Number (with country code)
                </label>
                <input
                  type="text"
                  required
                  value={newWaPhone}
                  onChange={(e) => setNewWaPhone(e.target.value)}
                  placeholder="+923048875272"
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setNewWaModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={newWaBusy || !newWaPhone.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold disabled:opacity-50"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                {newWaBusy ? 'Opening...' : 'Open Thread'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
