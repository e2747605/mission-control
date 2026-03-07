import { queryAll, queryOne, run } from '@/lib/db';
import { getOpenClawClient } from '@/lib/openclaw/client';
import { extractJSON, getAssistantMessagesFromOpenClaw, type OpenClawAssistantMessage } from '@/lib/planning-utils';
import { startAutomatedMainReview } from '@/lib/task-execution-monitor';
import {
  DEFAULT_MAX_DISPATCH_ATTEMPTS,
  DEFAULT_MAX_REVIEW_ROUNDS,
  broadcastTaskUpdate,
  getTaskDeliverables,
  logTaskActivity,
  moveTaskToBlocked,
  queueTaskDispatch,
  waitForTaskTerminalStatus,
} from '@/lib/task-workflow';
import type { Agent, Task } from '@/lib/types';

const PLAN_TIMEOUT_MS = parseInt(process.env.COMPLEX_PLAN_TIMEOUT_MS || '120000', 10);
const POLL_INTERVAL_MS = parseInt(process.env.COMPLEX_STEP_POLL_INTERVAL_MS || '5000', 10);

type WorkflowStep = {
  id: string;
  title: string;
  specialist: string;
  instructions: string;
  depends_on?: string[];
  expected_deliverables?: string[];
};

type WorkflowPlan = {
  status?: string;
  summary?: string;
  final_output?: string;
  steps?: WorkflowStep[];
};

const GLOBAL_COMPLEX_TASK_KEY = '__mc_complex_task_orchestrators__';

function getComplexTaskRegistry(): Set<string> {
  const globalState = globalThis as Record<string, unknown>;
  if (!(GLOBAL_COMPLEX_TASK_KEY in globalState)) {
    globalState[GLOBAL_COMPLEX_TASK_KEY] = new Set<string>();
  }
  return globalState[GLOBAL_COMPLEX_TASK_KEY] as Set<string>;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function isOrchestratorSpecialist(value: string): boolean {
  const normalized = slugify(value);
  return ['main', 'orchestrator', 'master', 'coordinator'].some((candidate) => normalized === candidate || normalized.includes(candidate));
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
    return 'Assistant session stopped with an error before returning a workflow plan.';
  }

  return null;
}

function parseWorkflowPlan(content: string): WorkflowPlan | null {
  const parsed = extractJSON(content) as WorkflowPlan | null;
  if (!parsed || typeof parsed !== 'object') {
    return null;
  }
  if (!parsed.steps || !Array.isArray(parsed.steps) || parsed.steps.length === 0) {
    return null;
  }
  return parsed;
}

function getMasterAgent(workspaceId: string): Agent | null {
  return queryOne<Agent>(
    `SELECT * FROM agents
     WHERE workspace_id = ?
     AND is_master = 1
     AND status != 'offline'
     ORDER BY created_at ASC
     LIMIT 1`,
    [workspaceId]
  ) || null;
}

function findSpecialistAgent(workspaceId: string, specialist: string, instructions: string): Agent | null {
  const normalized = slugify(specialist);
  const exact = queryOne<Agent>(
    `SELECT *
     FROM agents
     WHERE workspace_id = ?
     AND is_master = 0
     AND (
       lower(name) = lower(?)
       OR lower(replace(name, ' ', '-')) = ?
       OR lower(role) = lower(?)
       OR lower(gateway_agent_id) = ?
     )
     ORDER BY created_at ASC
     LIMIT 1`,
    [workspaceId, specialist, normalized, specialist, normalized]
  );
  if (exact) {
    return exact;
  }

  const specialists = queryAll<Agent>(
    `SELECT *
     FROM agents
     WHERE workspace_id = ?
     AND is_master = 0
     ORDER BY created_at ASC`,
    [workspaceId]
  );
  const haystack = `${specialist}\n${instructions}`.toLowerCase();

  const keywordGroups: Array<{ agentNames: string[]; keywords: string[] }> = [
    {
      agentNames: ['researcher b2b', 'researcher-b2b', 'lider-sourcing'],
      keywords: ['buscar', 'investigar', 'research', 'linkedin', 'scrap', 'lead', 'listado', 'contacto'],
    },
    {
      agentNames: ['copywriter b2b', 'copywriter-b2b'],
      keywords: ['copy', 'redact', 'asunto', 'mensaje', 'email', 'contenido', 'outreach'],
    },
    {
      agentNames: ['dev-agent'],
      keywords: ['bug', 'fix', 'implement', 'codigo', 'code', 'api', 'script'],
    },
    {
      agentNames: ['qa lead', 'qa-lead'],
      keywords: ['qa', 'test', 'testing', 'review', 'regression', 'validar'],
    },
    {
      agentNames: ['cmo-agent'],
      keywords: ['marketing', 'campaign', 'campaña', 'ads', 'growth'],
    },
  ];

  let bestMatch: { agent: Agent; score: number } | null = null;
  for (const agent of specialists) {
    const normalizedName = agent.name.toLowerCase();
    let score = 0;
    for (const group of keywordGroups) {
      const nameMatches = group.agentNames.some((candidate) => normalizedName.includes(candidate));
      if (!nameMatches) {
        continue;
      }
      for (const keyword of group.keywords) {
        if (haystack.includes(keyword)) {
          score += 1;
        }
      }
    }
    if (score > 0 && (!bestMatch || score > bestMatch.score)) {
      bestMatch = { agent, score };
    }
  }

  return bestMatch?.agent || null;
}

