import { getMissionControlUrl } from '@/lib/config';
import { queryAll, queryOne, run } from '@/lib/db';
import { broadcast } from '@/lib/events';
import type { Task, TaskDeliverable } from '@/lib/types';

export const DEFAULT_MAX_REVIEW_ROUNDS = parseInt(process.env.TASK_MAX_REVIEW_ROUNDS || '2', 10);
export const DEFAULT_MAX_DISPATCH_ATTEMPTS = parseInt(process.env.TASK_MAX_DISPATCH_ATTEMPTS || '3', 10);
export const DEFAULT_WORKFLOW_POLL_INTERVAL_MS = parseInt(process.env.WORKFLOW_TASK_POLL_INTERVAL_MS || '3000', 10);
export const DEFAULT_WORKFLOW_TASK_TIMEOUT_MS = parseInt(process.env.WORKFLOW_TASK_TIMEOUT_MS || '1800000', 10);

export function logTaskActivity(
  taskId: string,
  agentId: string | null,
  activityType: string,
  message: string,
  metadata?: Record<string, unknown>
): void {
  run(
    `INSERT INTO task_activities (id, task_id, agent_id, activity_type, message, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      taskId,
      agentId,
      activityType,
      message,
      metadata ? JSON.stringify(metadata) : null,
      new Date().toISOString(),
    ]
  );
}

export function broadcastTaskUpdate(taskId: string): void {
  const updatedTask = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [taskId]);
  if (updatedTask) {
    broadcast({ type: 'task_updated', payload: updatedTask });
  }
}

export function getTaskDeliverables(taskId: string): TaskDeliverable[] {
  return queryAll<TaskDeliverable>(
    `SELECT *
     FROM task_deliverables
     WHERE task_id = ?
     ORDER BY created_at ASC`,
    [taskId]
  );
}

export function taskHasConcreteDeliverables(taskId: string): boolean {
  return getTaskDeliverables(taskId).some((deliverable) => {
    if (deliverable.deliverable_type === 'artifact') {
      return Boolean(deliverable.description?.trim() || deliverable.title?.trim());
    }
    if (deliverable.deliverable_type === 'url') {
      return Boolean(deliverable.path?.trim());
    }
    return Boolean(deliverable.path?.trim() || deliverable.description?.trim());
  });
}

export function queueTaskDispatch(taskId: string): void {
  const missionControlUrl = getMissionControlUrl();
  fetch(`${missionControlUrl}/api/tasks/${taskId}/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  }).catch((error) => {
    console.error('[Task Workflow] Auto-dispatch failed:', error);
  });
}

export function moveTaskToBlocked(params: {
  taskId: string;
  agentId?: string | null;
  reason: string;
  metadata?: Record<string, unknown>;
}): void {
  const now = new Date().toISOString();
  run(
    `UPDATE tasks
     SET status = ?, review_feedback = ?, updated_at = ?
     WHERE id = ?`,
    ['blocked', params.reason, now, params.taskId]
  );
  logTaskActivity(params.taskId, params.agentId || null, 'status_changed', `Task blocked: ${params.reason}`, {
    step: 'blocked',
    ...params.metadata,
  });
  run(
    `INSERT INTO events (id, type, agent_id, task_id, message, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      'task_status_changed',
      params.agentId || null,
      params.taskId,
      `Task moved to blocked: ${params.reason}`,
      now,
    ]
  );
  broadcastTaskUpdate(params.taskId);
}

export async function waitForTaskTerminalStatus(
  taskId: string,
  terminalStatuses: string[],
  timeoutMs = DEFAULT_WORKFLOW_TASK_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_WORKFLOW_POLL_INTERVAL_MS
): Promise<Task> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const task = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [taskId]);
    if (!task) {
      throw new Error(`Task ${taskId} no longer exists`);
    }

    if (terminalStatuses.includes(task.status)) {
      return task;
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(`Timed out waiting for task ${taskId} to reach ${terminalStatuses.join(', ')}`);
}
