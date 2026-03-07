/**
 * ActivityLog Component
 * Displays chronological activity log for a task
 */

'use client';

import { useEffect, useState, useRef, useCallback } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { formatDateTime24 } from '@/lib/time';
import type { TaskActivity } from '@/lib/types';

interface ActivityLogProps {
  taskId: string;
}

export function ActivityLog({ taskId }: ActivityLogProps) {
  const [activities, setActivities] = useState<TaskActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const pollingRef = useRef<NodeJS.Timeout | null>(null);
  const lastCountRef = useRef(0);

  const loadActivities = useCallback(async (showLoading = false) => {
    try {
      if (showLoading) setLoading(true);

      const res = await fetch(`/api/tasks/${taskId}/activities`);
      const data = await res.json();

      if (res.ok) {
        setActivities(data);
        lastCountRef.current = data.length;
      }
    } catch (error) {
      console.error('Failed to load activities:', error);
    } finally {
      setLoading(false);
    }
  }, [taskId]);

  // Initial load
  useEffect(() => {
    loadActivities(true);
  }, [taskId, loadActivities]);

  // Polling function
  const pollForActivities = useCallback(async () => {
    try {
      const res = await fetch(`/api/tasks/${taskId}/activities`);
      if (res.ok) {
        const data = await res.json();
        // Only update if there are new activities
        if (data.length !== lastCountRef.current) {
          setActivities(data);
          lastCountRef.current = data.length;
        }
      }
    } catch (error) {
      console.error('Polling error:', error);
    }
  }, [taskId]); // setActivities is stable from React, no need to include

  // Poll for new activities every 5 seconds when task is in progress
  useEffect(() => {
    const pollInterval = setInterval(pollForActivities, 5000);

    pollingRef.current = pollInterval;

    return () => {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
      }
    };
  }, [taskId, pollForActivities]);

  const getActivityIcon = (type: string) => {
    switch (type) {
      case 'spawned':
        return '↗';
      case 'updated':
        return '•';
      case 'completed':
        return '✓';
      case 'file_created':
        return '□';
      case 'status_changed':
        return '↺';
      default:
        return '•';
    }
  };

  const classifyStep = (activity: TaskActivity) => {
    const metadata = typeof activity.metadata === 'string' ? activity.metadata : '';
    const message = activity.message.toLowerCase();

    if (metadata.includes('"step":"created"') || message.includes('task created')) {
      return { label: 'Created', tone: 'text-slate-700 bg-slate-100' };
    }
    if (metadata.includes('"step":"dispatch"') || message.includes('dispatched')) {
      return { label: 'Dispatch', tone: 'text-blue-700 bg-blue-100' };
    }
    if (metadata.includes('"step":"handoff"') || message.includes('handoff')) {
      return { label: 'Handoff', tone: 'text-amber-700 bg-amber-100' };
    }
    if (metadata.includes('"step":"review"') || message.includes('moved to review')) {
      return { label: 'Review', tone: 'text-violet-700 bg-violet-100' };
    }
    if (metadata.includes('"step":"assigned"') || message.includes('assigned to')) {
      return { label: 'Assigned', tone: 'text-cyan-700 bg-cyan-100' };
    }
    if (activity.activity_type === 'completed') {
      return { label: 'Completed', tone: 'text-emerald-700 bg-emerald-100' };
    }
    return { label: 'Update', tone: 'text-mc-text-secondary bg-mc-bg-tertiary' };
  };

  const getMetadataSummary = (metadata: TaskActivity['metadata']) => {
    if (!metadata) return null;

    try {
      const parsed =
        typeof metadata === 'string'
          ? JSON.parse(metadata)
          : typeof metadata === 'object'
            ? metadata
            : null;

      if (!parsed || typeof parsed !== 'object') return null;

      const summaryParts = [parsed.from_status, parsed.to_status, parsed.target_status]
        .filter((value) => typeof value === 'string' && value.length > 0)
        .map((value) => String(value).replaceAll('_', ' '));

      if (typeof parsed.step === 'string' && ['created', 'assigned', 'dispatch', 'handoff', 'review'].includes(parsed.step)) {
        return null;
      }

      if (summaryParts.length > 0) {
        return summaryParts.join(' -> ');
      }

      if (typeof parsed.source === 'string' && parsed.source.length > 0) {
        return parsed.source;
      }

      return null;
    } catch {
      return null;
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center rounded-[16px] border border-mc-border bg-mc-bg px-4 py-8">
        <div className="text-mc-text-secondary">Loading activities...</div>
      </div>
    );
  }

  if (activities.length === 0) {
    return (
      <div className="rounded-[16px] border border-dashed border-mc-border bg-mc-bg px-4 py-8 text-center text-sm text-mc-text-secondary">
        No activity yet
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-[16px] border border-mc-border bg-white">
      {activities.map((activity) => (
        (() => {
          const step = classifyStep(activity);
          const metadataSummary = getMetadataSummary(activity.metadata);
          return (
            <div
              key={activity.id}
              className="grid grid-cols-[18px_1fr_auto] items-start gap-3 border-b border-mc-divider px-4 py-3 last:border-b-0"
            >
              <div className="pt-0.5 text-[12px] text-mc-text-secondary">
                {getActivityIcon(activity.activity_type)}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${step.tone}`}>
                    {step.label}
                  </span>
                  {activity.agent && (
                    <span className="truncate text-[11px] text-mc-text-secondary">
                      {activity.agent.name}
                    </span>
                  )}
                </div>

                <p className="mt-1 text-[13px] text-mc-text break-words">
                  {activity.message}
                </p>

                {metadataSummary && (
                  <p className="mt-1 text-[11px] text-mc-text-secondary">
                    {metadataSummary}
                  </p>
                )}

                <div className="mt-1 text-[10px] text-mc-text-secondary">
                  {formatDistanceToNow(new Date(activity.created_at), { addSuffix: true })}
                </div>
              </div>

              <span className="whitespace-nowrap pt-0.5 text-[10px] text-mc-text-secondary">
                {formatDateTime24(activity.created_at)}
              </span>
            </div>
          );
        })()
      ))}
    </div>
  );
}
