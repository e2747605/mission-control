import { NextRequest, NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import { queryOne, run, queryAll, transaction } from '@/lib/db';
import { broadcast } from '@/lib/events';
import { getMissionControlUrl } from '@/lib/config';
import { fetchWithRetry } from '@/lib/fetch-retry';
import { taskHasConcreteDeliverables } from '@/lib/task-workflow';
import { UpdateTaskSchema, validateStatusTransition } from '@/lib/validation';
import type { Task, UpdateTaskRequest, Agent } from '@/lib/types';

// GET /api/tasks/[id] - Get a single task
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const task = queryOne<Task>(
      `SELECT t.*,
        aa.name as assigned_agent_name,
        aa.avatar_emoji as assigned_agent_emoji
       FROM tasks t
       LEFT JOIN agents aa ON t.assigned_agent_id = aa.id
       WHERE t.id = ?`,
      [id]
    );

    if (!task) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    }

    return NextResponse.json(task);
  } catch (error) {
    console.error('Failed to fetch task:', error);
    return NextResponse.json({ error: 'Failed to fetch task' }, { status: 500 });
  }
}

// PATCH /api/tasks/[id] - Update a task
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body: UpdateTaskRequest & { updated_by_agent_id?: string } = await request.json();

    // Validate input with Zod
    const validation = UpdateTaskSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validation.error.issues },
        { status: 400 }
      );
    }

    const validatedData = validation.data;

    const existing = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [id]);
    if (!existing) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    }

    const updates: string[] = [];
    const values: unknown[] = [];
    const now = new Date().toISOString();

    // Validate status transition
    if (validatedData.status !== undefined && validatedData.status !== existing.status) {
      const transitionError = validateStatusTransition(existing.status, validatedData.status);
      if (transitionError) {
        return NextResponse.json(
          { error: transitionError },
          { status: 409 }
        );
      }
    }

    // Workflow enforcement:
    // - Tasks can only move to done from review.
    // - If an agent is trying to move review→done, it must be a master agent.
    if (validatedData.status === 'done') {
      if (existing.status !== 'review') {
        return NextResponse.json(
          { error: 'Invalid transition: tasks can only move to done from review' },
          { status: 409 }
        );
      }

      if (validatedData.updated_by_agent_id) {
        const updatingAgent = queryOne<Agent>(
          'SELECT is_master FROM agents WHERE id = ?',
          [validatedData.updated_by_agent_id]
        );

        if (!updatingAgent || !updatingAgent.is_master) {
          return NextResponse.json(
            { error: 'Forbidden: only the master agent can approve tasks' },
            { status: 403 }
          );
        }
      }

      if (!taskHasConcreteDeliverables(id)) {
        return NextResponse.json(
          { error: 'Cannot approve task without at least one concrete deliverable' },
          { status: 409 }
        );
      }
    }

    if (validatedData.title !== undefined) {
      updates.push('title = ?');
      values.push(validatedData.title);
    }
    if (validatedData.description !== undefined) {
      updates.push('description = ?');
      values.push(validatedData.description);
    }
    // Track if we need to dispatch task
    let shouldDispatch = false;

    // Handle status change
    if (validatedData.status !== undefined && validatedData.status !== existing.status) {
      updates.push('status = ?');
      values.push(validatedData.status);

      // Auto-dispatch when moving to assigned
      if (validatedData.status === 'assigned' && existing.assigned_agent_id) {
        shouldDispatch = true;
      }

      // Log status change event
      const eventType = validatedData.status === 'done' ? 'task_completed' : 'task_status_changed';
      run(
        `INSERT INTO events (id, type, task_id, message, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [uuidv4(), eventType, id, `Task "${existing.title}" moved to ${validatedData.status}`, now]
      );

      const statusStep =
        validatedData.status === 'review'
          ? 'review'
          : validatedData.status === 'assigned'
            ? 'assigned'
            : validatedData.status === 'in_progress'
              ? 'dispatch'
              : validatedData.status === 'blocked'
                ? 'blocked'
              : validatedData.status === 'done'
                ? 'completed'
                : 'updated';

      run(
        `INSERT INTO task_activities (id, task_id, agent_id, activity_type, message, metadata, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          id,
          existing.assigned_agent_id,
          validatedData.status === 'done' ? 'completed' : 'status_changed',
          `Moved to ${validatedData.status.replace('_', ' ')}`,
          JSON.stringify({ step: statusStep, from: existing.status, to: validatedData.status }),
          now,
        ]
      );
    }

    // Handle assignment change
    if (validatedData.assigned_agent_id !== undefined && validatedData.assigned_agent_id !== existing.assigned_agent_id) {
      updates.push('assigned_agent_id = ?');
      values.push(validatedData.assigned_agent_id);

      if (validatedData.assigned_agent_id) {
        const agent = queryOne<Agent>('SELECT name FROM agents WHERE id = ?', [validatedData.assigned_agent_id]);
        if (agent) {
          run(
            `INSERT INTO events (id, type, agent_id, task_id, message, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [uuidv4(), 'task_assigned', validatedData.assigned_agent_id, id, `"${existing.title}" assigned to ${agent.name}`, now]
          );

          run(
            `INSERT INTO task_activities (id, task_id, agent_id, activity_type, message, metadata, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              uuidv4(),
              id,
              validatedData.assigned_agent_id,
              'status_changed',
              `Handoff to ${agent.name}`,
              JSON.stringify({ step: 'handoff', previous_agent_id: existing.assigned_agent_id || null }),
              now,
            ]
          );

          // Auto-dispatch if already in assigned status or being assigned now
          if (existing.status === 'assigned' || validatedData.status === 'assigned') {
            shouldDispatch = true;
          }
        }
      }
    }

    if (updates.length === 0) {
      return NextResponse.json({ error: 'No updates provided' }, { status: 400 });
    }

    updates.push('updated_at = ?');
    values.push(now);
    values.push(id);
    values.push(existing.updated_at);

    // Optimistic locking: only update if the row hasn't been modified since we read it
    const result = run(`UPDATE tasks SET ${updates.join(', ')} WHERE id = ? AND updated_at = ?`, values);
    if (result.changes === 0) {
      return NextResponse.json(
        { error: 'Conflict: task was modified by another request. Please retry.' },
        { status: 409 }
      );
    }

    // Fetch updated task with all joined fields
    const task = queryOne<Task>(
      `SELECT t.*,
        aa.name as assigned_agent_name,
        aa.avatar_emoji as assigned_agent_emoji,
        ca.name as created_by_agent_name,
        ca.avatar_emoji as created_by_agent_emoji
       FROM tasks t
       LEFT JOIN agents aa ON t.assigned_agent_id = aa.id
       LEFT JOIN agents ca ON t.created_by_agent_id = ca.id
       WHERE t.id = ?`,
      [id]
    );

    // Broadcast task update via SSE
    if (task) {
      broadcast({
        type: 'task_updated',
        payload: task,
      });
    }

    // Trigger auto-dispatch if needed
    if (shouldDispatch) {
      // Call dispatch endpoint asynchronously (don't wait for response)
      const url = `${getMissionControlUrl()}/api/tasks/${id}/dispatch`;
      fetchWithRetry(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        label: `auto-dispatch(${id})`,
      });
    }

    return NextResponse.json(task);
  } catch (error) {
    console.error('Failed to update task:', error);
    return NextResponse.json({ error: 'Failed to update task' }, { status: 500 });
  }
}