function normalizeWorkflowStepSpecialist(workspaceId: string, step: WorkflowStep): { step: WorkflowStep; normalizedFrom?: string } {
  if (!isOrchestratorSpecialist(step.specialist)) {
    return { step };
  }

  const fallbackCandidates = ['secretaria-ejecutiva', 'copywriter-b2b', 'qa-lead'];
  for (const candidate of fallbackCandidates) {
    const agent = findSpecialistAgent(workspaceId, candidate, `${step.title}\n${step.instructions}`);
    if (agent) {
      return {
        step: {
          ...step,
          specialist: agent.name,
        },
        normalizedFrom: step.specialist,
      };
    }
  }

  throw new Error(`Workflow step "${step.title}" was assigned to orchestrator-only specialist "${step.specialist}" and no fallback specialist was found`);
}

function buildPlanningSessionKey(taskId: string): string {
  return `agent:main:orchestrate:${taskId}`;
}

async function waitForStructuredAssistantMessage<T>(
  sessionKey: string,
  baselineLastAssistantKey: string | null,
  timeoutMs: number,
  parser: (content: string) => T | null
): Promise<{ payload: T; rawMessage: string }> {
  const startedAt = Date.now();
  let baseline = baselineLastAssistantKey;

  while (Date.now() - startedAt < timeoutMs) {
    const assistantMessages = await getAssistantMessagesFromOpenClaw(sessionKey);
    const latestAssistant = assistantMessages[assistantMessages.length - 1];
    const latestAssistantKey = latestAssistant
      ? getAssistantMessageKey(latestAssistant)
      : null;

    if (!latestAssistantKey || latestAssistantKey === baseline) {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      continue;
    }

    const baselineIndex = baseline
      ? assistantMessages.findIndex((msg) => getAssistantMessageKey(msg) === baseline)
      : -1;
    const newMessages =
      baselineIndex >= 0
        ? assistantMessages.slice(baselineIndex + 1)
        : latestAssistant
          ? [latestAssistant]
          : [];

    for (const msg of newMessages) {
      const errorReason = getAssistantErrorReason(msg);
      if (errorReason) {
        throw new Error(`OpenClaw session error for ${sessionKey}: ${errorReason}`);
      }

      const payload = parser(msg.content);
      if (payload) {
        return { payload, rawMessage: msg.content };
      }
      baseline = getAssistantMessageKey(msg);
    }

    baseline = latestAssistantKey;
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }

  throw new Error(`Timed out waiting for structured response from session ${sessionKey}`);
}

