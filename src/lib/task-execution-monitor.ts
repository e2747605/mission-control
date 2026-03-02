import { queryOne, run } from '@/lib/db';
import { broadcast } from '@/lib/events';
import { extractJSON, getMessagesFromOpenClaw } from '@/lib/planning-utils';
import type { Task } from '@/lib/types';

const MONITOR_INTERVAL_MS = parseInt(process.env.TASK_MONITOR_INTERVAL_MS || '5000', 10);
const MONITOR_TIMEOUT_MS = parseInt(process.env.TASK_MONITOR_TIMEOUT_MS || '900000', 10);

type CompletionPayload = {
  status?: string;
  summary?: string;
  activity_message?: string;
  deliverables?: Array<{
    type?: 'file' | 'url' | 'artifact';
    title?: string;
    path?: string;
    description?: string;
  }>;
  blockers?: string[];
};

type MonitorState = {
  sessionKey: string;
  openclawSessionId: string;
  taskId: string;
  agentId: string;
  baselineAssistantCount: number;
  startedAt: number;
  timer: NodeJS.Timeout | null;
};

const GLOBAL_MONITOR_KEY = '__mc_task_execution_monitors__';

function getMonitorRegistry(): Map<string, MonitorState> {
  const globalState = globalThis as Record<string, unknown>;
  if (!(GLOBAL_MONITOR_KEY in globalState)) {
    globalState[GLOBAL_MONITOR_KEY] = new Map<string, MonitorState>();
  }
  return globalState[GLOBAL_MONITOR_KEY] as Map<string, MonitorState>;
}

function stopMonitor(taskId: string): void {
  const monitors = getMonitorRegistry();
  const state = monitors.get(taskId);
  if (state?.timer) {
    clearInterval(state.timer);
  }
  monitors.delete(taskId);
}

function parseCompletionMessage(content: string): CompletionPayload | null {
  const taskCompleteMatch = content.match(/TASK_COMPLETE:\s*(.+)/i);
  if (taskCompleteMatch) {
    return {
      status: 'completed',
      summary: taskCompleteMatch[1].trim(),
      activity_message: taskCompleteMatch[1].trim(),
      deliverables: [
        {
          type: 'artifact',
          title: 'Agent completion summary',
          description: taskCompleteMatch[1].trim(),
        },
      ],
    };
  }

  const parsed = extractJSON(content) as CompletionPayload | null;
  if (!parsed || typeof parsed !== 'object') {
    return null;
  }

  if (!parsed.status && !parsed.summary) {
    return null;
  }

  return parsed;
}

function normalizeCompletionStatus(status?: string): 'review' | 'ignore' {
  const normalized = (status || '').toLowerCase();
  if (['complete', 'completed', 'done', 'needs_review', 'review', 'failed', 'blocked'].includes(normalized)) {
    return 'review';
  }
  return 'ignore';
}

function completeTaskInMissionControl(params: {
  taskId: string;
  agentId: string;
  openclawSessionId: string;
  payload: CompletionPayload;
  rawMessage: string;
}): void {
  const now = new Date().toISOString();
  const task = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [params.taskId]);
  if (!task) {
    return;
  }

  const summary =
    params.payload.summary ||
    params.payload.activity_message ||
    params.rawMessage.slice(0, 500);

  run(
    `INSERT INTO task_activities (id, task_id, agent_id, activity_type, message, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      params.taskId,
      params.agentId,
      'completed',
      params.payload.activity_message || summary,
      JSON.stringify({
        source: 'task_execution_monitor',
        openclaw_session_id: params.openclawSessionId,
        blockers: params.payload.blockers || [],
      }),
      now,
    ]
  );

  const deliverables = params.payload.deliverables && params.payload.deliverables.length > 0
    ? params.payload.deliverables
    : [
        {
          type: 'artifact' as const,
          title: 'Agent completion summary',
          description: summary,
        },
      ];

  for (const deliverable of deliverables) {
    run(
      `INSERT INTO task_deliverables (id, task_id, deliverable_type, title, path, description, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        crypto.randomUUID(),
        params.taskId,
        deliverable.type || 'artifact',
        deliverable.title || 'Untitled deliverable',
        deliverable.path || null,
        deliverable.description || summary,
        now,
      ]
    );
  }

  run(
    'UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?',
    ['review', now, params.taskId]
  );
  run(
    'UPDATE agents SET status = ?, updated_at = ? WHERE id = ?',
    ['standby', now, params.agentId]
  );
  run(
    'UPDATE openclaw_sessions SET status = ?, task_id = ?, ended_at = ?, updated_at = ? WHERE openclaw_session_id = ?',
    ['completed', params.taskId, now, now, params.openclawSessionId]
  );
  run(
    `INSERT INTO events (id, type, agent_id, task_id, message, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      'task_completed',
      params.agentId,
      params.taskId,
      `Agent completed and moved task to review: ${summary}`,
      now,
    ]
  );

  const updatedTask = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [params.taskId]);
  if (updatedTask) {
    broadcast({ type: 'task_updated', payload: updatedTask });
  }
}

function markTaskMonitorTimeout(params: {
  taskId: string;
  agentId: string;
  openclawSessionId: string;
}): void {
  const now = new Date().toISOString();
  run(
    `INSERT INTO task_activities (id, task_id, agent_id, activity_type, message, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      params.taskId,
      params.agentId,
      'status_changed',
      'Execution monitor timed out waiting for structured completion from the agent.',
      JSON.stringify({
        source: 'task_execution_monitor',
        timeout: true,
        openclaw_session_id: params.openclawSessionId,
      }),
      now,
    ]
  );
  run(
    'UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?',
    ['review', now, params.taskId]
  );

  const updatedTask = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [params.taskId]);
  if (updatedTask) {
    broadcast({ type: 'task_updated', payload: updatedTask });
  }
}

export async function startTaskExecutionMonitor(params: {
  taskId: string;
  agentId: string;
  sessionKey: string;
  openclawSessionId: string;
  baselineAssistantCount: number;
}): Promise<void> {
  stopMonitor(params.taskId);

  const registry = getMonitorRegistry();
  const state: MonitorState = {
    ...params,
    startedAt: Date.now(),
    timer: null,
  };

  state.timer = setInterval(async () => {
    try {
      const task = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [params.taskId]);
      if (!task || ['review', 'done', 'archived'].includes(task.status)) {
        stopMonitor(params.taskId);
        return;
      }

      const assistantMessages = await getMessagesFromOpenClaw(params.sessionKey);
      const newMessages = assistantMessages.slice(state.baselineAssistantCount);

      for (const msg of newMessages) {
        const completion = parseCompletionMessage(msg.content);
        if (!completion) {
          continue;
        }

        if (normalizeCompletionStatus(completion.status) === 'review') {
          completeTaskInMissionControl({
            taskId: params.taskId,
            agentId: params.agentId,
            openclawSessionId: params.openclawSessionId,
            payload: completion,
            rawMessage: msg.content,
          });
          stopMonitor(params.taskId);
          return;
        }
      }

      if (Date.now() - state.startedAt > MONITOR_TIMEOUT_MS) {
        markTaskMonitorTimeout({
          taskId: params.taskId,
          agentId: params.agentId,
          openclawSessionId: params.openclawSessionId,
        });
        stopMonitor(params.taskId);
      }
    } catch (error) {
      console.error('[Task Monitor] Poll error:', error);
    }
  }, MONITOR_INTERVAL_MS);

  registry.set(params.taskId, state);
}
