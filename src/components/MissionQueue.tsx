'use client';

import { useEffect, useState } from 'react';
import { Circle, ChevronLeft, ChevronRight, GripVertical } from 'lucide-react';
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

const COLUMNS: { id: TaskStatus; label: string; dot: string; countDot: string }[] = [
  { id: 'planning', label: 'Planning', dot: 'text-fuchsia-500', countDot: 'bg-fuchsia-100 text-fuchsia-700' },
  { id: 'inbox', label: 'Inbox', dot: 'text-slate-400', countDot: 'bg-slate-200 text-slate-700' },
  { id: 'assigned', label: 'Assigned', dot: 'text-amber-500', countDot: 'bg-amber-100 text-amber-700' },
  { id: 'in_progress', label: 'In Progress', dot: 'text-violet-500', countDot: 'bg-violet-100 text-violet-700' },
  { id: 'testing', label: 'Testing', dot: 'text-cyan-500', countDot: 'bg-cyan-100 text-cyan-700' },
  { id: 'review', label: 'Review', dot: 'text-indigo-500', countDot: 'bg-indigo-100 text-indigo-700' },
  { id: 'done', label: 'Done', dot: 'text-emerald-500', countDot: 'bg-emerald-100 text-emerald-700' },
];
const ARCHIVED_COLUMN: { id: TaskStatus; label: string; dot: string; countDot: string } = {
  id: 'archived',
  label: 'Archived',
  dot: 'text-slate-500',
  countDot: 'bg-slate-100 text-slate-700',
};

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
  const [expandedEmptyColumns, setExpandedEmptyColumns] = useState<TaskStatus[]>([]);

  const getTasksByStatus = (status: TaskStatus) => tasks.filter((task) => task.status === status);
  const boardColumns = showArchivedDone ? [...COLUMNS, ARCHIVED_COLUMN] : COLUMNS;
  const sortedTasks = [...tasks].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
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

  const toggleEmptyColumn = (status: TaskStatus) => {
    setExpandedEmptyColumns((prev) =>
      prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status]
    );
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-transparent">
      {viewMode === 'board' ? (
        <div className="flex-1 flex gap-2.5 px-3 md:px-4 py-2.5 overflow-x-auto">
          {boardColumns.map((column) => {
            const columnTasks = getTasksByStatus(column.id);
            const isEmpty = columnTasks.length === 0;
            const isCollapsed = isEmpty && !expandedEmptyColumns.includes(column.id);
            return (
              <section
                key={column.id}
                className={`${isCollapsed ? 'w-[58px] min-w-[58px]' : 'w-[236px] min-w-[236px]'} flex flex-col rounded-xl border border-mc-border bg-mc-bg-secondary transition-all`}
                onDragOver={handleDragOver}
                onDrop={(e) => handleDrop(e, column.id)}
              >
                {isCollapsed ? (
                  <button
                    type="button"
                    onClick={() => toggleEmptyColumn(column.id)}
                    className="h-full min-h-[180px] flex flex-col items-center justify-center gap-2 px-1 py-3 text-mc-text-secondary hover:text-mc-text"
                    title={`Expand ${column.label}`}
                  >
                    <Circle className={`h-2.5 w-2.5 fill-current ${column.dot}`} />
                    <span className="[writing-mode:vertical-rl] [transform:rotate(180deg)] text-[10px] tracking-wide uppercase">
                      {column.label}
                    </span>
                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${column.countDot}`}>0</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <>
                    <header className="flex items-center justify-between px-2.5 py-2 border-b border-mc-border">
                      <h3 className="flex items-center gap-1.5 text-xs font-normal text-mc-text">
                        <Circle className={`h-2.5 w-2.5 fill-current ${column.dot}`} />
                        {column.label}
                      </h3>
                      <div className="flex items-center gap-1">
                        <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-normal ${column.countDot}`}>
                          {columnTasks.length}
                        </span>
                        {isEmpty && (
                          <button
                            type="button"
                            onClick={() => toggleEmptyColumn(column.id)}
                            className="inline-flex items-center justify-center rounded p-0.5 text-mc-text-secondary hover:text-mc-text"
                            title={`Collapse ${column.label}`}
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </header>

                    <div className="flex-1 overflow-y-auto p-2 space-y-2">
                      {columnTasks.map((task) => (
                        <TaskCard
                          key={task.id}
                          task={task}
                          onDragStart={handleDragStart}
                          onClick={() => setEditingTask(task)}
                          isDragging={draggedTask?.id === task.id}
                        />
                      ))}
                    </div>
                  </>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="flex-1 overflow-auto px-4 md:px-5 py-3">
            <div className="rounded-2xl border border-mc-border bg-mc-bg-secondary overflow-hidden">
            <div className="grid grid-cols-[2fr_110px_150px_120px] gap-2.5 border-b border-mc-border px-3 py-2.5 text-[11px] font-normal uppercase tracking-wide text-mc-text-secondary">
              <span>Task</span>
              <span>Status</span>
              <span>Assigned</span>
              <span>Created</span>
            </div>
            <div className="divide-y divide-mc-border">
              {sortedTasks
                .filter((task) => showArchivedDone || task.status !== 'archived')
                .map((task) => (
                <button
                  key={task.id}
                  onClick={() => setEditingTask(task)}
                  className="grid w-full grid-cols-[2fr_110px_150px_120px] gap-2.5 px-3 py-2.5 text-left hover:bg-mc-bg-tertiary"
                >
                  <span className="truncate text-[13px] font-normal text-mc-text">{task.title}</span>
                  <span className="text-[11px] capitalize text-mc-text-secondary">{task.status.replace('_', ' ')}</span>
                  <span className="truncate text-[11px] text-mc-text-secondary">
                    {task.assigned_agent ? (task.assigned_agent as unknown as { name: string }).name : 'Unassigned'}
                  </span>
                  <span className="text-[11px] text-mc-text-secondary">
                    {formatDistanceToNow(new Date(task.created_at), { addSuffix: true })}
                  </span>
                </button>
              ))}
              {sortedTasks.filter((task) => showArchivedDone || task.status !== 'archived').length === 0 && (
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
  onDragStart: (e: React.DragEvent, task: Task) => void;
  onClick: () => void;
  isDragging: boolean;
}

function TaskCard({ task, onDragStart, onClick, isDragging }: TaskCardProps) {
  const isPlanning = task.status === 'planning';

  return (
    <article
      draggable
      onDragStart={(e) => onDragStart(e, task)}
      onClick={onClick}
      className={`group cursor-pointer rounded-lg border border-mc-border bg-white p-2.5 transition-all hover:shadow-sm ${
        isDragging ? 'opacity-50 scale-[0.98]' : ''
      } ${isPlanning ? 'ring-1 ring-fuchsia-300/70' : ''}`}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <h4 className="line-clamp-2 text-[12px] font-normal leading-snug text-mc-text">{task.title}</h4>
        <GripVertical className="h-4 w-4 shrink-0 text-mc-text-secondary/60 opacity-0 transition-opacity group-hover:opacity-100" />
      </div>

      {task.assigned_agent && (
        <div className="mb-2 inline-flex items-center gap-1.5 rounded-md border border-mc-border bg-mc-bg-tertiary px-2 py-0.5 text-[11px] text-mc-text-secondary">
          <span>{(task.assigned_agent as unknown as { avatar_emoji: string }).avatar_emoji}</span>
          <span className="truncate">{(task.assigned_agent as unknown as { name: string }).name}</span>
        </div>
      )}

      <div className="mt-1.5 flex items-center justify-between text-[10px]">
        <span className="text-mc-text-secondary">
          {formatDistanceToNow(new Date(task.created_at), { addSuffix: true })}
        </span>
      </div>
    </article>
  );
}
