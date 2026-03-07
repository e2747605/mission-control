'use client';

import { useMissionControl } from '@/lib/store';
import type { Task, TaskStatus } from '@/lib/types';

interface WorkflowPanelProps {
  taskId: string;
}

function parseDependencyIds(raw?: string | null): string[] {
  if (!raw) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : [];
  } catch {
    return [];
  }
}

function getStatusClasses(status: TaskStatus): string {
  switch (status) {
    case 'done':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700';
    case 'blocked':
      return 'border-rose-200 bg-rose-50 text-rose-700';
    case 'review':
      return 'border-indigo-200 bg-indigo-50 text-indigo-700';
    case 'in_progress':
      return 'border-violet-200 bg-violet-50 text-violet-700';
    case 'assigned':
      return 'border-amber-200 bg-amber-50 text-amber-700';
    case 'planning':
      return 'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-700';
    default:
      return 'border-slate-200 bg-slate-50 text-slate-700';
  }
}

function getTaskOrder(task: Task): number {
  return typeof task.workflow_step_order === 'number' ? task.workflow_step_order : Number.MAX_SAFE_INTEGER;
}

function buildDependencyLabel(taskByStepId: Map<string, Task>, dependencyId: string): string {
  const dependencyTask = taskByStepId.get(dependencyId);
  if (!dependencyTask) {
    return dependencyId;
  }

  return `${dependencyId} · ${dependencyTask.title}`;
}

