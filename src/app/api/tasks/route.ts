import { NextRequest, NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import { queryAll, queryOne, run } from '@/lib/db';
import { broadcast } from '@/lib/events';
import { getMissionControlUrl } from '@/lib/config';
import { CreateTaskSchema } from '@/lib/validation';
import type { Task, CreateTaskRequest, Agent } from '@/lib/types';

function normalizeAgentLookup(value?: string | null) {
  return value
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function resolveAgentId(agentId?: string | null, agentName?: string | null) {
  if (agentId) {
    return agentId;
  }

  const normalized = normalizeAgentLookup(agentName);
  if (!normalized) {
    return null;
  }

  const agent = queryOne<{ id: string }>(
    `SELECT id
     FROM agents
     WHERE lower(name) = lower(?)
        OR lower(replace(name, ' ', '-')) = ?
        OR lower(gateway_agent_id) = ?
        OR lower(replace(name, ' ', '-')) LIKE ? || '%'
        OR lower(gateway_agent_id) LIKE ? || '%'
     ORDER BY CASE WHEN lower(name) = lower(?) THEN 0 ELSE 1 END
     LIMIT 1`,
    [agentName || '', normalized, normalized, normalized, normalized, agentName || '']
  );

  return agent?.id || null;
}

function getAgentById(agentId: string | null): Pick<Agent, 'id' | 'name' | 'is_master' | 'workspace_id'> | null {
  if (!agentId) {
    return null;
  }

  return queryOne<Pick<Agent, 'id' | 'name' | 'is_master' | 'workspace_id'>>(
    `SELECT id, name, is_master, workspace_id
     FROM agents
     WHERE id = ?`,
    [agentId]
  ) || null;
}

function getDefaultMasterAgentId(workspaceId: string): string | null {
  return queryOne<{ id: string }>(
    `SELECT id
     FROM agents
     WHERE workspace_id = ?
     AND is_master = 1
     ORDER BY created_at ASC
     LIMIT 1`,
    [workspaceId]
  )?.id || null;
}

function inferAssignedAgentId(title: string, description: string | null | undefined, workspaceId: string): string | null {
  const haystack = `${title}\n${description || ''}`.toLowerCase();
  const specialists = queryAll<Pick<Agent, 'id' | 'name' | 'role' | 'is_master'>>(
    `SELECT id, name, role, is_master
     FROM agents
     WHERE workspace_id = ?
     ORDER BY name ASC`,
    [workspaceId]
  ).filter((agent) => !agent.is_master);

  const keywordGroups: Array<{ agentNames: string[]; keywords: string[] }> = [
    {
      agentNames: ['researcher b2b', 'researcher-b2b', 'lider-sourcing'],
      keywords: [
        'buscar', 'investigar', 'research', 'linkedin', 'google sheet', 'sheet',
        'scrap', 'scraping', 'recopilar', 'leads', 'empresas', 'muebler',
        'contactos', 'sourcing', 'email', 'mail', 'listado'
      ],
    },
    {
      agentNames: ['copywriter b2b', 'copywriter-b2b'],
      keywords: ['copy', 'contenido', 'redact', 'mensaje', 'outreach', 'headline', 'landing', 'post'],
    },
    {
      agentNames: ['dev-agent', 'developer', 'nico'],
      keywords: ['bug', 'fix', 'implementar', 'implement', 'codigo', 'code', 'api', 'deploy', 'build', 'feature'],
    },
    {
      agentNames: ['qa lead', 'qa-lead'],
      keywords: ['qa', 'test', 'testing', 'review', 'regression', 'validar'],
    },
    {
      agentNames: ['cmo-agent', 'cmo'],
      keywords: ['marketing', 'campaign', 'campaña', 'seo', 'ads', 'growth'],
    },
    {
      agentNames: ['manager recruiting', 'recruiting-manager'],
      keywords: ['candidate', 'candidato', 'recruit', 'reclut', 'hiring'],
    },
  ];

  let bestMatch: { id: string; score: number } | null = null;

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
      bestMatch = { id: agent.id, score };
    }
  }

  return bestMatch?.id || null;
}

function shouldAutoAssign(status: string, assignedAgentId: string | null): boolean {
  return !assignedAgentId && status === 'inbox';
}

function shouldRouteToComplexWorkflow(title: string, description: string | null | undefined): boolean {
  const haystack = `${title}\n${description || ''}`.toLowerCase();
  const sequenceMarkers = [
    ' y despues ',
    ' y luego ',
    ' después ',
    ' luego ',
    ' then ',
    ' after ',
    ' consolid',
    ' unir ',
    ' merge ',
    ' workflow',
    ' varios pasos',
    ' step by step',
  ];
  const domains = [
    { name: 'research', keywords: ['buscar', 'investigar', 'research', 'linkedin', 'scrap', 'sourcing', 'lead'] },
    { name: 'copy', keywords: ['redact', 'copy', 'contenido', 'email', 'asunto', 'mensaje'] },
    { name: 'dev', keywords: ['bug', 'fix', 'implement', 'codigo', 'api', 'script', 'deploy'] },
    { name: 'qa', keywords: ['qa', 'test', 'testing', 'review', 'validar'] },
    { name: 'design', keywords: ['diseño', 'design', 'mockup', 'landing'] },
    { name: 'docs', keywords: ['document', 'doc', 'manual', 'readme'] },
    { name: 'ops', keywords: ['enviar', 'mandar', 'publicar', 'notify', 'notificar'] },
  ];

  const matchedDomains = domains.filter((domain) => domain.keywords.some((keyword) => haystack.includes(keyword)));
  const hasSequenceMarkers = sequenceMarkers.some((marker) => haystack.includes(marker));

  return matchedDomains.length >= 2 || hasSequenceMarkers;
}

