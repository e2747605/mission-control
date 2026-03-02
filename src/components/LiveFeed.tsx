'use client';

import { useEffect, useState } from 'react';
import { ChevronRight, ChevronLeft } from 'lucide-react';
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

  const filteredEvents = events.filter((event) => {
    if (filter === 'all') return true;
    if (filter === 'tasks') {
      return ['task_created', 'task_assigned', 'task_status_changed', 'task_completed'].includes(event.type);
    }
    if (filter === 'agents') {
      return ['agent_joined', 'agent_status_changed', 'message_sent'].includes(event.type);
    }
    return true;
  });
  const todayEvents = filteredEvents.filter(
    (event) => new Date(event.created_at).toDateString() === new Date().toDateString()
  );
  const earlierEvents = filteredEvents.filter(
    (event) => new Date(event.created_at).toDateString() !== new Date().toDateString()
  );

  return (
    <aside
      className={`${fullWidth ? 'h-full rounded-xl border border-mc-border' : 'border-l'} border-mc-border bg-mc-bg-secondary flex flex-col transition-all duration-300 ${
        fullWidth ? 'w-full' : isMinimized ? 'w-12' : 'w-[272px]'
      }`}
    >
      <div className="p-3 border-b border-mc-border">
        <div className="flex items-center">
          {!fullWidth && (
            <button
              onClick={() => setIsMinimized((v) => !v)}
              className="p-1 rounded-lg hover:bg-mc-bg-tertiary text-mc-text-secondary"
              aria-label={isMinimized ? 'Expand feed' : 'Minimize feed'}
            >
              {isMinimized ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
          )}
          {!isMinimized && <span className="ml-2 text-xs font-normal tracking-wide text-mc-text">LIVE FEED</span>}
        </div>

        {!isMinimized && (
          <div className="mt-3 inline-flex rounded-xl border border-mc-border bg-mc-bg-tertiary p-1">
            {(['all', 'tasks', 'agents'] as FeedFilter[]).map((tab) => (
              <button
                key={tab}
                onClick={() => setFilter(tab)}
                className={`rounded-lg px-3 py-1 text-xs font-normal capitalize ${
                  filter === tab ? 'bg-white text-mc-text shadow-sm' : 'text-mc-text-secondary'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        )}
      </div>

      {!isMinimized && (
        <div className={`flex-1 overflow-y-auto px-3 py-3 ${fullWidth ? 'max-w-[760px] w-full mx-auto' : ''}`}>
          {filteredEvents.length === 0 ? (
            <div className="rounded-lg border border-dashed border-mc-border bg-mc-bg-tertiary p-5 text-left text-xs text-mc-text-secondary">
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

function EventItem({ event }: { event: Event }) {
  const getEventIcon = (type: string) => {
    switch (type) {
      case 'task_created':
        return '📋';
      case 'task_assigned':
        return '👤';
      case 'task_status_changed':
        return '🔄';
      case 'task_completed':
        return '✅';
      case 'message_sent':
        return '💬';
      case 'agent_joined':
        return '🎉';
      case 'agent_status_changed':
        return '🔔';
      case 'system':
        return '⚙️';
      default:
        return '📌';
    }
  };

  return (
    <div className="grid grid-cols-[44px_18px_minmax(0,1fr)] items-start gap-2 border-l border-mc-border/70 pl-3 py-1.5">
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
}
