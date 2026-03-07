import { NextRequest, NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import { queryAll, run } from '@/lib/db';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const workspaceId = body.workspace_id || request.nextUrl.searchParams.get('workspace_id') || 'default';

    const doneTasks = queryAll<{ id: string; title: string }>(
      `SELECT id, title FROM tasks WHERE workspace_id = ? AND status = 'done'`,
      [workspaceId]
    );

    if (doneTasks.length === 0) {
      return NextResponse.json({ success: true, archived_count: 0 });
    }

    const now = new Date().toISOString();

    run(`UPDATE tasks SET status = 'archived', updated_at = ? WHERE workspace_id = ? AND status = 'done'`, [
      now,
      workspaceId,
    ]);

    for (const task of doneTasks) {
      run(
        `INSERT INTO events (id, type, task_id, message, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [uuidv4(), 'task_status_changed', task.id, `Archived done task: ${task.title}`, now]
      );
    }

    return NextResponse.json({ success: true, archived_count: doneTasks.length });
  } catch (error) {
    console.error('Failed to archive done tasks:', error);
    return NextResponse.json({ error: 'Failed to archive done tasks' }, { status: 500 });
  }
}