function upsertSession(params: {
  agentId: string;
  taskId: string;
  sessionKey: string;
  sessionType: string;
}): void {
  const existing = queryOne<{ id: string }>(
    `SELECT id
     FROM openclaw_sessions
     WHERE openclaw_session_id = ?
     LIMIT 1`,
    [params.sessionKey]
  );
  const now = new Date().toISOString();

  if (existing) {
    run(
      `UPDATE openclaw_sessions
       SET agent_id = ?, task_id = ?, status = ?, session_type = ?, updated_at = ?
       WHERE id = ?`,
      [params.agentId, params.taskId, 'active', params.sessionType, now, existing.id]
    );
    return;
  }

  run(
    `INSERT INTO openclaw_sessions (id, agent_id, openclaw_session_id, channel, status, session_type, task_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [crypto.randomUUID(), params.agentId, params.sessionKey, 'mission-control', 'active', params.sessionType, params.taskId, now, now]
  );
}

function completeSession(sessionKey: string, taskId: string): void {
  const now = new Date().toISOString();
  run(
    `UPDATE openclaw_sessions
     SET status = ?, task_id = ?, ended_at = ?, updated_at = ?
     WHERE openclaw_session_id = ?`,
    ['completed', taskId, now, now, sessionKey]
  );
}

async function buildWorkflowPlan(task: Task & { workspace_id: string; description?: string }): Promise<WorkflowPlan> {
  const mainAgent = getMasterAgent(task.workspace_id);
  if (!mainAgent) {
    throw new Error('No master agent available for complex task orchestration');
  }

  const client = getOpenClawClient();
  if (!client.isConnected()) {
    await client.connect();
  }

  const sessionKey = buildPlanningSessionKey(task.id);
  upsertSession({
    agentId: mainAgent.id,
    taskId: task.id,
    sessionKey,
    sessionType: 'subagent',
  });

  const specialists = queryAll<Pick<Agent, 'name' | 'role'>>(
    `SELECT name, role
     FROM agents
     WHERE workspace_id = ?
     AND is_master = 0
     AND status != 'offline'
     ORDER BY name ASC`,
    [task.workspace_id]
  );
  const specialistList = specialists.length > 0
    ? specialists.map((agent) => `- ${agent.name}: ${agent.role}`).join('\n')
    : '- No specialists registered';

  const existingMessages = await getAssistantMessagesFromOpenClaw(sessionKey);
  const latestAssistant = existingMessages[existingMessages.length - 1];
  const baseline = latestAssistant
    ? getAssistantMessageKey(latestAssistant)
    : null;

  const prompt = `You are the main orchestrator. Build a workflow for this complex task.

Task ID: ${task.id}
Title: ${task.title}
Description: ${task.description || 'No description provided'}

Available specialists:
${specialistList}

Rules:
- Decompose the task into concrete specialized steps.
- Each step must be executable by one specialist.
- Use existing specialists when possible.
- Do not assign work to main.
- NEVER use "main", "orchestrator", or "master" as the specialist field of a step.
- Keep steps ordered for execution. Dependencies must point only to earlier step ids.
- Keep the workflow minimal but complete.

Reply with valid JSON only:
{
  "status": "planned",
  "summary": "brief workflow summary",
  "final_output": "what the merged final result should contain",
  "steps": [
    {
      "id": "step_1",
      "title": "short step title",
      "specialist": "existing specialist name or explicit role",
      "instructions": "specialist-specific instructions",
      "depends_on": [],
      "expected_deliverables": ["deliverable 1"]
    }
  ]
}`;

  await client.call('chat.send', {
    sessionKey,
    message: prompt,
    idempotencyKey: `complex-plan-${task.id}-${Date.now()}`,
  });

  try {
    const result = await waitForStructuredAssistantMessage(sessionKey, baseline, PLAN_TIMEOUT_MS, parseWorkflowPlan);
    return result.payload;
  } finally {
    completeSession(sessionKey, task.id);
  }
}

function buildWorkflowSubtaskTitle(step: WorkflowStep): string {
  return `[${step.id}] ${step.title}`;
}

function getWorkflowSubtask(parentTaskId: string, stepId: string): Task | null {
  return queryOne<Task>(
    `SELECT *
     FROM tasks
     WHERE parent_task_id = ?
     AND workflow_step_id = ?
     ORDER BY created_at ASC
     LIMIT 1`,
    [parentTaskId, stepId]
  ) || null;
}

function getLatestTaskSummary(taskId: string): string {
  const latestCompleted = queryOne<{ message?: string }>(
    `SELECT message
     FROM task_activities
     WHERE task_id = ?
     AND activity_type = 'completed'
     ORDER BY created_at DESC
     LIMIT 1`,
    [taskId]
  );

  if (latestCompleted?.message) {
    return latestCompleted.message;
  }

  const latestDeliverable = queryOne<{ title: string; description?: string | null }>(
    `SELECT title, description
     FROM task_deliverables
     WHERE task_id = ?
     ORDER BY created_at DESC
     LIMIT 1`,
    [taskId]
  );

  return latestDeliverable?.description || latestDeliverable?.title || 'No summary available';
}

function buildDependencySummaries(parentTaskId: string, dependencyIds?: string[]): string {
  if (!dependencyIds || dependencyIds.length === 0) {
    return '- None';
  }

  const summaries = dependencyIds.map((dependencyId) => {
    const dependencyTask = getWorkflowSubtask(parentTaskId, dependencyId);
    if (!dependencyTask) {
      throw new Error(`Missing dependency task for step "${dependencyId}"`);
    }
    if (dependencyTask.status !== 'done') {
      throw new Error(`Dependency step "${dependencyId}" is not done yet (current status: ${dependencyTask.status})`);
    }

    return `- ${dependencyId}: ${getLatestTaskSummary(dependencyTask.id)}`;
  });

  return summaries.join('\n');
}

function buildWorkflowSubtaskDescription(
  parentTask: Task & { workspace_id: string; description?: string },
  step: WorkflowStep,
  dependencySummaries: string
): string {
  return [
    `Parent task ID: ${parentTask.id}`,
    `Parent title: ${parentTask.title}`,
    `Parent description: ${parentTask.description || 'No description provided'}`,
    '',
    `Workflow step ID: ${step.id}`,
    `Workflow step title: ${step.title}`,
    `Requested specialist: ${step.specialist}`,
    `Instructions: ${step.instructions}`,
    `Expected deliverables: ${(step.expected_deliverables || []).join(', ') || 'At least one concrete deliverable'}`,
    '',
    'Dependency outputs:',
    dependencySummaries,
    '',
    'Rules:',
    '- Execute only this workflow step.',
    '- Do not perform unrelated work.',
    '- If blocked, explain the blocker clearly.',
    '- Produce concrete deliverables and evidence before completing.',
  ].join('\n');
}

function createWorkflowSubtask(params: {
  parentTask: Task & { workspace_id: string; description?: string };
  mainAgentId: string;
  workflowRunId: string;
  step: WorkflowStep;
  stepOrder: number;
  specialistAgent: Agent;
}): Task {
  const existing = getWorkflowSubtask(params.parentTask.id, params.step.id);
  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();
  const taskId = crypto.randomUUID();
  const dependencySummaries = params.step.depends_on?.length ? 'Dependencies will be populated when the step becomes ready.' : '- None';

  run(
    `INSERT INTO tasks (
      id, title, description, status, assigned_agent_id, created_by_agent_id,
      workspace_id, business_id, parent_task_id, workflow_run_id, workflow_step_id,
      workflow_step_order, workflow_dependency_ids, review_round, max_review_rounds,
      dispatch_attempts, max_dispatch_attempts, review_feedback, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      taskId,
      buildWorkflowSubtaskTitle(params.step),
      buildWorkflowSubtaskDescription(params.parentTask, params.step, dependencySummaries),
      'planning',
      params.specialistAgent.id,
      params.mainAgentId,
      params.parentTask.workspace_id,
      params.parentTask.business_id,
      params.parentTask.id,
      params.workflowRunId,
      params.step.id,
      params.stepOrder,
      JSON.stringify(params.step.depends_on || []),
      0,
      params.parentTask.max_review_rounds || DEFAULT_MAX_REVIEW_ROUNDS,
      0,
      params.parentTask.max_dispatch_attempts || DEFAULT_MAX_DISPATCH_ATTEMPTS,
      null,
      now,
      now,
    ]
  );

  logTaskActivity(taskId, params.mainAgentId, 'updated', 'Workflow subtask created by main orchestrator.', {
    step: 'planning',
    workflow_step_id: params.step.id,
    workflow_run_id: params.workflowRunId,
    parent_task_id: params.parentTask.id,
  });
  logTaskActivity(params.parentTask.id, params.mainAgentId, 'updated', `Subtask created for ${params.step.title}`, {
    step: 'planning',
    subtask_id: taskId,
    workflow_step_id: params.step.id,
    specialist: params.specialistAgent.name,
  });

  broadcastTaskUpdate(taskId);
  return queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [taskId])!;
}

