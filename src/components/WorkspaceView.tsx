'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { Header } from '@/components/Header';
import { MissionQueue } from '@/components/MissionQueue';
import { LiveFeed } from '@/components/LiveFeed';
import { SSEDebugPanel } from '@/components/SSEDebugPanel';
import { WorkspaceSideNav } from '@/components/WorkspaceSideNav';
import { AgentModal } from '@/components/AgentModal';
import { TaskModal } from '@/components/TaskModal';
import { DiscoverAgentsModal } from '@/components/DiscoverAgentsModal';
import { CronPanel } from '@/components/CronPanel';
import { SpawnPanel } from '@/components/SpawnPanel';
import { useMissionControl } from '@/lib/store';
import { useSSE } from '@/hooks/useSSE';
import { debug } from '@/lib/debug';
import type { Agent, Task, Workspace } from '@/lib/types';

interface WorkspaceViewProps {
  slug: string;
  section: string;
}

const KNOWN_SECTIONS = new Set([
  'dashboard',
  'live-feed',
  'agents',
  'organization',
  'approvals',
  'cron',
  'spawn',
]);

export function WorkspaceView({ slug, section }: WorkspaceViewProps) {
  const {
    setAgents,
    setTasks,
    setEvents,
    setIsOnline,
    setIsLoading,
    isLoading,
    agents,
    tasks,
    events,
  } = useMissionControl();

  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');
  const [showCreateTaskModal, setShowCreateTaskModal] = useState(false);
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [workspaceNameDraft, setWorkspaceNameDraft] = useState('');
  const [savingWorkspaceName, setSavingWorkspaceName] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [showArchivedDone, setShowArchivedDone] = useState(false);
  const [importingGatewayAgents, setImportingGatewayAgents] = useState(false);
  const [gatewayImportMessage, setGatewayImportMessage] = useState<string | null>(null);
  const [gatewayConnected, setGatewayConnected] = useState<boolean | null>(null);
  const [gatewayUrl, setGatewayUrl] = useState<string | null>(null);
  const [showDiscoverAgentsModal, setShowDiscoverAgentsModal] = useState(false);

  const safeSection = KNOWN_SECTIONS.has(section) ? section : 'dashboard';

  useSSE();

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setNavCollapsed(window.localStorage.getItem('mc-nav-collapsed') === 'true');
  }, []);

  const toggleNavCollapsed = () => {
    setNavCollapsed((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('mc-nav-collapsed', String(next));
      }
      return next;
    });
  };

  const archivedDoneCount = tasks.filter((task) => task.status === 'archived').length;
  const doneCount = tasks.filter((task) => task.status === 'done').length;

  const loadGatewayStatus = async () => {
    try {
      const res = await fetch('/api/openclaw/status');
      if (!res.ok) {
        setGatewayConnected(false);
        return null;
      }

      const status = await res.json();
      setGatewayConnected(Boolean(status.connected));
      setGatewayUrl(status.gateway_url || null);
      return status;
    } catch {
      setGatewayConnected(false);
      return null;
    }
  };

  const handleArchiveDone = async () => {
    if (doneCount === 0) {
      alert('No done tasks to archive.');
      return;
    }
    const confirmed = confirm(`Archive ${doneCount} done task(s)?`);
    if (!confirmed || !workspace) return;

    try {
      const res = await fetch('/api/tasks/archive-done', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace_id: workspace.id }),
      });

      if (!res.ok) return;

      const reload = await fetch(`/api/tasks?workspace_id=${workspace.id}&include_archived=true`);
      if (reload.ok) {
        const refreshedTasks = await reload.json();
        setTasks(refreshedTasks);
      }
    } catch (error) {
      console.error('Failed to archive done tasks:', error);
    }
  };

  const handleImportGatewayAgents = async () => {
    setImportingGatewayAgents(true);
    setGatewayImportMessage(null);
    const gatewayStatus = await loadGatewayStatus();
    setImportingGatewayAgents(false);

    if (!gatewayStatus?.connected) {
      setGatewayImportMessage(
        `OpenClaw Gateway offline${gatewayStatus?.gateway_url ? ` (${gatewayStatus.gateway_url})` : ''}. Start it and retry.`
      );
      return;
    }

    setShowDiscoverAgentsModal(true);
  };

  useEffect(() => {
    async function loadWorkspace() {
      try {
        const res = await fetch(`/api/workspaces/${slug}`);
        if (res.ok) {
          const data = await res.json();
          setWorkspace(data);
          setWorkspaceNameDraft(data.name || '');
        } else if (res.status === 404) {
          setNotFound(true);
          setIsLoading(false);
          return;
        }
      } catch (error) {
        console.error('Failed to load workspace:', error);
        setNotFound(true);
        setIsLoading(false);
        return;
      }
    }

    loadWorkspace();
  }, [slug, setIsLoading]);

  useEffect(() => {
    if (!workspace) return;

    const workspaceId = workspace.id;

    async function loadData() {
      try {
        debug.api('Loading workspace data...', { workspaceId });

        const [agentsRes, tasksRes, eventsRes] = await Promise.all([
          fetch(`/api/agents?workspace_id=${workspaceId}`),
          fetch(`/api/tasks?workspace_id=${workspaceId}&include_archived=true`),
          fetch('/api/events'),
        ]);

        if (agentsRes.ok) setAgents(await agentsRes.json());
        if (tasksRes.ok) {
          const tasksData = await tasksRes.json();
          setTasks(tasksData);
        }
        if (eventsRes.ok) setEvents(await eventsRes.json());
      } catch (error) {
        console.error('Failed to load data:', error);
      } finally {
        setIsLoading(false);
      }
    }

    async function syncRuntimeState() {
      try {
        const res = await fetch('/api/tasks/sync/runtime', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workspace_id: workspaceId }),
        });

        if (!res.ok) return;

        const data = await res.json();
        const changed = Number(data.updated_count || 0) + Number(data.archived_count || 0);

        if (changed > 0) {
          const tasksRes = await fetch(`/api/tasks?workspace_id=${workspaceId}&include_archived=true`);
          if (tasksRes.ok) setTasks(await tasksRes.json());

          const eventsRes = await fetch('/api/events?limit=20');
          if (eventsRes.ok) setEvents(await eventsRes.json());
        }
      } catch (error) {
        console.error('Failed to sync runtime state:', error);
      }
    }

    async function checkOpenClaw() {
      const status = await loadGatewayStatus();
      if (status) setIsOnline(status.connected);
    }

    loadData();
    syncRuntimeState();
    checkOpenClaw();

    const eventPoll = setInterval(async () => {
      try {
        const res = await fetch('/api/events?limit=20');
        if (res.ok) setEvents(await res.json());
      } catch (error) {
        console.error('Failed to poll events:', error);
      }
    }, 30000);

    const taskPoll = setInterval(async () => {
      try {
        await syncRuntimeState();
        const res = await fetch(`/api/tasks?workspace_id=${workspaceId}&include_archived=true`);
        if (res.ok) {
          const newTasks: Task[] = await res.json();
          const currentTasks = useMissionControl.getState().tasks;

          const hasChanges =
            newTasks.length !== currentTasks.length ||
            newTasks.some((t) => {
              const current = currentTasks.find((ct) => ct.id === t.id);
              return !current || current.status !== t.status;
            });

          if (hasChanges) setTasks(newTasks);
        }
      } catch (error) {
        console.error('Failed to poll tasks:', error);
      }
    }, 60000);

    const connectionCheck = setInterval(checkOpenClaw, 30000);

    return () => {
      clearInterval(eventPoll);
      clearInterval(taskPoll);
      clearInterval(connectionCheck);
    };
  }, [workspace, setAgents, setTasks, setEvents, setIsOnline, setIsLoading]);

  if (notFound) {
    return (
      <div className="min-h-screen bg-mc-bg flex items-center justify-center">
        <div className="text-center">
          <div className="text-6xl mb-4">🔍</div>
          <h1 className="text-2xl font-normal mb-2">Workspace Not Found</h1>
          <p className="text-mc-text-secondary mb-6">
            The workspace &ldquo;{slug}&rdquo; doesn&apos;t exist.
          </p>
          <Link
            href="/"
            className="inline-flex items-center gap-2 px-6 py-3 bg-mc-accent text-mc-bg rounded-lg font-normal hover:bg-mc-accent/90"
          >
            <ChevronLeft className="w-4 h-4" />
            Back to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  if (isLoading || !workspace) {
    return (
      <div className="min-h-screen bg-mc-bg flex items-center justify-center">
        <div className="text-center">
          <div className="text-3xl mb-4 animate-pulse">🦞</div>
          <p className="text-mc-text-secondary text-sm">Loading {slug}...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex bg-mc-bg overflow-hidden">
      <WorkspaceSideNav
        slug={slug}
        workspaceName={workspace.name}
        collapsed={navCollapsed}
        onToggle={toggleNavCollapsed}
      />

      <div className="flex-1 flex flex-col overflow-hidden">
        <Header
          workspace={workspace}
          workspaceSlug={slug}
          currentSection={safeSection}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          onCreateTask={() => setShowCreateTaskModal(true)}
          showArchivedDone={showArchivedDone}
          archivedDoneCount={archivedDoneCount}
          doneCount={doneCount}
          onToggleArchived={() => setShowArchivedDone((v) => !v)}
          onArchiveDone={handleArchiveDone}
        />

        {safeSection === 'dashboard' && (
          <div className="flex-1 flex overflow-hidden">
            <MissionQueue
              workspaceId={workspace.id}
              viewMode={viewMode}
              showArchivedDone={showArchivedDone}
            />
          </div>
        )}

        {safeSection === 'live-feed' && (
          <div className="flex-1 overflow-hidden p-4 bg-mc-bg">
            <div className="mx-auto h-full w-full max-w-[1180px]">
              <LiveFeed defaultMinimized={false} fullWidth />
            </div>
          </div>
        )}

        {safeSection === 'agents' && (
          <div className="flex-1 overflow-auto p-4 bg-mc-bg">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold text-mc-text">Agents Directory</h2>
                <p className="mt-1 text-[12px] text-mc-text-secondary">
                  Click any card to open full agent info and edit profile files.
                </p>
                <p className="mt-1 text-[11px] text-mc-text-secondary">
                  {gatewayConnected === false
                    ? `Gateway offline${gatewayUrl ? `: ${gatewayUrl}` : ''}`
                    : gatewayConnected === true
                      ? 'Gateway connected'
                      : 'Checking Gateway...'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleImportGatewayAgents}
                disabled={importingGatewayAgents || gatewayConnected === false}
                className="rounded-full border border-mc-border bg-white px-4 py-2 text-[12px] font-medium text-mc-text-secondary hover:text-mc-text disabled:opacity-50"
              >
                {importingGatewayAgents ? 'Checking...' : 'Import from Gateway'}
              </button>
            </div>
            {gatewayImportMessage && (
              <div className="mb-3 rounded-[14px] border border-mc-border bg-white px-3 py-3 text-[11px] text-mc-text-secondary shadow-[var(--mc-shadow-soft)]">
                {gatewayImportMessage}
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {agents.map((agent) => (
                <button
                  key={agent.id}
                  onClick={() => setEditingAgent(agent)}
                  className="mc-card p-4 text-left"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xl">{agent.avatar_emoji}</span>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-mc-text">{agent.name}</p>
                      <p className="truncate text-[11px] text-mc-text-secondary">{agent.role}</p>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between text-[10px] text-mc-text-secondary">
                    <span className="capitalize">{agent.status}</span>
                    <span>{agent.source}</span>
                  </div>
                </button>
              ))}
            </div>
            {agents.length === 0 && (
              <div className="rounded-[16px] border border-dashed border-mc-border bg-white p-6 text-center text-xs text-mc-text-secondary">
                No agents in this workspace.
              </div>
            )}
          </div>
        )}

        {safeSection === 'approvals' && (
          <div className="flex-1 overflow-auto p-4 bg-mc-bg">
            <div className="mx-auto max-w-[820px] space-y-5">
              <div>
                <h2 className="text-[15px] font-semibold text-mc-text">Approvals</h2>
                <p className="mt-1 text-[12px] text-mc-text-secondary">
                  Bandeja mínima de revisión, seguimiento y decisiones pendientes.
                </p>
              </div>

              <ApprovalSection
                title="Ready for approval"
                tasks={tasks.filter((task) => task.status === 'review')}
                emptyMessage="No tasks waiting for approval."
                onOpenTask={setEditingTask}
              />

              <ApprovalSection
                title="Testing / follow-up"
                tasks={tasks.filter((task) => task.status === 'testing')}
                emptyMessage="No tasks in testing."
                onOpenTask={setEditingTask}
              />

              <ApprovalSection
                title="Decision needed"
                tasks={tasks.filter(
                  (task) => !task.assigned_agent_id && task.status !== 'done' && task.status !== 'archived'
                )}
                emptyMessage="No tasks waiting for assignment."
                onOpenTask={setEditingTask}
              />
            </div>
          </div>
        )}

        {safeSection === 'cron' && (
          <div className="flex-1 overflow-auto p-4 bg-mc-bg">
            <div className="mx-auto max-w-[960px] space-y-4">
              <div>
                <h2 className="text-[15px] font-semibold text-mc-text">Cron</h2>
                <p className="mt-1 text-[12px] text-mc-text-secondary">Recurring jobs, automations and launch agents.</p>
              </div>
              <CronPanel />
            </div>
          </div>
        )}

        {safeSection === 'spawn' && (
          <div className="flex-1 overflow-auto p-4 bg-mc-bg">
            <SpawnPanel agents={agents} />
          </div>
        )}

        {!['dashboard', 'live-feed', 'agents', 'approvals', 'cron', 'spawn'].includes(safeSection) && (
          <div className="flex-1 p-5">
            {safeSection === 'organization' ? (
              <div className="rounded-xl border border-mc-border bg-mc-bg-secondary p-5">
                <h2 className="text-[15px] font-semibold text-mc-text">Workspace Settings</h2>
                <p className="mt-1 text-[12px] text-mc-text-secondary">Edit workspace identity for this board.</p>
                <div className="mt-4 max-w-xl space-y-2.5">
                  <label className="text-xs text-mc-text-secondary">Workspace Name</label>
                  <input
                    value={workspaceNameDraft}
                    onChange={(e) => setWorkspaceNameDraft(e.target.value)}
                    className="w-full rounded-lg border border-mc-border bg-mc-bg px-3 py-2 text-[13px] text-mc-text focus:outline-none focus:border-mc-accent"
                    placeholder="Workspace name"
                  />
                  <button
                    type="button"
                    disabled={savingWorkspaceName || workspaceNameDraft.trim().length === 0}
                    onClick={async () => {
                      if (!workspace) return;
                      try {
                        setSavingWorkspaceName(true);
                        const res = await fetch(`/api/workspaces/${workspace.id}`, {
                          method: 'PATCH',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ name: workspaceNameDraft.trim() }),
                        });
                        if (!res.ok) return;
                        const updated = await res.json();
                        setWorkspace(updated);
                      } finally {
                        setSavingWorkspaceName(false);
                      }
                    }}
                    className="rounded-lg bg-mc-accent px-3 py-1.5 text-[12px] text-white disabled:opacity-50"
                  >
                    {savingWorkspaceName ? 'Saving...' : 'Save workspace'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mc-card p-5">
                <h2 className="text-[15px] font-semibold capitalize text-mc-text">{safeSection.replace('-', ' ')}</h2>
                <p className="mt-1 text-[12px] text-mc-text-secondary">
                  This section now has its own page route and is ready for dedicated content.
                </p>
              </div>
            )}
          </div>
        )}

        <SSEDebugPanel />
        {editingTask && (
          <TaskModal
            task={editingTask}
            workspaceId={workspace.id}
            onClose={() => setEditingTask(null)}
          />
        )}
        {showCreateTaskModal && (
          <TaskModal
            workspaceId={workspace.id}
            onClose={() => setShowCreateTaskModal(false)}
          />
        )}
        {editingAgent && (
          <AgentModal
            agent={editingAgent}
            workspaceId={workspace.id}
            onClose={() => setEditingAgent(null)}
          />
        )}
        {showDiscoverAgentsModal && (
          <DiscoverAgentsModal
            workspaceId={workspace.id}
            onClose={() => {
              setShowDiscoverAgentsModal(false);
              fetch(`/api/agents?workspace_id=${workspace.id}`)
                .then((res) => (res.ok ? res.json() : null))
                .then((data) => {
                  if (data) setAgents(data);
                })
                .catch(() => null);
            }}
          />
        )}
      </div>
    </div>
  );
}

function ApprovalSection({
  title,
  tasks,
  emptyMessage,
  onOpenTask,
}: {
  title: string;
  tasks: Task[];
  emptyMessage: string;
  onOpenTask: (task: Task) => void;
}) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[11px] font-medium uppercase tracking-[0.16em] text-mc-text-muted">{title}</h3>
        <span className="text-[11px] text-mc-text-muted">{tasks.length}</span>
      </div>
      {tasks.length === 0 ? (
        <div className="rounded-[14px] border border-dashed border-mc-border bg-white px-4 py-4 text-[12px] text-mc-text-secondary">
          {emptyMessage}
        </div>
      ) : (
        <div className="mc-card overflow-hidden">
          {tasks.map((task) => (
            <button
              key={task.id}
              type="button"
              onClick={() => onOpenTask(task)}
              className="w-full border-b border-mc-divider px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-mc-bg-tertiary"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-mc-text">{task.title}</p>
                  {task.description && (
                    <p className="mt-1 line-clamp-1 text-[11px] text-mc-text-secondary">
                      {task.description}
                    </p>
                  )}
                </div>
                <span className="shrink-0 text-[10px] uppercase tracking-[0.14em] text-mc-text-muted">
                  {task.status.replace('_', ' ')}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
