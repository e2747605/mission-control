import { NextRequest, NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import { queryOne, queryAll, run } from '@/lib/db';
import { getOpenClawClient } from '@/lib/openclaw/client';
import { broadcast } from '@/lib/events';
import { getProjectsPath } from '@/lib/config';
import { getMessagesFromOpenClaw } from '@/lib/planning-utils';
import { DEFAULT_MAX_DISPATCH_ATTEMPTS, moveTaskToBlocked } from '@/lib/task-workflow';
import { startTaskExecutionMonitor } from '@/lib/task-execution-monitor';
import type { Task, Agent, OpenClawSession } from '@/lib/types';

interface RouteParams {
  params: Promise<{ id: string }>;
}

function slugifyAgentName(agentName: string): string {
  const slug = agentName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return slug;
}

function buildTaskSessionKey(agentName: string, taskId: string): string {
  return `agent:${slugifyAgentName(agentName)}:task:${taskId}`;
}

/**
 * POST /api/tasks/[id]/dispatch
 * 
 * Dispatches a task to its assigned agent's OpenClaw session.
 * Creates session if needed, sends task details to agent.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;

    // Get task with agent info
    const task = queryOne<Task & { assigned_agent_name?: string; workspace_id: string }>(
      `SELECT t.*, a.name as assigned_agent_name, a.is_master
       FROM tasks t
       LEFT JOIN agents a ON t.assigned_agent_id = a.id
       WHERE t.id = ?`,
      [id]
    );

    if (!task) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    }

    if (!task.assigned_agent_id) {
      return NextResponse.json(
        { error: 'Task has no assigned agent' },
        { status: 400 }
      );
    }

    if (['done', 'blocked', 'archived'].includes(task.status)) {
      return NextResponse.json(
        { error: `Task cannot be dispatched from status ${task.status}` },
        { status: 409 }
      );
    }

    // Get agent details
    const agent = queryOne<Agent>(
      'SELECT * FROM agents WHERE id = ?',
      [task.assigned_agent_id]
    );

    if (!agent) {
      return NextResponse.json({ error: 'Assigned agent not found' }, { status: 404 });
    }

    const maxDispatchAttempts = task.max_dispatch_attempts || DEFAULT_MAX_DISPATCH_ATTEMPTS;
    if ((task.dispatch_attempts || 0) >= maxDispatchAttempts) {
      moveTaskToBlocked({
        taskId: task.id,
        agentId: agent.id,
        reason: `Maximum dispatch attempts reached (${maxDispatchAttempts}).`,
        metadata: {
          step: 'dispatch',
          dispatch_attempts: task.dispatch_attempts || 0,
          max_dispatch_attempts: maxDispatchAttempts,
        },
      });
      return NextResponse.json(
        { error: 'Task exceeded maximum dispatch attempts and was moved to blocked' },
        { status: 409 }
      );
    }

    if (agent.is_master) {
      const availableSpecialists = queryAll<{
        id: string;
        name: string;
        role: string;
      }>(
        `SELECT id, name, role
         FROM agents
         WHERE is_master = 0
         AND workspace_id = ?
         AND status != 'offline'
         ORDER BY name ASC`,
        [task.workspace_id]
      );

      return NextResponse.json({
        success: false,
        error: 'Orchestrator execution is disabled',
        message: `${agent.name} is configured as an orchestrator only. It must delegate this task to a specialist agent or sub-agent and cannot execute it directly.`,
        available_specialists: availableSpecialists,
      }, { status: 409 });
    }

    // Connect to OpenClaw Gateway
    const client = getOpenClawClient();
    if (!client.isConnected()) {
      try {
        await client.connect();
      } catch (err) {
        console.error('Failed to connect to OpenClaw Gateway:', err);
        return NextResponse.json(
          { error: 'Failed to connect to OpenClaw Gateway' },
          { status: 503 }
        );
      }
    }

    // Get or create an isolated OpenClaw session for this task.
    let session = queryOne<OpenClawSession>(
      `SELECT *
       FROM openclaw_sessions
       WHERE task_id = ?
       AND agent_id = ?
       AND status = ?
       ORDER BY created_at DESC
       LIMIT 1`,
      [task.id, agent.id, 'active']
    );

    const now = new Date().toISOString();
    const sessionKey = buildTaskSessionKey(agent.name, task.id);

    if (!session) {
      // Create session record
      const sessionId = uuidv4();
      
      run(
        `INSERT INTO openclaw_sessions (id, agent_id, openclaw_session_id, channel, status, session_type, task_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [sessionId, agent.id, sessionKey, 'mission-control', 'active', 'task', task.id, now, now]
      );

      session = queryOne<OpenClawSession>(
        'SELECT * FROM openclaw_sessions WHERE id = ?',
        [sessionId]
      );

      // Log session creation
      run(
        `INSERT INTO events (id, type, agent_id, message, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [uuidv4(), 'agent_status_changed', agent.id, `${agent.name} session created`, now]
      );
    }

    if (!session) {
      return NextResponse.json(
        { error: 'Failed to create agent session' },
        { status: 500 }
      );
    }

    run(
      'UPDATE openclaw_sessions SET openclaw_session_id = ?, task_id = ?, status = ?, session_type = ?, updated_at = ? WHERE id = ?',
      [sessionKey, task.id, 'active', 'task', now, session.id]
    );

    // Get project path for deliverables
    const projectsPath = getProjectsPath();
    const projectDir = task.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const taskProjectDir = `${projectsPath}/${projectDir}`;
    const revisionFeedback = task.review_feedback?.trim();
    const taskMessage = `**NEW TASK ASSIGNED**

**Title:** ${task.title}
${task.description ? `**Description:** ${task.description}\n` : ''}
**Task ID:** ${task.id}
${revisionFeedback ? `**REVISION FEEDBACK FROM MAIN:** ${revisionFeedback}\n` : ''}

**OUTPUT DIRECTORY:** ${taskProjectDir}
Create this directory and save all deliverables there.

**IMPORTANT COMPLETION CONTRACT:**
When you finish, your FINAL reply must be valid JSON only (or a single \`\`\`json\`\`\` block) with this shape:
{
  "status": "completed" | "needs_review" | "failed",
  "summary": "brief factual summary",
  "activity_message": "what you did",
  "deliverables": [
    {
      "type": "file" | "url" | "artifact",
      "title": "deliverable title",
      "path": "${taskProjectDir}/filename.ext",
      "description": "optional description"
    }
  ],
  "tests": [
    {
      "name": "optional validation name",
      "status": "passed" | "failed" | "not_run",
      "details": "optional evidence"
    }
  ],
  "blockers": []
}

Rules:
- Do not claim success if a tool failed.
- If the task is blocked or incomplete, use "needs_review" or "failed" and explain the blocker.
- If you created no files, still include at least one artifact deliverable summarizing the result.
- If the file-writing tool rejects the OUTPUT DIRECTORY because it is outside your workspace, use shell/exec to create the file there instead of stopping.
- Do not rely on calling Mission Control APIs yourself; the system will capture your final JSON and update the task.

If you need help or clarification, ask the orchestrator.`;

    // Send message to agent's session using chat.send
    try {
      const existingMessages = await getMessagesFromOpenClaw(sessionKey);
      const latestAssistant = existingMessages[existingMessages.length - 1];
      const baselineLastAssistantKey = latestAssistant
        ? `${latestAssistant.timestamp ?? 'no-ts'}:${latestAssistant.content}`
        : null;
      await client.call('chat.send', {
        sessionKey,
        message: taskMessage,
        idempotencyKey: `dispatch-${task.id}-${Date.now()}`
      });

      // Update task status to in_progress
      run(
        `UPDATE tasks
         SET status = ?,
             dispatch_attempts = COALESCE(dispatch_attempts, 0) + 1,
             updated_at = ?
         WHERE id = ?`,
        ['in_progress', now, id]
      );

      // Broadcast task update
      const updatedTask = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [id]);
      if (updatedTask) {
        broadcast({
          type: 'task_updated',
          payload: updatedTask,
        });
      }

      void startTaskExecutionMonitor({
        taskId: task.id,
        agentId: agent.id,
        sessionKey,
        openclawSessionId: sessionKey,
        baselineLastAssistantKey,
      });

      // Update agent status to working
      run(
        'UPDATE agents SET status = ?, updated_at = ? WHERE id = ?',
        ['working', now, agent.id]
      );

      // Log dispatch event to events table
      const eventId = uuidv4();
      run(
        `INSERT INTO events (id, type, agent_id, task_id, message, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [eventId, 'task_dispatched', agent.id, task.id, `Task "${task.title}" dispatched to ${agent.name}`, now]
      );

      // Log dispatch activity to task_activities table (for Activity tab)
      const activityId = crypto.randomUUID();
      run(
        `INSERT INTO task_activities (id, task_id, agent_id, activity_type, message, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [activityId, task.id, agent.id, 'status_changed', `Task dispatched to ${agent.name} - Agent is now working on this task`, now]
      );

      return NextResponse.json({
        success: true,
        task_id: task.id,
        agent_id: agent.id,
        session_id: sessionKey,
        message: 'Task dispatched to agent'
      });
    } catch (err) {
      console.error('Failed to send message to agent:', err);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }
  } catch (error) {
    console.error('Failed to dispatch task:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
