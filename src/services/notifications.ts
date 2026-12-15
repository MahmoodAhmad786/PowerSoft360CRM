import {
  Invoice,
  NotificationPrefs,
  TodoItem,
  computeTodoNotifyAtIso,
  todayIso,
} from '../types/cms';

const PREFS_KEY = 'axiomledger_notif_prefs_v1';

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  browserPushEnabled: false,
  soundEnabled: true,
  invoiceUpcomingDays: 3,
  dismissedInvoiceDateMap: {},
};

export function loadNotificationPrefs(): NotificationPrefs {
  if (typeof window === 'undefined') return DEFAULT_NOTIFICATION_PREFS;
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_PREFS;
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    return {
      browserPushEnabled: Boolean(parsed.browserPushEnabled),
      soundEnabled: parsed.soundEnabled !== false,
      invoiceUpcomingDays: Math.min(30, Math.max(0, Number(parsed.invoiceUpcomingDays ?? 3))),
      dismissedInvoiceDateMap:
        parsed.dismissedInvoiceDateMap && typeof parsed.dismissedInvoiceDateMap === 'object'
          ? parsed.dismissedInvoiceDateMap
          : {},
    };
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

export function saveNotificationPrefs(prefs: NotificationPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  try {
    return window.Notification.permission;
  } catch {
    return 'unsupported';
  }
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  try {
    return await window.Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export function dispatchBrowserNotification(title: string, body: string, tag?: string): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  try {
    if (window.Notification.permission !== 'granted') return false;
    new window.Notification(title, {
      body,
      tag,
    });
    return true;
  } catch {
    return false;
  }
}

export function playAlertChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(659.25, now);
    osc1.frequency.setValueAtTime(880, now + 0.11);

    gain1.gain.setValueAtTime(0.001, now);
    gain1.gain.exponentialRampToValueAtTime(0.08, now + 0.03);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.34);
    osc1.onended = () => {
      ctx.close().catch(() => {});
    };
  } catch {
    // Audio playback may be blocked prior to user gesture
  }
}

export type InvoiceDueBucket = 'overdue' | 'due_today' | 'upcoming';

export interface InvoiceDueAlert {
  invoice: Invoice;
  bucket: InvoiceDueBucket;
  daysDelta: number; // negative = overdue days, 0 = due today, positive = days until due
  label: string;
  isDismissedToday: boolean;
}

function diffDaysYmd(targetYmd: string, baseYmd: string): number {
  const a = new Date(`${targetYmd}T00:00:00`);
  const b = new Date(`${baseYmd}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return Math.round((a.getTime() - b.getTime()) / 86400000);
}

export function computeInvoiceDueAlerts(
  invoices: Invoice[],
  prefs: NotificationPrefs,
  nowDate = new Date()
): InvoiceDueAlert[] {
  const today = nowDate.toISOString().slice(0, 10) || todayIso();
  const upcomingWindow = Math.max(0, prefs.invoiceUpcomingDays);
  const alerts: InvoiceDueAlert[] = [];

  for (const inv of invoices) {
    if (inv.status === 'Draft' || inv.status === 'Paid' || inv.balanceDue <= 0) continue;
    if (!inv.dueDate) continue;

    const delta = diffDaysYmd(inv.dueDate, today);
    let bucket: InvoiceDueBucket | null = null;
    let label = '';

    if (delta < 0 || inv.status === 'Overdue') {
      bucket = 'overdue';
      const overdueDays = Math.abs(delta);
      label = overdueDays > 0 ? `Overdue by ${overdueDays} day${overdueDays === 1 ? '' : 's'}` : 'Overdue';
    } else if (delta === 0) {
      bucket = 'due_today';
      label = 'Due Today';
    } else if (delta <= upcomingWindow) {
      bucket = 'upcoming';
      label = `Due in ${delta} day${delta === 1 ? '' : 's'}`;
    }

    if (!bucket) continue;
    const isDismissedToday = prefs.dismissedInvoiceDateMap[inv.id] === today;
    alerts.push({
      invoice: inv,
      bucket,
      daysDelta: delta,
      label,
      isDismissedToday,
    });
  }

  return alerts.sort((a, b) => a.daysDelta - b.daysDelta);
}

export interface TodoDueAlert {
  todo: TodoItem;
  triggerIso: string;
  isOverdue: boolean;
  isDueToday: boolean;
  alreadyAcknowledged: boolean;
}

export function getEffectiveTodoTriggerIso(todo: TodoItem): string | undefined {
  if (!todo.notifyEnabled) return undefined;
  return todo.notifyAtIso || computeTodoNotifyAtIso(todo.dueDate, todo.dueTime, todo.notifyBeforeMinutes);
}

export function computeTriggeredTodoAlerts(
  todos: TodoItem[],
  nowDate = new Date()
): TodoDueAlert[] {
  const nowMs = nowDate.getTime();
  const today = nowDate.toISOString().slice(0, 10);
  const items: TodoDueAlert[] = [];

  for (const todo of todos) {
    if (todo.status === 'Completed' || !todo.notifyEnabled) continue;

    if (todo.snoozedUntilIso) {
      const snoozeMs = Date.parse(todo.snoozedUntilIso);
      if (!Number.isNaN(snoozeMs) && snoozeMs > nowMs) {
        continue;
      }
    }

    const triggerIso = getEffectiveTodoTriggerIso(todo);
    if (!triggerIso) continue;
    const triggerMs = Date.parse(triggerIso);
    if (Number.isNaN(triggerMs) || triggerMs > nowMs) continue;

    items.push({
      todo,
      triggerIso,
      isOverdue: todo.dueDate < today,
      isDueToday: todo.dueDate === today,
      alreadyAcknowledged: Boolean(todo.notifiedAt),
    });
  }

  return items.sort((a, b) => {
    if (a.todo.dueDate !== b.todo.dueDate) return a.todo.dueDate.localeCompare(b.todo.dueDate);
    return (a.todo.dueTime || '23:59').localeCompare(b.todo.dueTime || '23:59');
  });
}
