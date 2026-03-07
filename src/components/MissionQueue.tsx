'use client';

import { useEffect, useState, useMemo, memo } from 'react';
import { ChevronDown, ChevronRight, CornerDownRight, GitBranch, GripVertical } from 'lucide-react';
import { useMissionControl } from '@/lib/store';
import { triggerAutoDispatch, shouldTriggerAutoDispatch } from '@/lib/auto-dispatch';
import type { Task, TaskStatus } from '@/lib/types';
import { TaskModal } from './TaskModal';
import { formatDistanceToNow } from 'date-fns';

interface MissionQueueProps {
  workspaceId?: string;
  viewMode?: 'board' | 'list';
  createTaskSignal?: number;
  showArchivedDone?: boolean;
}

const COLUMNS: { id: TaskStatus; label: string; pillClass: string; barClass: string }[] = [
  { id: 'planning', label: 'Planning', pillClass: 'bg-fuchsia-100 text-fuchsia-800', barClass: 'bg-fuchsia-500' },
  { id: 'inbox', label: 'Inbox', pillClass: 'bg-slate-200 text-slate-700', barClass: 'bg-slate-400' },
  { id: 'assigned', label: 'Assigned', pillClass: 'bg-sky-100 text-sky-800', barClass: 'bg-sky-500' },
  { id: 'in_progress', label: 'In Progress', pillClass: 'bg-violet-100 text-violet-800', barClass: 'bg-violet-500' },
  { id: 'testing', label: 'Testing', pillClass: 'bg-cyan-100 text-cyan-800', barClass: 'bg-cyan-500' },
  { id: 'review', label: 'Review', pillClass: 'bg-indigo-100 text-indigo-800', barClass: 'bg-indigo-500' },
  { id: 'blocked', label: 'Blocked', pillClass: 'bg-rose-100 text-rose-800', barClass: 'bg-rose-500' },
  { id: 'done', label: 'Done', pillClass: 'bg-emerald-100 text-emerald-800', barClass: 'bg-emerald-500' },
];
const ARCHIVED_COLUMN: { id: TaskStatus; label: string; pillClass: string; barClass: string } = {
  id: 'archived',
  label: 'Archived',
  pillClass: 'bg-slate-100 text-slate-700',
  barClass: 'bg-slate-500',
};

type HierarchyRow = {
  task: Task;
  depth: number;
};

function getTaskTimestamp(task: Task): number {
  return new Date(task.created_at).getTime();
}

function getWorkflowOrder(task: Task): number {
  return typeof task.workflow_step_order === 'number' ? task.workflow_step_order : Number.MAX_SAFE_INTEGER;
}

function sortColumnTasks(tasks: Task[]): Task[] {
  return [...tasks].sort((left, right) => {
    const leftIsChild = Boolean(left.parent_task_id);
    const rightIsChild = Boolean(right.parent_task_id);

    if (left.parent_task_id && left.parent_task_id === right.parent_task_id) {
      return getWorkflowOrder(left) - getWorkflowOrder(right) || getTaskTimestamp(left) - getTaskTimestamp(right);
    }

    if (leftIsChild !== rightIsChild) {
      return leftIsChild ? 1 : -1;
    }

    return getTaskTimestamp(right) - getTaskTimestamp(left);
  });
}

function buildChildrenByParent(tasks: Task[]): Map<string, Task[]> {
  const childrenByParent = new Map<string, Task[]>();

  for (const task of tasks) {
    if (!task.parent_task_id) {
      continue;
    }

    const siblings = childrenByParent.get(task.parent_task_id) || [];
    siblings.push(task);
    childrenByParent.set(task.parent_task_id, siblings);
  }

  for (const [parentId, children] of Array.from(childrenByParent.entries())) {
    childrenByParent.set(parentId, sortColumnTasks(children));
  }

  return childrenByParent;
}

