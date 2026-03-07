import fs from 'fs/promises';
import { NextRequest, NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import { queryAll, run } from '@/lib/db';
import type { Task, TaskStatus } from '@/lib/types';

const DEFAULT_RUNTIME_STATE_PATH = '/Users/patriciodussel/.openclaw/workspace/ops/task_state.json';
const DEFAULT_ARCHIVE_DAYS = 14;

type RuntimeStateEntry = {
  status?: string;
  last_run?: string;
};

function normalizeKey(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function parseRuntimeKeyFromDescription(description?: string): string | null {
  if (!description) return null;
  const match = description.match(/runtime[_\s-]*key\s*:\s*([A-Za-z0-9_-]+)/i);
  return match?.[1] ?? null;
}

function mapRuntimeStatus(runtimeStatus: string): TaskStatus | null {
  const value = runtimeStatus.toUpperCase();

  if (value.includes('WORKFLOW_FINISHED') || value.includes('FINISHED') || value.includes('NEEDS_REVIEW')) {
    return 'review';
  }
  if (value === 'PENDING' || value.includes('PENDING')) {
    return 'inbox';
  }
  if (value.includes('ASSIGNED')) {
    return 'assigned';
  }
  if (value.includes('TEST')) {
    return 'testing';
  }
  if (value.includes('REVIEW')) {
    return 'review';
  }
  if (
    value.includes('STEP_') ||
    value.includes('RUNNING') ||
    value.includes('IN_PROGRESS') ||
    value.includes('STARTED')
  ) {
    return 'in_progress';
  }
  if (value.includes('FAILED') || value.includes('ERROR')) {
    return 'assigned';
  }
  if (value.includes('DONE')) {
    return 'done';
  }

  return null;
}

function shouldSkipTransition(currentStatus: TaskStatus, nextStatus: TaskStatus): boolean {
  if ((currentStatus === 'done' || currentStatus === 'archived') && nextStatus !== 'done' && nextStatus !== 'archived') {
    return true;
  }
  if (currentStatus === 'review' && nextStatus === 'in_progress') {
    return true;
  }
  return false;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const workspaceId = body.workspace_id || request.nextUrl.searchParams.get('workspace_id') || 'default';
    const runtimeStatePath = body.runtime_state_path || process.env.OPENCLAW_TASK_STATE_PATH || DEFAULT_RUNTIME_STATE_PATH;
    const archiveDays = Number(body.archive_days || process.env.MC_DONE_ARCHIVE_DAYS || DEFAULT_ARCHIVE_DAYS);

    let rawState: string;
    try {
      rawState = await fs.readFile(runtimeStatePath, 'utf8');
    } catch (error) {
      return NextResponse.json({
        success: true,
        workspace_id: workspaceId,
        updated_count: 0,
        archived_count: 0,
        skipped_count: 0,
        unmatched_runtime_keys: [],
        warning: `Runtime state file not found/readable at ${runtimeStatePath}`,
        error: (error as Error).message,
      });
    }

    const runtimeState = JSON.parse(rawState) as Record<string, RuntimeStateEntry>;

    const tasks = queryAll<Pick<Task, 'id' | 'title' | 'description' | 'status'>>(
      `SELECT id, title, description, status
       FROM tasks
       WHERE workspace_id = ? AND status != 'archived'`,
      [workspaceId]
    );

    const byRuntimeKey = new Map<string, Pick<Task, 'id' | 'title' | 'description' | 'status'>>();
    const byNormalizedTitle = new Map<string, Pick<Task, 'id' | 'title' | 'description' | 'status'>>();

    for (const task of tasks) {
      const explicitRuntimeKey = parseRuntimeKeyFromDescription(task.description || undefined);
      if (explicitRuntimeKey) {
        byRuntimeKey.set(explicitRuntimeKey.toUpperCase(), task);
      }
      byNormalizedTitle.set(normalizeKey(task.title), task);
    }

    let updatedCount = 0;
    let skippedCount = 0;
    const unmatchedRuntimeKeys: string[] = [];
    const now = new Date().toISOString();

    for (const [runtimeKey, entry] of Object.entries(runtimeState)) {
      if (!entry?.status) continue;

      const mappedStatus = mapRuntimeStatus(entry.status);
      if (!mappedStatus) {
        skippedCount += 1;
        continue;
      }

      const task =
        byRuntimeKey.get(runtimeKey.toUpperCase()) ||
        byNormalizedTitle.get(normalizeKey(runtimeKey));

      if (!task) {
        unmatchedRuntimeKeys.push(runtimeKey);
        continue;
      }

      const currentStatus = task.status as TaskStatus;
      if (currentStatus === mappedStatus || shouldSkipTransition(currentStatus, mappedStatus)) {
        skippedCount += 1;
        continue;
      }

      run(`UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?`, [mappedStatus, now, task.id]);

      run(
        `INSERT INTO events (id, type, task_id, message, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          mappedStatus === 'done' ? 'task_completed' : 'task_status_changed',
          task.id,
          `Runtime sync (${runtimeKey}): ${currentStatus} -> ${mappedStatus}`,
          now,
        ]
      );

      updatedCount += 1;
    }

    const cutoff = new Date(Date.now() - archiveDays * 24 * 60 * 60 * 1000).toISOString();
    const doneToArchive = queryAll<{ id: string; title: string }>(
      `SELECT id, title
       FROM tasks
       WHERE workspace_id = ? AND status = 'done' AND updated_at < ?`,
      [workspaceId, cutoff]
    );

    let archivedCount = 0;
    for (const task of doneToArchive) {
      run(`UPDATE tasks SET status = 'archived', updated_at = ? WHERE id = ?`, [now, task.id]);
      run(
        `INSERT INTO events (id, type, task_id, message, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [uuidv4(), 'task_status_changed', task.id, `Auto-archived done task: ${task.title}`, now]
      );
      archivedCount += 1;
    }

    return NextResponse.json({
      success: true,
      workspace_id: workspaceId,
      updated_count: updatedCount,
      archived_count: archivedCount,
      skipped_count: skippedCount,
      unmatched_runtime_keys: unmatchedRuntimeKeys,
    });
  } catch (error) {
    console.error('Failed to sync runtime task state:', error);
    return NextResponse.json({ error: 'Failed to sync runtime task state' }, { status: 500 });
  }
}
