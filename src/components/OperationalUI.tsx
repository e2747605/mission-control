'use client';

import type { ReactNode } from 'react';
import clsx from 'clsx';
import {
  Bot,
  ChevronDown,
  Clock3,
  Mic,
  MoreHorizontal,
  RefreshCw,
  SendHorizontal,
  Settings2,
  type LucideIcon,
} from 'lucide-react';
import { formatDateTime24, formatTime24 } from '@/lib/time';
import type { Event } from '@/lib/types';

export type CronJobEntry = {
  id: string;
  kind: 'automation' | 'launchd' | 'crontab';
  name: string;
  schedule?: string;
  path?: string;
  status?: string;
};

type CardAction = {
  label: string;
  icon: LucideIcon;
  onClick?: () => void;
};

export function DashboardCard({
  title,
  subtitle,
  headerRight,
  className,
  bodyClassName,
  children,
}: {
  title: string;
  subtitle?: string;
  headerRight?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <section className={clsx('mc-card flex flex-col overflow-hidden', className)}>
      <div className="flex items-start justify-between gap-3 border-b border-mc-divider px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-[15px] font-semibold text-mc-text">{title}</h2>
          {subtitle ? <p className="mt-1 text-[12px] text-mc-text-muted">{subtitle}</p> : null}
        </div>
        {headerRight ? <div className="flex shrink-0 items-center gap-2">{headerRight}</div> : null}
      </div>
      <div className={clsx('flex-1 px-4 py-4', bodyClassName)}>{children}</div>
    </section>
  );
}

export function CardHeaderActions({
  actions,
}: {
  actions?: CardAction[];
}) {
  const resolvedActions =
    actions && actions.length > 0
      ? actions
      : [
          { label: 'Refresh', icon: RefreshCw },
          { label: 'Settings', icon: Settings2 },
          { label: 'More', icon: MoreHorizontal },
        ];

  return (
    <div className="flex items-center gap-1">
      {resolvedActions.map((action) => {
        const Icon = action.icon;

        return (
          <button
            key={action.label}
            type="button"
            onClick={action.onClick}
            className="mc-icon-button"
            aria-label={action.label}
            title={action.label}
          >
            <Icon className="h-4 w-4" />
          </button>
        );
      })}
    </div>
  );
}

export function LogsListRow({ event }: { event: Event }) {
  const tone =
    event.message.toLowerCase().includes('warning') || event.message.toLowerCase().includes('blocked')
      ? 'warning'
      : event.message.toLowerCase().includes('failed') || event.message.toLowerCase().includes('error')
        ? 'danger'
        : 'default';

  const badgeLabel = getLogBadge(event.type);

  return (
    <div
      className={clsx(
        'rounded-[14px] border border-transparent px-3 py-3 transition-colors',
        tone === 'warning' ? 'bg-amber-50/80' : '',
        tone === 'danger' ? 'bg-rose-50/80' : '',
        tone === 'default' ? 'bg-mc-bg' : ''
      )}
    >
      <div className="flex items-center gap-2">
        <span className="inline-flex rounded-full border border-mc-border bg-mc-bg px-2 py-0.5 text-[11px] font-medium text-slate-700">
          {badgeLabel}
        </span>
        <span className="text-[11px] font-medium text-mc-text-muted">{formatTime24(event.created_at)}</span>
        <span className="text-[11px] text-mc-text-muted">{formatDateTime24(event.created_at)}</span>
      </div>
      <p className="mt-2 text-[13px] leading-5 text-mc-text">{highlightLogText(event.message)}</p>
      {tone === 'warning' ? (
        <div className="mt-2 inline-flex rounded-full border border-amber-200 bg-white px-2 py-1 text-[11px] font-medium text-amber-700">
          Attention required
        </div>
      ) : null}
      {tone === 'danger' ? (
        <div className="mt-2 inline-flex rounded-full border border-rose-200 bg-white px-2 py-1 text-[11px] font-medium text-rose-700">
          Error detected
        </div>
      ) : null}
    </div>
  );
}

export function CronJobRow({
  entry,
  showPath = false,
}: {
  entry: CronJobEntry;
  showPath?: boolean;
}) {
  const statusTone =
    entry.status?.toLowerCase().includes('error') || entry.status?.toLowerCase().includes('fail')
      ? 'bg-red-50 text-red-600'
      : 'bg-emerald-50 text-emerald-600';

  return (
    <div className="flex items-start gap-3 py-3">
      <span className="mt-1 inline-flex h-2.5 w-2.5 shrink-0 rounded-full bg-mc-success" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold text-mc-text">{entry.name}</p>
            <p className="mt-1 text-[12px] text-mc-text-muted">
              {entry.schedule ? `Next ${entry.schedule}` : 'Schedule unavailable'}
            </p>
          </div>
          {entry.status ? (
            <span className={clsx('rounded-full px-2 py-1 text-[11px] font-medium', statusTone)}>
              {entry.status}
            </span>
          ) : null}
        </div>
        <div className="mt-2 flex items-center gap-2 text-[11px] text-mc-text-muted">
          <Clock3 className="h-3.5 w-3.5" />
          <span className="uppercase tracking-[0.14em]">{entry.kind}</span>
        </div>
        {showPath && entry.path ? (
          <p className="mt-2 truncate font-mono text-[11px] text-mc-text-muted">{entry.path}</p>
        ) : null}
      </div>
    </div>
  );
}