function countDescendants(childrenByParent: Map<string, Task[]>, taskId: string): number {
  const children = childrenByParent.get(taskId) || [];
  return children.reduce((count, child) => count + 1 + countDescendants(childrenByParent, child.id), 0);
}

function buildHierarchicalRows(tasks: Task[], childrenByParent: Map<string, Task[]>, collapsedTaskIds: Set<string>): HierarchyRow[] {
  const taskMap = new Map(tasks.map((task) => [task.id, task]));
  const roots = tasks
    .filter((task) => !task.parent_task_id || !taskMap.has(task.parent_task_id))
    .sort((left, right) => getTaskTimestamp(right) - getTaskTimestamp(left));

  const rows: HierarchyRow[] = [];
  const visited = new Set<string>();

  const appendTask = (task: Task, depth: number) => {
    if (visited.has(task.id)) {
      return;
    }

    visited.add(task.id);
    rows.push({ task, depth });

    if (collapsedTaskIds.has(task.id)) {
      return;
    }

    const children = childrenByParent.get(task.id) || [];
    for (const child of children) {
      appendTask(child, depth + 1);
    }
  };

  for (const root of roots) {
    appendTask(root, 0);
  }

  for (const task of tasks) {
    if (!visited.has(task.id)) {
      appendTask(task, task.parent_task_id ? 1 : 0);
    }
  }

  return rows;
}

function summarizeWorkflowChildren(children: Task[]): string | null {
  if (children.length === 0) {
    return null;
  }

  const doneCount = children.filter((task) => task.status === 'done').length;
  const blockedCount = children.filter((task) => task.status === 'blocked').length;
  const activeCount = children.filter((task) => ['assigned', 'in_progress', 'review'].includes(task.status)).length;

  return `${children.length} steps · ${doneCount} done${activeCount > 0 ? ` · ${activeCount} active` : ''}${blockedCount > 0 ? ` · ${blockedCount} blocked` : ''}`;
}

function getColumnConfig(status: TaskStatus) {
  return [...COLUMNS, ARCHIVED_COLUMN].find((column) => column.id === status) ?? COLUMNS[0];
}

function formatTaskStatusLabel(status: TaskStatus) {
  return getColumnConfig(status).label;
}

