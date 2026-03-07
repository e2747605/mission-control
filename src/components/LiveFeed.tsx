'use client';

import { useEffect, useState, useMemo, memo } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
  Clipboard,
  MessageSquareText,
  RefreshCw,
  Settings2,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { useMissionControl } from '@/lib/store';
import type { Event } from '@/lib/types';
import { formatDateTime24, formatTime24 } from '@/lib/time';

type FeedFilter = 'all' | 'tasks' | 'agents';

interface LiveFeedProps {
  defaultMinimized?: boolean;
  fullWidth?: boolean;
}

export function LiveFeed({ defaultMinimized = true, fullWidth = false }: LiveFeedProps) {
  const { events } = useMissionControl();
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [isMinimized, setIsMinimized] = useState(defaultMinimized);

  useEffect(() => {
    setIsMinimized(fullWidth ? false : defaultMinimized);
  }, [defaultMinimized, fullWidth]);

  const filteredEvents = useMemo(() => events.filter((event) => {
    if (filter === 'all') return true;
    if (filter === 'tasks') {
      return ['task_created', 'task_assigned', 'task_status_changed', 'task_completed'].includes(event.type);
    }
    if (filter === 'agents') {
      return ['agent_joined', 'agent_status_changed', 'message_sent'].includes(event.type);
    }
    return true;
  }), [events, filter]);
  const todayStr = new Date().toDateString();
  const todayEvents = useMemo(
    () => filteredEvents.filter((event) => new Date(event.created_at).toDateString() === todayStr),
    [filteredEvents, todayStr]
  );
  const earlierEvents = useMemo(
    () => filteredEvents.filter((event) => new Date(event.created_at).toDateString() !== todayStr),
    [filteredEvents, todayStr]
  );

  return (
    <aside
      className={`${fullWidth ? 'mc-card h-full' : 'border-l border-mc-divider'} flex flex-col bg-mc-bg-secondary transition-all duration-300 ${
        fullWidth ? 'w-full' : isMinimized ? 'w-12' : 'w-[272px]'
      }`}
    >
      <div className="border-b border-mc-divider p-4">
        <div className="flex items-center">
          {!fullWidth && (
            <button
              onClick={() => setIsMinimized((v) => !v)}
              className="mc-icon-button h-8 w-8"
              aria-label={isMinimized ? 'Expand feed' : 'Minimize feed'}
              aria-expanded={!isMinimized}
            >
              {isMinimized ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
          )}
          {!isMinimized && <span className="ml-2 text-[13px] font-semibold tracking-wide text-mc-text">LIVE FEED</span>}
        </div>

        {!isMinimized && (
          <div className="mt-4 inline-flex rounded-full border border-mc-border bg-white p-1 shadow-[var(--mc-shadow-soft)]">
            {(['all', 'tasks', 'agents'] as FeedFilter[]).map((tab) => (
              <button
                key={tab}
                onClick={() => setFilter(tab)}
                className={`rounded-full px-3 py-1.5 text-[12px] font-medium capitalize ${
                  filter === tab ? 'bg-[#111827] text-white' : 'text-mc-text-secondary'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        )}
      </div>

      {!isMinimized && (
        <div className={`flex-1 overflow-y-auto px-4 py-4 ${fullWidth ? 'w-full' : ''}`}>
          {filteredEvents.length === 0 ? (
            <div className="rounded-[14px] border border-dashed border-mc-border bg-mc-bg-tertiary p-5 text-left text-xs text-mc-text-secondary">
              No events yet
            </div>
          ) : (
            <div className="space-y-5">
              <FeedSection label="Today" events={todayEvents} />
              <FeedSection label="Earlier" events={earlierEvents} />
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

function FeedSection({ label, events }: { label: string; events: Event[] }) {
  if (events.length === 0) return null;

  return (
    <section>
      <div className="mb-2">
        <p className="text-[10px] uppercase tracking-[0.18em] text-mc-text-secondary">
          {label}
        </p>
      </div>
      <div className="space-y-0.5">
        {events.map((event) => (
          <EventItem key={event.id} event={event} />
        ))}
      </div>
    </section>
  );
}

const EventItem = memo(function EventItem({ event }: { event: Event }) {
      const getEventIcon = (type: string) => {
    switch (type) {
      case 'task_created':
        return <Clipboard className="h-3.5 w-3.5 text-mc-text-secondary" />;
      case 'task_assigned':
        return <UserRound className="h-3.5 w-3.5 text-mc-text-secondary" />;
      case 'task_status_changed':
        return <RefreshCw className="h-3.5 w-3.5 text-mc-text-secondary" />;
      case 'task_completed':
        return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />;
      case 'message_sent':
        return <MessageSquareText className="h-3.5 w-3.5 text-mc-text-secondary" />;
      case 'agent_joined':
        return <Sparkles className="h-3.5 w-3.5 text-mc-text-secondary" />;
      case 'agent_status_changed':
        return <UserRound className="h-3.5 w-3.5 text-mc-text-secondary" />;
      case 'system':
        return <Settings2 className="h-3.5 w-3.5 text-mc-text-secondary" />;
      default:
        return <Clipboard className="h-3.5 w-3.5 text-mc-text-secondary" />;
    }
  };

  return (
    <div className="grid grid-cols-[44px_18px_minmax(0,1fr)] items-start gap-2 border-l border-mc-divider pl-3 py-2">
      <span className="pt-0.5 text-[11px] tabular-nums text-mc-text-secondary">
        {formatTime24(event.created_at)}
      </span>
      <span className="pt-0.5 text-[12px] leading-none">{getEventIcon(event.type)}</span>
      <div className="min-w-0">
        <p className="text-[12px] leading-5 text-mc-text">{event.message}</p>
        <p className="mt-0.5 text-[10px] text-mc-text-secondary">
          {formatDateTime24(event.created_at)}
        </p>
      </div>
    </div>
  );
});