export function WorkflowPanel({ taskId }: WorkflowPanelProps) {
  const { tasks, agents } = useMissionControl();

  const currentTask = tasks.find((task) => task.id === taskId);
  if (!currentTask) {
    return (
      <div className="rounded-[16px] border border-mc-border bg-mc-bg px-4 py-4 text-[12px] text-mc-text-secondary">
        Workflow data unavailable.
      </div>
    );
  }

  const parentTask = currentTask.parent_task_id
    ? tasks.find((task) => task.id === currentTask.parent_task_id) || null
    : null;

  const workflowRoot = parentTask || currentTask;
  const workflowTasks = tasks
    .filter((task) => task.parent_task_id === workflowRoot.id)
    .sort((left, right) => getTaskOrder(left) - getTaskOrder(right) || left.created_at.localeCompare(right.created_at));

  const taskByStepId = new Map(
    workflowTasks
      .filter((task) => task.workflow_step_id)
      .map((task) => [task.workflow_step_id as string, task])
  );

  const currentDependencies = parseDependencyIds(currentTask.workflow_dependency_ids);
  const doneCount = workflowTasks.filter((task) => task.status === 'done').length;
  const blockedCount = workflowTasks.filter((task) => task.status === 'blocked').length;
  const activeCount = workflowTasks.filter((task) => ['assigned', 'in_progress', 'review'].includes(task.status)).length;
  const isWorkflowTask = Boolean(
    currentTask.parent_task_id ||
    currentTask.workflow_run_id ||
    currentTask.workflow_step_id ||
    workflowTasks.length > 0
  );

  if (!isWorkflowTask) {
    return (
      <div className="rounded-[16px] border border-mc-border bg-mc-bg px-4 py-4 text-[12px] text-mc-text-secondary">
        This task is not currently part of a workflow tree.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <section className="rounded-[16px] border border-mc-border bg-mc-bg p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[10px] uppercase tracking-wide text-mc-text-secondary">Workflow root</div>
            <div className="mt-1 text-[13px] text-mc-text">{workflowRoot.title}</div>
            {workflowRoot.workflow_run_id && (
              <div className="mt-1 text-[10px] text-mc-text-secondary">
                Run: <span className="font-mono">{workflowRoot.workflow_run_id}</span>
              </div>
            )}
          </div>
          <span className={`rounded-full border px-2 py-0.5 text-[10px] capitalize ${getStatusClasses(workflowRoot.status)}`}>
            {workflowRoot.status.replace('_', ' ')}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2">
          <div className="rounded-[12px] border border-mc-border bg-mc-bg-secondary px-2.5 py-2">
            <div className="text-[10px] uppercase tracking-wide text-mc-text-secondary">Steps</div>
            <div className="mt-1 text-sm text-mc-text">{workflowTasks.length}</div>
          </div>
          <div className="rounded-[12px] border border-mc-border bg-mc-bg-secondary px-2.5 py-2">
            <div className="text-[10px] uppercase tracking-wide text-mc-text-secondary">Active</div>
            <div className="mt-1 text-sm text-mc-text">{activeCount}</div>
          </div>
          <div className="rounded-[12px] border border-mc-border bg-mc-bg-secondary px-2.5 py-2">
            <div className="text-[10px] uppercase tracking-wide text-mc-text-secondary">Done / Blocked</div>
            <div className="mt-1 text-sm text-mc-text">{doneCount} / {blockedCount}</div>
          </div>
        </div>
      </section>

      {(currentTask.review_feedback || currentDependencies.length > 0 || parentTask) && (
        <section className="rounded-[16px] border border-mc-border bg-mc-bg p-4 space-y-2">
          {parentTask && (
            <div>
              <div className="text-[10px] uppercase tracking-wide text-mc-text-secondary">Parent task</div>
              <div className="mt-1 text-[12px] text-mc-text">{parentTask.title}</div>
            </div>
          )}

          {currentTask.workflow_step_id && (
            <div>
              <div className="text-[10px] uppercase tracking-wide text-mc-text-secondary">Current step</div>
              <div className="mt-1 text-[12px] text-mc-text">
                {currentTask.workflow_step_id}
                {typeof currentTask.workflow_step_order === 'number' ? ` · order ${currentTask.workflow_step_order + 1}` : ''}
              </div>
            </div>
          )}

          {currentDependencies.length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-wide text-mc-text-secondary">Dependencies</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {currentDependencies.map((dependencyId) => (
                  <span
                    key={dependencyId}
                    className="rounded-full border border-mc-border bg-mc-bg-secondary px-2 py-0.5 text-[10px] text-mc-text-secondary"
                  >
                    {buildDependencyLabel(taskByStepId, dependencyId)}
                  </span>
                ))}
              </div>
            </div>
          )}

          {currentTask.review_feedback && (
            <div>
              <div className="text-[10px] uppercase tracking-wide text-mc-text-secondary">Latest feedback</div>
              <div className="mt-1 rounded-[12px] border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800">
                {currentTask.review_feedback}
              </div>
            </div>
          )}
        </section>
      )}

      <section className="rounded-[16px] border border-mc-border bg-mc-bg p-4">
        <div className="mb-2 text-[10px] uppercase tracking-wide text-mc-text-secondary">Workflow steps</div>
        <div className="space-y-2">
          {workflowTasks.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-mc-border px-3 py-4 text-[11px] text-mc-text-secondary">
              No subtasks have been persisted for this workflow yet.
            </div>
          ) : (
            workflowTasks.map((workflowTask) => {
              const dependencyIds = parseDependencyIds(workflowTask.workflow_dependency_ids);
              const isCurrentTask = workflowTask.id === currentTask.id;

              return (
                <div
                  key={workflowTask.id}
                  className={`rounded-[12px] border px-3 py-2 ${
                    isCurrentTask ? 'border-mc-accent bg-mc-accent/5' : 'border-mc-border bg-mc-bg-secondary'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[12px] text-mc-text">{workflowTask.title}</div>
                      <div className="mt-1 text-[10px] text-mc-text-secondary">
                        {workflowTask.assigned_agent?.name
                          || agents.find((agent) => agent.id === workflowTask.assigned_agent_id)?.name
                          || 'Unassigned'}
                        {workflowTask.workflow_step_id ? ` · ${workflowTask.workflow_step_id}` : ''}
                      </div>
                    </div>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] capitalize ${getStatusClasses(workflowTask.status)}`}>
                      {workflowTask.status.replace('_', ' ')}
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-1">
                    <span className="rounded-full border border-mc-border bg-white px-2 py-0.5 text-[10px] text-mc-text-secondary">
                      Review {workflowTask.review_round || 0}/{workflowTask.max_review_rounds || 0}
                    </span>
                    <span className="rounded-full border border-mc-border bg-white px-2 py-0.5 text-[10px] text-mc-text-secondary">
                      Dispatch {workflowTask.dispatch_attempts || 0}/{workflowTask.max_dispatch_attempts || 0}
                    </span>
                    {dependencyIds.map((dependencyId) => (
                      <span
                        key={`${workflowTask.id}-${dependencyId}`}
                        className="rounded-full border border-mc-border bg-white px-2 py-0.5 text-[10px] text-mc-text-secondary"
                      >
                        Depends on {dependencyId}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
