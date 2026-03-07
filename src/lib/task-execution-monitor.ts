import { queryAll, queryOne, run } from '@/lib/db';
import { getOpenClawClient } from '@/lib/openclaw/client';
import { extractJSON, getAssistantMessagesFromOpenClaw, type OpenClawAssistantMessage } from '@/lib/planning-utils';
import {
  DEFAULT_MAX_REVIEW_ROUNDS,
  broadcastTaskUpdate,
  moveTaskToBlocked,
  queueTaskDispatch,
  taskHasConcreteDeliverables,
} from '@/lib/task-workflow';
import type { Agent, OpenClawSession, Task, TaskDeliverable } from '@/lib/types';

const MONITOR_INTERVAL_MS = parseInt(process.env.TASK_MONITOR_INTERVAL_MS || '5000', 10);
const MONITOR_TIMEOUT_MS = parseInt(process.env.TASK_MONITOR_TIMEOUT_MS || '900000', 10);
const REVIEW_MONITOR_TIMEOUT_MS = parseInt(process.env.TASK_REVIEW_MONITOR_TIMEOUT_MS || '300000', 10);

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
  tests?: Array<{
    name?: string;
    status?: string;
    details?: string;
  }>;
  blockers?: string[];
};

type ReviewPayload = {
  status?: string;
  summary?: string;
  feedback?: string;
  missing_deliverables?: string[];
};

type MonitorState = {
  sessionKey: string;
  openclawSessionId: string;
  taskId: string;
  agentId: string;
  baselineLastAssistantKey: string | null;
  startedAt: number;
  timer: NodeJS.Timeout | null;
};

const GLOBAL_MONITOR_KEY = '__mc_task_execution_monitors__';
const GLOBAL_REVIEW_MONITOR_KEY = '__mc_task_review_monitors__';

function getMonitorRegistry(globalKey: string): Map<string, MonitorState> {
  const globalState = globalThis as Record<string, unknown>;
  if (!(globalKey in globalState)) {
    globalState[globalKey] = new Map<string, MonitorState>();
  }
  return globalState[globalKey] as Map<string, MonitorState>;
}

function stopMonitor(taskId: string, globalKey: string): void {
  const monitors = getMonitorRegistry(globalKey);
  const state = monitors.get(taskId);
  if (state?.timer) {
    clearInterval(state.timer);
  }
  monitors.delete(taskId);
}

function getAssistantMessageKey(message: {
  content: string;
  timestamp?: number;
  stopReason?: string;
  errorMessage?: string;
}): string {
  return `${message.timestamp ?? 'no-ts'}:${message.stopReason ?? 'no-stop'}:${message.errorMessage ?? 'no-error'}:${message.content}`;
}

function getAssistantErrorReason(message: OpenClawAssistantMessage): string | null {
  if (message.errorMessage?.trim()) {
    return message.errorMessage.trim();
  }

  if ((message.stopReason || '').toLowerCase() === 'error') {
    return 'Assistant session stopped with an error before returning a structured response.';
  }

  return null;
}

function finalizeOpenClawSession(params: {
  taskId: string;
  agentId: string;
  openclawSessionId: string;
}): void {
  const now = new Date().toISOString();
  run(
    `UPDATE openclaw_sessions
     SET status = ?, task_id = ?, ended_at = ?, updated_at = ?
     WHERE openclaw_session_id = ?`,
    ['completed', params.taskId, now, now, params.openclawSessionId]
  );
  run(
    'UPDATE agents SET status = ?, updated_at = ? WHERE id = ?',
    ['standby', now, params.agentId]
  );
}

function moveTaskToBlockedFromAssistantError(params: {
  taskId: string;
  agentId: string;
  openclawSessionId: string;
  message: OpenClawAssistantMessage;
  phase: 'execution' | 'review';
}): void {
  const reason = getAssistantErrorReason(params.message);
  if (!reason) {
    return;
  }

  finalizeOpenClawSession({
    taskId: params.taskId,
    agentId: params.agentId,
    openclawSessionId: params.openclawSessionId,
  });

  moveTaskToBlocked({
    taskId: params.taskId,
    agentId: params.agentId,
    reason:
      params.phase === 'review'
        ? `Main review failed: ${reason}`
        : `Agent execution failed: ${reason}`,
    metadata: {
      step: params.phase,
      openclaw_session_id: params.openclawSessionId,
      stop_reason: params.message.stopReason || null,
      error_message: params.message.errorMessage || null,
      assistant_content: params.message.content || null,
    },
  });
}