function activateWorkflowSubtask(params: {
  parentTaskId: string;
  subtaskId: string;
  specialistAgent: Agent;
  step: WorkflowStep;
  description: string;
}): void {
  const now = new Date().toISOString();
  run(
    `UPDATE tasks
     SET description = ?, assigned_agent_id = ?, status = ?, updated_at = ?
     WHERE id = ?`,
    [params.description, params.specialistAgent.id, 'assigned', now, params.subtaskId]
  );
  logTaskActivity(params.subtaskId, params.specialistAgent.id, 'status_changed', 'Workflow subtask ready for execution.', {
    step: 'assigned',
    workflow_step_id: params.step.id,
    parent_task_id: params.parentTaskId,
  });
  logTaskActivity(params.parentTaskId, params.specialistAgent.id, 'spawned', `Delegated workflow step "${params.step.title}" to ${params.specialistAgent.name}.`, {
    step: 'assigned',
    subtask_id: params.subtaskId,
    workflow_step_id: params.step.id,
  });
  broadcastTaskUpdate(params.subtaskId);
  broadcastTaskUpdate(params.parentTaskId);
  queueTaskDispatch(params.subtaskId);
}

async function executeWorkflowSubtask(params: {
  parentTask: Task & { workspace_id: string; description?: string };
  step: WorkflowStep;
  specialistAgent: Agent;
  subtaskId: string;
}): Promise<Task> {
  const subtask = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [params.subtaskId]);
  if (!subtask) {
    throw new Error(`Workflow subtask ${params.subtaskId} does not exist`);
  }

  if (subtask.status === 'done') {
    return subtask;
  }

  if (subtask.status === 'blocked') {
    throw new Error(subtask.review_feedback || `Workflow subtask "${params.step.title}" is blocked`);
  }

  if (subtask.status === 'assigned' || subtask.status === 'in_progress' || subtask.status === 'review') {
    return waitForTaskTerminalStatus(subtask.id, ['done', 'blocked']);
  }

  const dependencySummaries = buildDependencySummaries(params.parentTask.id, params.step.depends_on);
  const description = buildWorkflowSubtaskDescription(params.parentTask, params.step, dependencySummaries);
  activateWorkflowSubtask({
    parentTaskId: params.parentTask.id,
    subtaskId: subtask.id,
    specialistAgent: params.specialistAgent,
    step: params.step,
    description,
  });

  const finalTask = await waitForTaskTerminalStatus(subtask.id, ['done', 'blocked']);
  if (finalTask.status === 'blocked') {
    throw new Error(finalTask.review_feedback || `Workflow subtask "${params.step.title}" ended blocked`);
  }

  logTaskActivity(params.parentTask.id, params.specialistAgent.id, 'completed', `Workflow step approved: ${params.step.title}`, {
    step: 'review',
    subtask_id: finalTask.id,
    workflow_step_id: params.step.id,
  });

  return finalTask;
}