// DELETE /api/tasks/[id] - Delete a task
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const existing = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [id]);

    if (!existing) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    }

    const taskTree = queryAll<{ id: string }>(
      `WITH RECURSIVE task_tree(id) AS (
         SELECT id
         FROM tasks
         WHERE id = ?
         UNION ALL
         SELECT child.id
         FROM tasks child
         INNER JOIN task_tree parent ON child.parent_task_id = parent.id
       )
       SELECT id FROM task_tree`,
      [id]
    );
    const deletedTaskIds = taskTree.map((task) => task.id);
    const placeholders = deletedTaskIds.map(() => '?').join(', ');

    transaction(() => {
      // Delete or nullify related records first for the full task tree.
      // task_activities and task_deliverables cascade automatically.
      run(`DELETE FROM openclaw_sessions WHERE task_id IN (${placeholders})`, deletedTaskIds);
      run(`DELETE FROM events WHERE task_id IN (${placeholders})`, deletedTaskIds);
      run(`UPDATE conversations SET task_id = NULL WHERE task_id IN (${placeholders})`, deletedTaskIds);

      // Delete the root task; descendants are removed via parent_task_id ON DELETE CASCADE.
      run('DELETE FROM tasks WHERE id = ?', [id]);
    });

    for (const deletedTaskId of deletedTaskIds) {
      broadcast({
        type: 'task_deleted',
        payload: { id: deletedTaskId },
      });
    }

    return NextResponse.json({ success: true, deleted_task_ids: deletedTaskIds });
  } catch (error) {
    console.error('Failed to delete task:', error);
    return NextResponse.json({ error: 'Failed to delete task' }, { status: 500 });
  }
}