export function MissionQueue({
  workspaceId,
  viewMode = 'board',
  createTaskSignal = 0,
  showArchivedDone = false,
}: MissionQueueProps) {
  const { tasks, updateTaskStatus, addEvent } = useMissionControl();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [draggedTask, setDraggedTask] = useState<Task | null>(null);
  const [collapsedWorkflowTaskIds, setCollapsedWorkflowTaskIds] = useState<string[]>([]);

  const visibleTasks = useMemo(
    () => tasks.filter((task) => showArchivedDone || task.status !== 'archived'),
    [tasks, showArchivedDone]
  );
  const taskMap = useMemo(() => new Map(visibleTasks.map((task) => [task.id, task])), [visibleTasks]);
  const childrenByParent = useMemo(() => buildChildrenByParent(visibleTasks), [visibleTasks]);
  const collapsedWorkflowTaskIdSet = useMemo(() => new Set(collapsedWorkflowTaskIds), [collapsedWorkflowTaskIds]);
  const listRows = useMemo(
    () => buildHierarchicalRows(visibleTasks, childrenByParent, collapsedWorkflowTaskIdSet),
    [visibleTasks, childrenByParent, collapsedWorkflowTaskIdSet]
  );
  const getTasksByStatus = useMemo(
    () => (status: TaskStatus) => sortColumnTasks(tasks.filter((task) => task.status === status)),
    [tasks]
  );
  const boardColumns = useMemo(
    () => (showArchivedDone ? [...COLUMNS, ARCHIVED_COLUMN] : COLUMNS),
    [showArchivedDone]
  );

  useEffect(() => {
    if (createTaskSignal > 0) {
      setShowCreateModal(true);
    }
  }, [createTaskSignal]);

  const handleDragStart = (e: React.DragEvent, task: Task) => {
    setDraggedTask(task);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = async (e: React.DragEvent, targetStatus: TaskStatus) => {
    e.preventDefault();
    if (!draggedTask || draggedTask.status === targetStatus) {
      setDraggedTask(null);
      return;
    }

    updateTaskStatus(draggedTask.id, targetStatus);

    try {
      const res = await fetch(`/api/tasks/${draggedTask.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: targetStatus }),
      });

      if (res.ok) {
        addEvent({
          id: crypto.randomUUID(),
          type: targetStatus === 'done' ? 'task_completed' : 'task_status_changed',
          task_id: draggedTask.id,
          message: `Task "${draggedTask.title}" moved to ${targetStatus}`,
          created_at: new Date().toISOString(),
        });

        if (shouldTriggerAutoDispatch(draggedTask.status, targetStatus, draggedTask.assigned_agent_id)) {
          const result = await triggerAutoDispatch({
            taskId: draggedTask.id,
            taskTitle: draggedTask.title,
            agentId: draggedTask.assigned_agent_id,
            agentName: draggedTask.assigned_agent?.name || 'Unknown Agent',
            workspaceId: draggedTask.workspace_id,
          });

          if (!result.success) {
            console.error('Auto-dispatch failed:', result.error);
          }
        }
      }
    } catch (error) {
      console.error('Failed to update task status:', error);
      updateTaskStatus(draggedTask.id, draggedTask.status);
    }

    setDraggedTask(null);
  };

  const toggleWorkflowBranch = (taskId: string) => {
    setCollapsedWorkflowTaskIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]
    );
  };

  const openTaskModal = (task: Task) => {
    setEditingTask(task);
  };

  const handleListRowKeyDown = (event: React.KeyboardEvent<HTMLDivElement>, task: Task) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openTaskModal(task);
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-transparent">
      {viewMode === 'board' ? (
        <div className="flex-1 overflow-x-auto px-4 py-4 md:px-5">
          <div className="flex h-full min-w-max rounded-[18px] border border-[#e4e4df] bg-[#f8f8f5]">
          {boardColumns.map((column) => {
            const columnTasks = getTasksByStatus(column.id);
            return (
              <section
                key={column.id}
                className="flex w-[286px] min-w-[286px] flex-col border-r border-[#e5e5e1] last:border-r-0"
                onDragOver={handleDragOver}
                onDrop={(e) => handleDrop(e, column.id)}
              >
                <header className="px-4 pb-3 pt-4">
                  <div className="flex items-center gap-2.5">
                    <span className={`inline-flex rounded-full px-3 py-1 text-[12px] font-semibold ${column.pillClass}`}>
                      {column.label}
                    </span>
                    <span className="text-[13px] font-medium text-mc-text-muted">{columnTasks.length}</span>
                  </div>
                </header>

                <div className="flex-1 overflow-y-auto px-2 pb-3">
                  {columnTasks.length > 0 ? (
                    <div className="space-y-3">
                      {columnTasks.map((task) => (
                        <TaskCard
                          key={task.id}
                          task={task}
                          parentTask={task.parent_task_id ? taskMap.get(task.parent_task_id) || null : null}
                          workflowChildren={childrenByParent.get(task.id) || []}
                          onDragStart={handleDragStart}
                          onClick={() => openTaskModal(task)}
                          isDragging={draggedTask?.id === task.id}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="flex min-h-[180px] items-center justify-center rounded-[12px] border border-dashed border-[#deded8] bg-white/55 text-[12px] font-medium text-mc-text-muted">
                      Drop tasks here
                    </div>
                  )}
                </div>
              </section>
            );
          })}
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-auto px-4 py-4 md:px-5">
            <div className="overflow-hidden rounded-[18px] border border-[#e4e4df] bg-white">
            <div className="grid grid-cols-[minmax(340px,2.2fr)_140px_160px_130px] gap-3 border-b border-[#ebeae6] bg-[#f8f8f6] px-5 py-3 text-[12px] font-medium text-mc-text-secondary">
              <span>Task</span>
              <span>Status</span>
              <span>Assigned</span>
              <span>Created</span>
            </div>
            <div className="divide-y divide-[#efefeb]">
              {listRows.map(({ task, depth }) => {
                const parentTask = task.parent_task_id ? taskMap.get(task.parent_task_id) || null : null;
                const workflowChildren = childrenByParent.get(task.id) || [];
                const workflowSummary = summarizeWorkflowChildren(workflowChildren);
                const assignedName = task.assigned_agent ? (task.assigned_agent as unknown as { name: string }).name : 'Unassigned';
                const isCollapsed = collapsedWorkflowTaskIdSet.has(task.id);
                const hiddenDescendantCount = isCollapsed ? countDescendants(childrenByParent, task.id) : 0;
                const columnConfig = getColumnConfig(task.status);

                return (
                <div
                  key={task.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => openTaskModal(task)}
                  onKeyDown={(event) => handleListRowKeyDown(event, task)}
                  className={`grid w-full grid-cols-[minmax(340px,2.2fr)_140px_160px_130px] gap-3 px-5 py-3 text-left transition hover:bg-[#f7f7f5] ${
                    depth > 0 ? 'bg-[#fcfcfb]' : ''
                  }`}
                >
                  <span className="relative min-w-0" style={{ paddingLeft: `${depth * 18 + 28}px` }}>
                    <span className={['absolute left-0 top-1/2 h-7 w-1 -translate-y-1/2 rounded-full', columnConfig.barClass].join(' ')} />
                    <span className="flex items-center gap-1.5">
                      {workflowChildren.length > 0 ? (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleWorkflowBranch(task.id);
                          }}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-[10px] text-mc-text-secondary hover:bg-mc-bg-tertiary hover:text-mc-text"
                          aria-label={isCollapsed ? `Expand workflow ${task.title}` : `Collapse workflow ${task.title}`}
                          aria-expanded={!isCollapsed}
                        >
                          {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        </button>
                      ) : depth > 0 ? (
                        <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-mc-text-secondary" />
                      ) : null}
                      {workflowChildren.length > 0 && (
                        <GitBranch className="h-3.5 w-3.5 shrink-0 text-mc-accent" />
                      )}
                      <span className="truncate text-[14px] font-medium text-mc-text">{task.title}</span>
                    </span>
                    {(parentTask || workflowSummary || task.workflow_step_id) && (
                      <span className="mt-1 block truncate text-[12px] text-mc-text-muted">
                        {parentTask
                          ? `Child of ${parentTask.title}${task.workflow_step_id ? ` · ${task.workflow_step_id}` : ''}`
                          : isCollapsed && hiddenDescendantCount > 0
                            ? `${workflowSummary || task.workflow_step_id} · ${hiddenDescendantCount} hidden`
                            : workflowSummary || task.workflow_step_id}
                      </span>
                    )}
                  </span>
                  <span>
                    <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ${columnConfig.pillClass}`}>
                      {formatTaskStatusLabel(task.status)}
                    </span>
                  </span>
                  <span className="truncate">
                    {assignedName === 'Unassigned' ? (
                      <span className="text-[12px] text-mc-text-muted">Unassigned</span>
                    ) : (
                      <span className="inline-flex rounded-[6px] bg-[#eef2ff] px-2.5 py-1 text-[12px] font-medium text-mc-text-secondary">
                        {assignedName}
                      </span>
                    )}
                  </span>
                  <span className="text-[12px] text-mc-text-muted">
                    {formatDistanceToNow(new Date(task.created_at), { addSuffix: true })}
                  </span>
                </div>
              )})}
              {listRows.length === 0 && (
                <div className="px-4 py-8 text-center text-sm text-mc-text-secondary">No tasks yet</div>
              )}
            </div>
          </div>
        </div>
      )}

      {showCreateModal && <TaskModal onClose={() => setShowCreateModal(false)} workspaceId={workspaceId} />}
      {editingTask && <TaskModal task={editingTask} onClose={() => setEditingTask(null)} workspaceId={workspaceId} />}
    </div>
  );
}

