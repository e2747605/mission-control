'use client';

import { useRouter } from 'next/navigation';
import { LayoutDashboard, Plus } from 'lucide-react';
import type { Workspace } from '@/lib/types';

interface HeaderProps {
  workspace?: Workspace;
  workspaceSlug?: string;
  currentSection?: string;
  viewMode?: 'board' | 'list';
  onViewModeChange?: (mode: 'board' | 'list') => void;
  onCreateTask?: () => void;
  showArchivedDone?: boolean;
  archivedDoneCount?: number;
  doneCount?: number;
  onToggleArchived?: () => void;
  onArchiveDone?: () => void;
}

const SECTION_LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  'live-feed': 'Live Feed',
  agents: 'Agents',
  approvals: 'Approvals',
  cron: 'Cron Jobs',
  spawn: 'Spawn',
  organization: 'Organization',
};

export function Header({
  workspace,
  workspaceSlug,
  currentSection = 'dashboard',
  viewMode = 'board',
  onViewModeChange,
  onCreateTask,
  showArchivedDone = false,
  archivedDoneCount = 0,
  doneCount = 0,
  onToggleArchived,
  onArchiveDone,
}: HeaderProps) {
  const router = useRouter();
  const sectionTitle = SECTION_LABELS[currentSection] || currentSection.replace('-', ' ');

  return (
    <header className="border-b border-[#ecece6] bg-[#f8f8f6]/95 px-4 py-3 backdrop-blur md:px-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[12px] font-medium text-mc-text-muted">
            <span>{workspace?.name || 'Mission Control'}</span>
            <span>›</span>
            <span className="text-mc-text">{sectionTitle}</span>
          </div>
          <h1 className="mt-1 truncate text-[20px] font-semibold tracking-[-0.02em] text-mc-text">
            {sectionTitle}
          </h1>
          {currentSection !== 'dashboard' && (
            <p className="mt-1 text-[12px] text-mc-text-muted">
              {workspace?.name || 'Mission Control App'}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
          {currentSection === 'dashboard' && (
            <div className="inline-flex rounded-[12px] border border-mc-border bg-white p-1 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
              <button
                onClick={() => onViewModeChange?.('board')}
                className={`rounded-[9px] px-3 py-1.5 text-[12px] font-medium ${
                  viewMode === 'board'
                    ? 'bg-[#ece9ff] text-mc-text'
                    : 'text-mc-text-secondary hover:text-mc-text'
                }`}
              >
                Board
              </button>
              <button
                onClick={() => onViewModeChange?.('list')}
                className={`rounded-[9px] px-3 py-1.5 text-[12px] font-medium ${
                  viewMode === 'list'
                    ? 'bg-[#ece9ff] text-mc-text'
                    : 'text-mc-text-secondary hover:text-mc-text'
                }`}
              >
                List
              </button>
            </div>
          )}

          {workspaceSlug && currentSection !== 'dashboard' && (
            <button
              onClick={() => router.push(`/workspace/${workspaceSlug}/dashboard`)}
              className="inline-flex h-9 items-center gap-2 rounded-[10px] border border-mc-border bg-white px-3.5 text-[12px] font-medium text-mc-text-secondary hover:text-mc-text"
              title="Go to tasks"
            >
              <LayoutDashboard className="h-4 w-4" />
              Tasks
            </button>
          )}

          {currentSection === 'dashboard' && (
            <button
              onClick={onCreateTask}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] border border-mc-border bg-white text-mc-text hover:bg-[#f3f2ff]"
              title="Create"
            >
              <Plus className="h-4 w-4" />
            </button>
          )}

          {currentSection === 'dashboard' && (
            <>
              <button
                type="button"
                onClick={onArchiveDone}
                disabled={doneCount === 0}
                className="inline-flex h-9 items-center rounded-[10px] border border-mc-border bg-white px-3.5 text-[12px] font-medium text-mc-text-secondary hover:text-mc-text disabled:opacity-40"
              >
                Archive ({doneCount})
              </button>
              <button
                type="button"
                onClick={onToggleArchived}
                className="inline-flex h-9 items-center rounded-[10px] border border-mc-border bg-white px-3.5 text-[12px] font-medium text-mc-text-secondary hover:text-mc-text"
              >
                {showArchivedDone ? 'Hide archived' : `Archived (${archivedDoneCount})`}
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
