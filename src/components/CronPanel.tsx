'use client';

import { useEffect, useState } from 'react';
import { CardHeaderActions, CronJobRow, DashboardCard } from '@/components/OperationalUI';
import type { CronJobEntry } from '@/components/OperationalUI';

export function CronPanel({ compact = false }: { compact?: boolean }) {
  const [entries, setEntries] = useState<CronJobEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        setLoading(true);
        setError(null);
        const res = await fetch('/api/cron');
        const data = await res.json().catch(() => null);

        if (!res.ok) {
          setError(data?.error || 'Failed to load cron entries');
          return;
        }

        setEntries(data.entries || []);
      } catch {
        setError('Failed to load cron entries');
      } finally {
        setLoading(false);
      }
    };

    load();
  }, []);

  const visibleEntries = compact ? entries.slice(0, 4) : entries;

  return (
    <DashboardCard
      title="Cron Jobs"
      subtitle="Recurring automations and launch agents"
      headerRight={<CardHeaderActions />}
      className={compact ? 'min-h-[188px]' : undefined}
      bodyClassName="py-0"
    >
      {loading ? (
        <div className="flex min-h-[120px] items-center justify-center text-[13px] text-mc-text-muted">
          Loading cron entries...
        </div>
      ) : error ? (
        <div className="py-4 text-[12px] text-mc-text-muted">{error}</div>
      ) : visibleEntries.length === 0 ? (
        <div className="py-4 text-[13px] text-mc-text-muted">No cron entries found.</div>
      ) : (
        <div className="divide-y divide-mc-divider">
          {visibleEntries.map((entry) => (
            <CronJobRow key={entry.id} entry={entry} showPath={!compact} />
          ))}
        </div>
      )}
    </DashboardCard>
  );
}