function queueAutoDispatch(taskId: string): void {
  const missionControlUrl = getMissionControlUrl();
  fetch(`${missionControlUrl}/api/tasks/${taskId}/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  }).catch((err) => {
    console.error('Auto-dispatch failed:', err);
  });
}

function queueComplexTaskOrchestration(taskId: string): void {
  const missionControlUrl = getMissionControlUrl();
  fetch(`${missionControlUrl}/api/tasks/${taskId}/orchestrate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  }).catch((err) => {
    console.error('Complex task orchestration failed to start:', err);
  });
}

// GET /api/tasks - List all tasks with optional filters
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');
    const businessId = searchParams.get('business_id');
    const workspaceId = searchParams.get('workspace_id');
    const assignedAgentId = searchParams.get('assigned_agent_id');
    const includeArchived = searchParams.get('include_archived') === 'true';

    let sql = `
      SELECT
        t.*,
        aa.name as assigned_agent_name,
        aa.avatar_emoji as assigned_agent_emoji,
        ca.name as created_by_agent_name
      FROM tasks t
      LEFT JOIN agents aa ON t.assigned_agent_id = aa.id
      LEFT JOIN agents ca ON t.created_by_agent_id = ca.id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (status) {
      // Support comma-separated status values (e.g., status=inbox,testing,in_progress)
      const statuses = status.split(',').map(s => s.trim()).filter(Boolean);
      if (statuses.length === 1) {
        sql += ' AND t.status = ?';
        params.push(statuses[0]);
      } else if (statuses.length > 1) {
        sql += ` AND t.status IN (${statuses.map(() => '?').join(',')})`;
        params.push(...statuses);
      }
    }
    if (businessId) {
      sql += ' AND t.business_id = ?';
      params.push(businessId);
    }
    if (workspaceId) {
      sql += ' AND t.workspace_id = ?';
      params.push(workspaceId);
    }
    if (assignedAgentId) {
      sql += ' AND t.assigned_agent_id = ?';
      params.push(assignedAgentId);
    }
    if (!includeArchived && !status) {
      sql += " AND t.status != 'archived'";
    }

    sql += ' ORDER BY t.created_at DESC';

    const tasks = queryAll<Task & { assigned_agent_name?: string; assigned_agent_emoji?: string; created_by_agent_name?: string }>(sql, params);

    // Transform to include nested agent info
    const transformedTasks = tasks.map((task) => ({
      ...task,
      assigned_agent: task.assigned_agent_id
        ? {
            id: task.assigned_agent_id,
            name: task.assigned_agent_name,
            avatar_emoji: task.assigned_agent_emoji,
          }
        : undefined,
    }));

    return NextResponse.json(transformedTasks);
  } catch (error) {
    console.error('Failed to fetch tasks:', error);
    return NextResponse.json({ error: 'Failed to fetch tasks' }, { status: 500 });
  }
}

// POST /api/tasks - Create a new task
export async function POST(request: NextRequest) {
  try {
    const body: CreateTaskRequest = await request.json();
    console.log('[POST /api/tasks] Received body:', JSON.stringify(body));

    // Validate input with Zod
    const validation = CreateTaskSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validation.error.issues },
        { status: 400 }
      );
    }

    const validatedData = validation.data;

    const id = uuidv4();
    const now = new Date().toISOString();

    const workspaceId = validatedData.workspace_id || validatedData.workspaceId || 'default';
    const requestedStatus = validatedData.status || 'inbox';
    const initiallyResolvedAgentId = resolveAgentId(validatedData.assigned_agent_id, validatedData.assigned_agent_name);
    const initiallyResolvedAgent = getAgentById(initiallyResolvedAgentId);
    const isComplexWorkflow = shouldRouteToComplexWorkflow(validatedData.title, validatedData.description);
    const specialistResolvedAgentId = initiallyResolvedAgent?.is_master || isComplexWorkflow ? null : initiallyResolvedAgentId;
    const inferredAssignedAgentId = !isComplexWorkflow && shouldAutoAssign(requestedStatus, specialistResolvedAgentId)
      ? inferAssignedAgentId(validatedData.title, validatedData.description, workspaceId)
      : null;
    const assignedAgentId = isComplexWorkflow
      ? getDefaultMasterAgentId(workspaceId)
      : specialistResolvedAgentId || inferredAssignedAgentId;
    const status = isComplexWorkflow
      ? 'planning'
      : assignedAgentId && requestedStatus === 'inbox'
        ? 'assigned'
        : requestedStatus;
    const createdByAgentId = resolveAgentId(validatedData.created_by_agent_id, validatedData.created_by_agent_name);

    const existingTask = queryOne<{ id: string; assigned_agent_id: string | null; status: string }>(
      `SELECT id, assigned_agent_id, status
       FROM tasks
       WHERE workspace_id = ?
         AND title = ?
         AND COALESCE(description, '') = COALESCE(?, '')
         AND julianday(created_at) >= julianday('now', '-30 minutes')
       ORDER BY created_at DESC
       LIMIT 1`,
      [workspaceId, validatedData.title, validatedData.description || '']
    );

    if (existingTask) {
      const nextStatus = status !== 'inbox' ? status : existingTask.status;
      const nextAssignedAgentId = assignedAgentId || existingTask.assigned_agent_id;

      run(
        `UPDATE tasks
         SET status = ?, assigned_agent_id = ?, updated_at = ?
         WHERE id = ?`,
        [nextStatus, nextAssignedAgentId, now, existingTask.id]
      );

      if (nextAssignedAgentId && nextAssignedAgentId !== existingTask.assigned_agent_id) {
        const agent = queryOne<Agent>('SELECT name FROM agents WHERE id = ?', [nextAssignedAgentId]);
        if (agent) {
          run(
            `INSERT INTO events (id, type, agent_id, task_id, message, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [uuidv4(), 'task_assigned', nextAssignedAgentId, existingTask.id, `"${validatedData.title}" assigned to ${agent.name}`, now]
          );

          run(
            `INSERT INTO task_activities (id, task_id, agent_id, activity_type, message, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [uuidv4(), existingTask.id, nextAssignedAgentId, 'status_changed', `Assigned to ${agent.name}`, now]
          );
        }
      }

      const updatedTask = queryOne<Task>(
        `SELECT t.*,
          aa.name as assigned_agent_name,
          aa.avatar_emoji as assigned_agent_emoji,
          ca.name as created_by_agent_name,
          ca.avatar_emoji as created_by_agent_emoji
         FROM tasks t
         LEFT JOIN agents aa ON t.assigned_agent_id = aa.id
         LEFT JOIN agents ca ON t.created_by_agent_id = ca.id
         WHERE t.id = ?`,
        [existingTask.id]
      );

      if (updatedTask) {
        broadcast({
          type: 'task_updated',
          payload: updatedTask,
        });
      }

      if (isComplexWorkflow) {
        queueComplexTaskOrchestration(existingTask.id);
      } else if (nextStatus === 'assigned' && nextAssignedAgentId) {
        queueAutoDispatch(existingTask.id);
      }

      return NextResponse.json(updatedTask, { status: 200 });
    }
    
    run(
      `INSERT INTO tasks (id, title, description, status, assigned_agent_id, created_by_agent_id, workspace_id, business_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        validatedData.title,
        validatedData.description || null,
        status,
        assignedAgentId,
        createdByAgentId,
        workspaceId,
        validatedData.business_id || 'default',
        now,
        now,
      ]
    );

    // Log event
    let eventMessage = `New task: ${validatedData.title}`;
    if (createdByAgentId) {
      const creator = queryOne<Agent>('SELECT name FROM agents WHERE id = ?', [createdByAgentId]);
      if (creator) {
        eventMessage = `${creator.name} created task: ${validatedData.title}`;
      }
    }

    run(
      `INSERT INTO events (id, type, agent_id, task_id, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [uuidv4(), 'task_created', createdByAgentId, id, eventMessage, now]
    );

    run(
      `INSERT INTO task_activities (id, task_id, agent_id, activity_type, message, metadata, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        uuidv4(),
        id,
        createdByAgentId,
        'updated',
        'Task created',
        JSON.stringify({ step: 'created' }),
        now,
      ]
    );

    if (assignedAgentId) {
      const agent = queryOne<Agent>('SELECT name FROM agents WHERE id = ?', [assignedAgentId]);
      if (agent) {
        run(
          `INSERT INTO events (id, type, agent_id, task_id, message, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [uuidv4(), 'task_assigned', assignedAgentId, id, `"${validatedData.title}" assigned to ${agent.name}`, now]
        );

        run(
          `INSERT INTO task_activities (id, task_id, agent_id, activity_type, message, metadata, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            uuidv4(),
            id,
            assignedAgentId,
            'status_changed',
            `Assigned to ${agent.name}`,
            JSON.stringify({ step: 'assigned' }),
            now,
          ]
        );
      }
    }

    // Fetch created task with all joined fields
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
    
    // Broadcast task creation via SSE
    if (task) {
      broadcast({
        type: 'task_created',
        payload: task,
      });
    }

    if (isComplexWorkflow) {
      queueComplexTaskOrchestration(id);
    } else if (status === 'assigned' && assignedAgentId) {
      queueAutoDispatch(id);
    }
    
    return NextResponse.json(task, { status: 201 });
  } catch (error) {
    console.error('Failed to create task:', error);
    return NextResponse.json({ error: 'Failed to create task' }, { status: 500 });
  }
}