function buildMainReviewSessionKey(taskId: string): string {
  return `agent:main:review:${taskId}`;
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

function parseReviewMessage(content: string): ReviewPayload | null {
  const parsed = extractJSON(content) as ReviewPayload | null;
  if (!parsed || typeof parsed !== 'object') {
    return null;
  }

  if (!parsed.status && !parsed.summary && !parsed.feedback) {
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

function normalizeReviewStatus(status?: string): 'approved' | 'revision_required' | 'ignore' {
  const normalized = (status || '').toLowerCase();
  if (['approved', 'approve', 'done', 'completed'].includes(normalized)) {
    return 'approved';
  }
  if (['needs_revision', 'revision_required', 'rejected', 'review', 'changes_requested', 'failed', 'blocked'].includes(normalized)) {
    return 'revision_required';
  }
  return 'ignore';
}

function getMasterAgent(): Agent | null {
  return queryOne<Agent>(
    `SELECT * FROM agents
     WHERE is_master = 1
     AND status != 'offline'
     ORDER BY created_at ASC
     LIMIT 1`
  ) || null;
}

function markTaskReviewRequested(params: {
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
        tests: params.payload.tests || [],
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
    `UPDATE tasks
     SET status = ?, review_feedback = NULL, updated_at = ?
     WHERE id = ?`,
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
      'task_status_changed',
      params.agentId,
      params.taskId,
      `Specialist work finished and moved task to review: ${summary}`,
      now,
    ]
  );

  broadcastTaskUpdate(params.taskId);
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

  broadcastTaskUpdate(params.taskId);
}

export async function startAutomatedMainReview(taskId: string, extraContext?: string): Promise<void> {
  const task = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [taskId]);
  const mainAgent = getMasterAgent();
  if (!task || !mainAgent || task.status !== 'review') {
    return;
  }

  const deliverables = queryAll<TaskDeliverable>(
    `SELECT * FROM task_deliverables
     WHERE task_id = ?
     ORDER BY created_at ASC`,
    [taskId]
  );
  const latestCompletion = queryOne<{ message: string }>(
    `SELECT message
     FROM task_activities
     WHERE task_id = ?
     AND activity_type = 'completed'
     ORDER BY created_at DESC
     LIMIT 1`,
    [taskId]
  );

  const client = getOpenClawClient();
  if (!client.isConnected()) {
    await client.connect();
  }

  const sessionKey = buildMainReviewSessionKey(taskId);
  const existingMessages = await getAssistantMessagesFromOpenClaw(sessionKey);
  const latestAssistant = existingMessages[existingMessages.length - 1];
  const baselineLastAssistantKey = latestAssistant
    ? getAssistantMessageKey(latestAssistant)
    : null;

  const reviewSession = queryOne<OpenClawSession>(
    `SELECT * FROM openclaw_sessions
     WHERE task_id = ?
     AND agent_id = ?
     AND session_type = ?
     AND status = ?`,
    [taskId, mainAgent.id, 'review', 'active']
  );
  const now = new Date().toISOString();

  if (!reviewSession) {
    run(
      `INSERT INTO openclaw_sessions (id, agent_id, openclaw_session_id, channel, status, session_type, task_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), mainAgent.id, sessionKey, 'mission-control', 'active', 'review', taskId, now, now]
    );
  } else {
    run(
      `UPDATE openclaw_sessions
       SET openclaw_session_id = ?, status = ?, updated_at = ?
       WHERE id = ?`,
      [sessionKey, 'active', now, reviewSession.id]
    );
  }

  const reviewPrompt = `You are the main orchestrator reviewing a specialist deliverable.

Task ID: ${task.id}
Title: ${task.title}
${task.description ? `Description: ${task.description}` : 'Description: (none)'}

Specialist completion summary:
${latestCompletion?.message || 'No specialist completion message was recorded.'}

Deliverables:
${deliverables.length > 0
    ? deliverables.map((deliverable, index) => `${index + 1}. [${deliverable.deliverable_type}] ${deliverable.title}${deliverable.path ? ` @ ${deliverable.path}` : ''}${deliverable.description ? ` - ${deliverable.description}` : ''}`).join('\n')
    : '- None'}

${extraContext ? `Additional orchestration context:\n${extraContext}\n` : ''}

Review rules:
- Approve only if there is concrete output, it matches the request, and key deliverables are present.
- There must be at least one concrete deliverable before you approve.
- If anything important is missing or inconsistent, do not approve.
- Do not do the specialist work yourself.
- Current review round: ${task.review_round || 0} of ${task.max_review_rounds || DEFAULT_MAX_REVIEW_ROUNDS}.

Reply with valid JSON only:
{
  "status": "approved" | "needs_revision",
  "summary": "brief decision",
  "feedback": "why you approved or what must be corrected",
  "missing_deliverables": []
}`;

  await client.call('chat.send', {
    sessionKey,
    message: reviewPrompt,
    idempotencyKey: `review-${taskId}-${Date.now()}`,
  });

  void startMainReviewMonitor({
    taskId,
    agentId: mainAgent.id,
    sessionKey,
    openclawSessionId: sessionKey,
    baselineLastAssistantKey,
  });
}

function completeMainReview(params: {
  taskId: string;
  agentId: string;
  openclawSessionId: string;
  payload: ReviewPayload;
}): void {
  if (!taskHasConcreteDeliverables(params.taskId)) {
    requestRevisionFromMain({
      taskId: params.taskId,
      agentId: params.agentId,
      openclawSessionId: params.openclawSessionId,
      payload: {
        status: 'needs_revision',
        summary: 'Main approval overridden because the task has no concrete deliverables.',
        feedback: 'Add at least one concrete deliverable before resubmitting for review.',
        missing_deliverables: ['At least one concrete deliverable is required'],
      },
    });
    return;
  }

  const now = new Date().toISOString();
  const summary = params.payload.summary || 'Approved by main';
  const feedback = params.payload.feedback || summary;

  run(
    `UPDATE tasks
     SET status = ?, review_feedback = NULL, updated_at = ?
     WHERE id = ?`,
    ['done', now, params.taskId]
  );
  run(
    `UPDATE openclaw_sessions
     SET status = ?, task_id = ?, ended_at = ?, updated_at = ?
     WHERE openclaw_session_id = ?`,
    ['completed', params.taskId, now, now, params.openclawSessionId]
  );
  run(
    `INSERT INTO task_activities (id, task_id, agent_id, activity_type, message, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      params.taskId,
      params.agentId,
      'completed',
      `Approved by main: ${summary}`,
      JSON.stringify({
        step: 'review',
        decision: 'approved',
        feedback,
      }),
      now,
    ]
  );
  run(
    `INSERT INTO events (id, type, agent_id, task_id, message, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      'task_completed',
      params.agentId,
      params.taskId,
      `Main approved task and moved it to done: ${summary}`,
      now,
    ]
  );

  broadcastTaskUpdate(params.taskId);
}

function requestRevisionFromMain(params: {
  taskId: string;
  agentId: string;
  openclawSessionId: string;
  payload: ReviewPayload;
}): void {
  const task = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [params.taskId]);
  if (!task) {
    return;
  }

  const now = new Date().toISOString();
  const summary = params.payload.summary || 'Main requested revisions';
  const feedback = params.payload.feedback || summary;
  const nextReviewRound = (task.review_round || 0) + 1;
  const maxReviewRounds = task.max_review_rounds || DEFAULT_MAX_REVIEW_ROUNDS;

  run(
    `UPDATE openclaw_sessions
     SET status = ?, task_id = ?, ended_at = ?, updated_at = ?
     WHERE openclaw_session_id = ?`,
    ['completed', params.taskId, now, now, params.openclawSessionId]
  );
  run(
    `INSERT INTO task_activities (id, task_id, agent_id, activity_type, message, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      params.taskId,
      params.agentId,
      'status_changed',
      `Main requested revisions: ${summary}`,
      JSON.stringify({
        step: 'review',
        decision: 'needs_revision',
        feedback,
        missing_deliverables: params.payload.missing_deliverables || [],
      }),
      now,
    ]
  );

  if (!task.assigned_agent_id) {
    moveTaskToBlocked({
      taskId: params.taskId,
      agentId: params.agentId,
      reason: `Main requested revisions but the task has no assigned specialist. Feedback: ${feedback}`,
      metadata: {
        step: 'review',
        decision: 'needs_revision',
        review_round: nextReviewRound,
        max_review_rounds: maxReviewRounds,
      },
    });
    return;
  }

  const assignedAgent = queryOne<Pick<Agent, 'id' | 'is_master'>>(
    'SELECT id, is_master FROM agents WHERE id = ?',
    [task.assigned_agent_id]
  );
  if (!assignedAgent || assignedAgent.is_master) {
    moveTaskToBlocked({
      taskId: params.taskId,
      agentId: params.agentId,
      reason: `Main requested revisions but the task is owned by an orchestrator-only agent. Feedback: ${feedback}`,
      metadata: {
        step: 'review',
        decision: 'needs_revision',
        review_round: nextReviewRound,
        max_review_rounds: maxReviewRounds,
      },
    });
    return;
  }

  if (nextReviewRound > maxReviewRounds) {
    moveTaskToBlocked({
      taskId: params.taskId,
      agentId: params.agentId,
      reason: `Maximum review rounds reached (${maxReviewRounds}). Last feedback: ${feedback}`,
      metadata: {
        step: 'review',
        decision: 'max_review_rounds_exceeded',
        review_round: nextReviewRound,
        max_review_rounds: maxReviewRounds,
        missing_deliverables: params.payload.missing_deliverables || [],
      },
    });
    return;
  }

  run(
    `UPDATE tasks
     SET status = ?,
         review_round = ?,
         max_review_rounds = ?,
         review_feedback = ?,
         updated_at = ?
     WHERE id = ?`,
    ['assigned', nextReviewRound, maxReviewRounds, feedback, now, params.taskId]
  );
  run(
    `INSERT INTO events (id, type, agent_id, task_id, message, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      'task_status_changed',
      params.agentId,
      params.taskId,
      `Main requested revisions and re-assigned task to the specialist: ${summary}`,
      now,
    ]
  );

  broadcastTaskUpdate(params.taskId);
  queueTaskDispatch(params.taskId);
}

function markMainReviewTimeout(params: {
  taskId: string;
  agentId: string;
  openclawSessionId: string;
}): void {
  const now = new Date().toISOString();
  run(
    `UPDATE openclaw_sessions
     SET status = ?, task_id = ?, ended_at = ?, updated_at = ?
     WHERE openclaw_session_id = ?`,
    ['completed', params.taskId, now, now, params.openclawSessionId]
  );
  run(
    `INSERT INTO task_activities (id, task_id, agent_id, activity_type, message, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      params.taskId,
      params.agentId,
      'status_changed',
      'Main review timed out; task remains in review.',
      JSON.stringify({
        step: 'review',
        timeout: true,
      }),
      now,
    ]
  );

  broadcastTaskUpdate(params.taskId);
}

function startMainReviewMonitor(params: {
  taskId: string;
  agentId: string;
  sessionKey: string;
  openclawSessionId: string;
  baselineLastAssistantKey: string | null;
}): void {
  stopMonitor(params.taskId, GLOBAL_REVIEW_MONITOR_KEY);

  const registry = getMonitorRegistry(GLOBAL_REVIEW_MONITOR_KEY);
  const state: MonitorState = {
    ...params,
    startedAt: Date.now(),
    timer: null,
  };

  state.timer = setInterval(async () => {
    try {
      const task = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [params.taskId]);
      if (!task || ['done', 'blocked', 'archived'].includes(task.status)) {
        stopMonitor(params.taskId, GLOBAL_REVIEW_MONITOR_KEY);
        return;
      }

      const assistantMessages = await getAssistantMessagesFromOpenClaw(params.sessionKey);
      const latestAssistant = assistantMessages[assistantMessages.length - 1];
      const latestAssistantKey = latestAssistant
        ? getAssistantMessageKey(latestAssistant)
        : null;

      if (!latestAssistantKey || latestAssistantKey === state.baselineLastAssistantKey) {
        if (Date.now() - state.startedAt > REVIEW_MONITOR_TIMEOUT_MS) {
          markMainReviewTimeout({
            taskId: params.taskId,
            agentId: params.agentId,
            openclawSessionId: params.openclawSessionId,
          });
          stopMonitor(params.taskId, GLOBAL_REVIEW_MONITOR_KEY);
        }
        return;
      }

      const baselineIndex = state.baselineLastAssistantKey
        ? assistantMessages.findIndex((msg) => getAssistantMessageKey(msg) === state.baselineLastAssistantKey)
        : -1;
      const newMessages =
        baselineIndex >= 0
          ? assistantMessages.slice(baselineIndex + 1)
          : latestAssistant
            ? [latestAssistant]
            : [];

      for (const msg of newMessages) {
        if (getAssistantErrorReason(msg)) {
          moveTaskToBlockedFromAssistantError({
            taskId: params.taskId,
            agentId: params.agentId,
            openclawSessionId: params.openclawSessionId,
            message: msg,
            phase: 'review',
          });
          stopMonitor(params.taskId, GLOBAL_REVIEW_MONITOR_KEY);
          return;
        }

        const decision = parseReviewMessage(msg.content);
        if (!decision) {
          state.baselineLastAssistantKey = getAssistantMessageKey(msg);
          continue;
        }

        const normalizedDecision = normalizeReviewStatus(decision.status);
        if (normalizedDecision === 'approved') {
          completeMainReview({
            taskId: params.taskId,
            agentId: params.agentId,
            openclawSessionId: params.openclawSessionId,
            payload: decision,
          });
          stopMonitor(params.taskId, GLOBAL_REVIEW_MONITOR_KEY);
          return;
        }

        if (normalizedDecision === 'revision_required') {
          requestRevisionFromMain({
            taskId: params.taskId,
            agentId: params.agentId,
            openclawSessionId: params.openclawSessionId,
            payload: decision,
          });
          stopMonitor(params.taskId, GLOBAL_REVIEW_MONITOR_KEY);
          return;
        }

        state.baselineLastAssistantKey = getAssistantMessageKey(msg);
      }

      state.baselineLastAssistantKey = latestAssistantKey;
    } catch (error) {
      console.error('[Task Review Monitor] Poll error:', error);
    }
  }, MONITOR_INTERVAL_MS);

  registry.set(params.taskId, state);
}

export async function startTaskExecutionMonitor(params: {
  taskId: string;
  agentId: string;
  sessionKey: string;
  openclawSessionId: string;
  baselineLastAssistantKey: string | null;
}): Promise<void> {
  stopMonitor(params.taskId, GLOBAL_MONITOR_KEY);

  const registry = getMonitorRegistry(GLOBAL_MONITOR_KEY);
  const state: MonitorState = {
    ...params,
    startedAt: Date.now(),
    timer: null,
  };

  state.timer = setInterval(async () => {
    try {
      const task = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [params.taskId]);
      if (!task || ['review', 'done', 'blocked', 'archived'].includes(task.status)) {
        stopMonitor(params.taskId, GLOBAL_MONITOR_KEY);
        return;
      }

      const assistantMessages = await getAssistantMessagesFromOpenClaw(params.sessionKey);
      const latestAssistant = assistantMessages[assistantMessages.length - 1];
      const latestAssistantKey = latestAssistant
        ? getAssistantMessageKey(latestAssistant)
        : null;

      if (!latestAssistantKey || latestAssistantKey === state.baselineLastAssistantKey) {
        if (Date.now() - state.startedAt > MONITOR_TIMEOUT_MS) {
          markTaskMonitorTimeout({
            taskId: params.taskId,
            agentId: params.agentId,
            openclawSessionId: params.openclawSessionId,
          });
          stopMonitor(params.taskId, GLOBAL_MONITOR_KEY);
        }
        return;
      }

      const baselineIndex = state.baselineLastAssistantKey
        ? assistantMessages.findIndex((msg) => getAssistantMessageKey(msg) === state.baselineLastAssistantKey)
        : -1;
      const newMessages =
        baselineIndex >= 0
          ? assistantMessages.slice(baselineIndex + 1)
          : latestAssistant
            ? [latestAssistant]
            : [];

      for (const msg of newMessages) {
        if (getAssistantErrorReason(msg)) {
          moveTaskToBlockedFromAssistantError({
            taskId: params.taskId,
            agentId: params.agentId,
            openclawSessionId: params.openclawSessionId,
            message: msg,
            phase: 'execution',
          });
          stopMonitor(params.taskId, GLOBAL_MONITOR_KEY);
          return;
        }

        const completion = parseCompletionMessage(msg.content);
        if (!completion) {
          state.baselineLastAssistantKey = getAssistantMessageKey(msg);
          continue;
        }

        if (normalizeCompletionStatus(completion.status) === 'review') {
          markTaskReviewRequested({
            taskId: params.taskId,
            agentId: params.agentId,
            openclawSessionId: params.openclawSessionId,
            payload: completion,
            rawMessage: msg.content,
          });
          stopMonitor(params.taskId, GLOBAL_MONITOR_KEY);
          void startAutomatedMainReview(params.taskId);
          return;
        }

        state.baselineLastAssistantKey = getAssistantMessageKey(msg);
      }

      state.baselineLastAssistantKey = latestAssistantKey;
    } catch (error) {
      console.error('[Task Monitor] Poll error:', error);
    }
  }, MONITOR_INTERVAL_MS);

  registry.set(params.taskId, state);
}
