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

  return (
    <header className="border-b border-mc-border bg-mc-bg-secondary/95 backdrop-blur px-3 md:px-4 py-2">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-lg md:text-2xl font-normal tracking-tight text-mc-text">
            {workspace ? workspace.name : 'Mission Control App'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 md:gap-2 self-start md:self-auto">
          {currentSection === 'dashboard' && (
            <div className="inline-flex rounded-lg border border-mc-border bg-mc-bg px-1 py-1">
              <button
                onClick={() => onViewModeChange?.('board')}
                className={`rounded-md px-2 py-1 text-[10px] ${
                  viewMode === 'board'
                    ? 'bg-mc-accent text-white'
                    : 'text-mc-text-secondary hover:text-mc-text'
                }`}
              >
                Board
              </button>
              <button
                onClick={() => onViewModeChange?.('list')}
                className={`rounded-md px-2 py-1 text-[10px] ${
                  viewMode === 'list'
                    ? 'bg-mc-accent text-white'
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
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-mc-border bg-mc-bg px-2 text-[10px] text-mc-text-secondary hover:text-mc-text"
              title="Go to dashboard"
            >
              <LayoutDashboard className="h-3.5 w-3.5" />
              Dashboard
            </button>
          )}

          {currentSection === 'dashboard' && (
            <button
              onClick={onCreateTask}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-mc-border bg-mc-accent text-white hover:brightness-95"
              title="Create"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          )}

          {currentSection === 'dashboard' && (
            <>
              <button
                type="button"
                onClick={onArchiveDone}
                disabled={doneCount === 0}
                className="inline-flex h-8 items-center rounded-lg border border-mc-border bg-mc-bg px-2 text-[10px] text-mc-text-secondary hover:text-mc-text disabled:opacity-40"
              >
                Archive ({doneCount})
              </button>
              <button
                type="button"
                onClick={onToggleArchived}
                className="inline-flex h-8 items-center rounded-lg border border-mc-border bg-mc-bg px-2 text-[10px] text-mc-text-secondary hover:text-mc-text"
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