interface TaskCardProps {
  task: Task;
  parentTask: Task | null;
  workflowChildren: Task[];
  onDragStart: (e: React.DragEvent, task: Task) => void;
  onClick: () => void;
  isDragging: boolean;
}

const TaskCard = memo(function TaskCard({ task, parentTask, workflowChildren, onDragStart, onClick, isDragging }: TaskCardProps) {
  const isPlanning = task.status === 'planning';
  const workflowSummary = summarizeWorkflowChildren(workflowChildren);
  const columnConfig = getColumnConfig(task.status);

  return (
    <article
      draggable
      onDragStart={(e) => onDragStart(e, task)}
      onClick={onClick}
      className={`group relative cursor-pointer overflow-hidden rounded-[10px] border border-[#d9d9d4] bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all hover:border-[#cecec8] hover:shadow-[0_2px_6px_rgba(0,0,0,0.05)] ${
        isDragging ? 'scale-[0.98] opacity-50' : ''
      } ${isPlanning ? 'ring-1 ring-fuchsia-300/60' : ''}`}
    >
      <span className={['absolute inset-y-0 left-0 w-[3px]', columnConfig.barClass].join(' ')} />

      <div className="mb-2.5 flex items-start justify-between gap-2 pl-2.5">
        <h4 className="line-clamp-2 text-[13px] font-semibold leading-snug text-mc-text">{task.title}</h4>
        <GripVertical className="h-4 w-4 shrink-0 text-mc-text-secondary/60 opacity-0 transition-opacity group-hover:opacity-100" />
      </div>

      <div className="space-y-2 pl-2.5">
        {task.business_id ? (
          <div>
            <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-mc-text-muted">Workspace</div>
            <div className="mt-1 inline-flex rounded-[6px] bg-[#eef2ff] px-2 py-1 text-[11px] font-medium text-mc-text-secondary">
              {task.business_id}
            </div>
          </div>
        ) : null}

        {task.assigned_agent ? (
          <div>
            <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-mc-text-muted">Assigned</div>
            <div className="mt-1 inline-flex items-center gap-1.5 rounded-[6px] bg-[#f2f4f7] px-2 py-1 text-[11px] font-medium text-mc-text-secondary">
              <span>{(task.assigned_agent as unknown as { avatar_emoji: string }).avatar_emoji}</span>
              <span className="truncate">{(task.assigned_agent as unknown as { name: string }).name}</span>
            </div>
          </div>
        ) : null}

        {(parentTask || workflowSummary || task.workflow_step_id) && (
          <div>
            <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-mc-text-muted">
              {parentTask ? 'Parent' : 'Workflow'}
            </div>
            <div className="mt-1 flex items-start gap-1.5 text-[11px] text-mc-text-secondary">
              {parentTask ? (
                <CornerDownRight className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : (
                <GitBranch className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mc-accent" />
              )}
              <span className="line-clamp-2">
                {parentTask
                  ? `Child of ${parentTask.title}${task.workflow_step_id ? ` · ${task.workflow_step_id}` : ''}`
                  : workflowSummary || task.workflow_step_id}
              </span>
            </div>
          </div>
        )}

        {task.description ? (
          <p className="line-clamp-2 text-[12px] text-mc-text-secondary">{task.description}</p>
        ) : null}
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-[#f0f0ec] pt-2 text-[10px]">
        <span className={`inline-flex rounded-full px-2 py-1 font-semibold ${columnConfig.pillClass}`}>
          {formatTaskStatusLabel(task.status)}
        </span>
        <span className="text-mc-text-muted">
          {formatDistanceToNow(new Date(task.created_at), { addSuffix: true })}
        </span>
      </div>
    </article>
  );
});