export function MetricStat({
  icon: Icon,
  label,
  value,
  helper,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  helper: string;
}) {
  return (
    <div className="rounded-[14px] border border-mc-border bg-mc-bg px-4 py-4">
      <div className="flex items-center gap-2 text-mc-text-muted">
        <Icon className="h-4 w-4" />
        <span className="text-[12px] font-medium">{label}</span>
      </div>
      <div className="mt-3 text-[26px] font-semibold leading-none tracking-[-0.02em] text-mc-text">{value}</div>
      <div className="mt-2 text-[12px] text-mc-text-muted">{helper}</div>
    </div>
  );
}

export function ChatBubble({
  direction,
  children,
}: {
  direction: 'incoming' | 'outgoing';
  children: ReactNode;
}) {
  return (
    <div className={clsx('flex', direction === 'outgoing' ? 'justify-end' : 'justify-start')}>
      <div
        className={clsx(
          'max-w-[85%] rounded-[14px] px-3 py-2 text-[13px] leading-5',
          direction === 'outgoing'
            ? 'rounded-br-[8px] bg-[#111827] text-white'
            : 'rounded-bl-[8px] border border-mc-border bg-mc-bg text-mc-text'
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function ThoughtsPanel({ items }: { items: string[] }) {
  return (
    <div className="rounded-[14px] border border-mc-border bg-mc-bg px-3 py-3">
      <div className="mb-2 text-[12px] font-medium text-mc-text-muted">Thoughts</div>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item} className="flex items-start gap-2 text-[12px] leading-5 text-mc-text-secondary">
            <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-mc-lavender-accent" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ChatInput({ placeholder = 'Write an update...' }: { placeholder?: string }) {
  return (
    <div className="flex items-center gap-2 rounded-[14px] border border-mc-border bg-mc-bg px-3 py-2">
      <input
        type="text"
        readOnly
        value=""
        placeholder={placeholder}
        className="flex-1 border-0 bg-transparent text-[13px] text-mc-text placeholder:text-mc-text-disabled focus:outline-none"
      />
      <button type="button" className="mc-icon-button" aria-label="Voice note" title="Voice note">
        <Mic className="h-4 w-4" />
      </button>
      <button type="button" className="mc-icon-button" aria-label="Send" title="Send">
        <SendHorizontal className="h-4 w-4" />
      </button>
    </div>
  );
}

export function StatusPill({ online }: { online: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-mc-border bg-mc-bg px-2.5 py-1 text-[11px] font-medium text-mc-text-secondary">
      <span className={clsx('h-2 w-2 rounded-full', online ? 'bg-mc-success' : 'bg-mc-danger')} />
      {online ? 'Online' : 'Offline'}
    </span>
  );
}

export function DropdownChip({ label }: { label: string }) {
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 rounded-full border border-mc-border bg-mc-bg px-3 py-1.5 text-[12px] font-medium text-mc-text-secondary"
    >
      {label}
      <ChevronDown className="h-3.5 w-3.5" />
    </button>
  );
}

export function BotAvatar({ emoji, label }: { emoji?: string; label: string }) {
  return (
    <div className="flex h-10 w-10 items-center justify-center rounded-full border border-mc-border bg-white text-lg shadow-[var(--mc-shadow-soft)]">
      {emoji ? <span aria-hidden="true">{emoji}</span> : <Bot className="h-[18px] w-[18px] text-mc-text-secondary" />}
      <span className="sr-only">{label}</span>
    </div>
  );
}

function getLogBadge(type: Event['type']) {
  switch (type) {
    case 'task_created':
    case 'task_assigned':
    case 'task_dispatched':
    case 'task_status_changed':
    case 'task_completed':
      return 'TK';
    case 'agent_joined':
    case 'agent_status_changed':
      return 'AG';
    case 'message_sent':
      return 'CH';
    default:
      return 'WS';
  }
}

function highlightLogText(text: string) {
  const tokens = text.split(/(\bok\b|\bres\b|\bsuccess\b|\bcompleted\b|\bwarning\b|\bfailed\b|\berror\b)/gi);

  return tokens.map((token, index) => {
    const lower = token.toLowerCase();
    if (['ok', 'res', 'success', 'completed'].includes(lower)) {
      return (
        <span key={`${token}-${index}`} className="font-medium text-emerald-600">
          {token}
        </span>
      );
    }

    if (['warning', 'failed', 'error'].includes(lower)) {
      return (
        <span key={`${token}-${index}`} className="font-medium text-amber-600">
          {token}
        </span>
      );
    }

    return <span key={`${token}-${index}`}>{token}</span>;
  });
}