function buildWorkflowSummary(parentTaskId: string, plan: WorkflowPlan): string {
  const childTasks = queryAll<Task>(
    `SELECT *
     FROM tasks
     WHERE parent_task_id = ?
     ORDER BY workflow_step_order ASC, created_at ASC`,
    [parentTaskId]
  );

  const childLines = childTasks.map((childTask) => {
    const summary = getLatestTaskSummary(childTask.id);
    const deliverables = getTaskDeliverables(childTask.id);
    return `- ${childTask.title}: ${summary} (${deliverables.length} deliverable${deliverables.length === 1 ? '' : 's'})`;
  });

  return [
    plan.summary ? `Workflow summary: ${plan.summary}` : null,
    plan.final_output ? `Expected final output: ${plan.final_output}` : null,
    'Completed subtasks:',
    ...childLines,
  ]
    .filter(Boolean)
    .join('\n');
}

async function moveToReviewAndRequestMainApproval(taskId: string, summary: string): Promise<void> {
  run(
    `UPDATE tasks
     SET status = ?, updated_at = ?
     WHERE id = ?`,
    ['review', new Date().toISOString(), taskId]
  );
  logTaskActivity(taskId, null, 'status_changed', 'Workflow execution completed; awaiting main approval.', {
    step: 'review',
  });
  broadcastTaskUpdate(taskId);
  await startAutomatedMainReview(taskId, summary);
}

function markWorkflowBlocked(taskId: string, agentId: string | null, message: string): void {
  moveTaskToBlocked({
    taskId,
    agentId,
    reason: message,
    metadata: {
      step: 'workflow',
    },
  });
}

export async function startComplexTaskOrchestration(taskId: string): Promise<void> {
  const registry = getComplexTaskRegistry();
  if (registry.has(taskId)) {
    return;
  }
  registry.add(taskId);

  try {
    const task = queryOne<Task & { workspace_id: string; description?: string }>(
      'SELECT * FROM tasks WHERE id = ?',
      [taskId]
    );

    if (!task) {
      return;
    }

    const mainAgent = getMasterAgent(task.workspace_id);
    if (!mainAgent) {
      throw new Error('No master agent found for complex workflow');
    }

    const workflowRunId = task.workflow_run_id || crypto.randomUUID();

    run(
      `UPDATE tasks
       SET status = ?,
           assigned_agent_id = ?,
           workflow_run_id = ?,
           max_review_rounds = COALESCE(max_review_rounds, ?),
           max_dispatch_attempts = COALESCE(max_dispatch_attempts, ?),
           updated_at = ?
       WHERE id = ?`,
      [
        'planning',
        mainAgent.id,
        workflowRunId,
        DEFAULT_MAX_REVIEW_ROUNDS,
        DEFAULT_MAX_DISPATCH_ATTEMPTS,
        new Date().toISOString(),
        taskId,
      ]
    );
    logTaskActivity(taskId, mainAgent.id, 'status_changed', 'Complex task routed to main orchestrator for workflow planning.', {
      step: 'planning',
      workflow_run_id: workflowRunId,
    });
    broadcastTaskUpdate(taskId);

    const plan = await buildWorkflowPlan(task);
    const steps = plan.steps || [];
    if (steps.length === 0) {
      throw new Error('Main returned an empty workflow');
    }

    run(
      `UPDATE tasks
       SET planning_complete = 1,
           planning_spec = ?,
           status = ?,
           updated_at = ?
       WHERE id = ?`,
      [JSON.stringify(plan), 'in_progress', new Date().toISOString(), taskId]
    );
    logTaskActivity(taskId, mainAgent.id, 'updated', `Workflow planned: ${plan.summary || `${steps.length} steps`}`, {
      step: 'planning',
      steps: steps.map((step) => ({ id: step.id, title: step.title, specialist: step.specialist })),
    });
    broadcastTaskUpdate(taskId);

    const normalizedSteps = steps.map((step) => normalizeWorkflowStepSpecialist(task.workspace_id, step));
    for (const normalized of normalizedSteps) {
      if (normalized.normalizedFrom) {
        logTaskActivity(taskId, mainAgent.id, 'updated', `Workflow step "${normalized.step.title}" was reassigned from orchestrator-only specialist "${normalized.normalizedFrom}" to "${normalized.step.specialist}".`, {
          step: 'planning',
          workflow_step_id: normalized.step.id,
          previous_specialist: normalized.normalizedFrom,
          normalized_specialist: normalized.step.specialist,
        });
      }
    }

    const subtaskIndex = new Map<string, { step: WorkflowStep; agent: Agent; taskId: string }>();

    for (let stepOrder = 0; stepOrder < normalizedSteps.length; stepOrder += 1) {
      const step = normalizedSteps[stepOrder].step;
      const specialistAgent = findSpecialistAgent(task.workspace_id, step.specialist, step.instructions);
      if (!specialistAgent) {
        throw new Error(`No specialist found for step "${step.title}" (${step.specialist})`);
      }

      const subtask = createWorkflowSubtask({
        parentTask: task,
        mainAgentId: mainAgent.id,
        workflowRunId,
        step,
        stepOrder,
        specialistAgent,
      });

      subtaskIndex.set(step.id, {
        step,
        agent: specialistAgent,
        taskId: subtask.id,
      });
    }

    for (const normalized of normalizedSteps) {
      const step = normalized.step;
      const missingDependencies = (step.depends_on || []).filter((dependencyId) => !subtaskIndex.has(dependencyId));
      if (missingDependencies.length > 0) {
        throw new Error(`Step "${step.title}" is missing dependencies: ${missingDependencies.join(', ')}`);
      }

      const subtaskEntry = subtaskIndex.get(step.id);
      if (!subtaskEntry) {
        throw new Error(`No subtask entry registered for step "${step.id}"`);
      }

      await executeWorkflowSubtask({
        parentTask: task,
        step,
        specialistAgent: subtaskEntry.agent,
        subtaskId: subtaskEntry.taskId,
      });
    }

    const workflowSummary = buildWorkflowSummary(taskId, plan);

    run(
      `INSERT INTO task_deliverables (id, task_id, deliverable_type, title, path, description, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        crypto.randomUUID(),
        taskId,
        'artifact',
        'Workflow consolidated summary',
        null,
        workflowSummary,
        new Date().toISOString(),
      ]
    );

    await moveToReviewAndRequestMainApproval(taskId, workflowSummary);
  } catch (error) {
    console.error('[Complex Task Orchestrator] Failed:', error);
    markWorkflowBlocked(taskId, null, (error as Error).message);
  } finally {
    registry.delete(taskId);
  }
}
