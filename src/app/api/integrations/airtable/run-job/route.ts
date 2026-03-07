import { NextRequest, NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { getOpenClawClient } from '@/lib/openclaw/client';
import { extractJSON, getAssistantMessagesFromOpenClaw } from '@/lib/planning-utils';
import { createAirtableRecords, deleteAirtableRecords, getAirtableRecord, getAirtableRecordsByIds, updateAirtableRecord } from '@/lib/integrations/airtable';
import type { Agent } from '@/lib/types';

const JOBS_TABLE = 'Jobs';
const SEARCH_QUERIES_TABLE = 'Search Queries';
const DEFAULT_AGENT_NAME = 'Interpretador';
const DEFAULT_JOB_STATUS = 'Queries Ready';
const DEFAULT_QUERY_STATUS = 'Listo para buscar';
const DEFAULT_USER_REVIEW_STATUS = 'Pendiente';
const DEFAULT_QUERY_VERSION = 1;
const MAX_KEYWORDS_GROUPS = 2;
const MAX_KEYWORDS_TERMS_PER_GROUP = 3;
const MAX_KEYWORDS_LENGTH = 160;
const RUN_TIMEOUT_MS = 120000;
const POLL_INTERVAL_MS = 3000;

type RunJobRequest = {
  jobRecordId?: string;
  workspaceId?: string;
  agentName?: string;
  force?: boolean;
  append?: boolean;
  additionalCount?: number;
  reviewFeedback?: string;
  focusQueryRecordId?: string;
};

type JobFields = {
  'Job Name'?: string;
  JD?: string;
  Status?: string;
  'Search Queries'?: string[];
};

type QueryPayload = {
  query_name?: string;
  pais?: string;
  cargo_incluido_li?: string;
  palabras_claves_li?: string;
  ubicacion_li?: string;
  continuar_en?: string;
  cargo_excluido_li?: string;
  cargo_anterior?: string;
  idioma_del_perfil_li?: string[];
  created_by_agent?: string;
  version?: number;
};

type SearchQueryFields = {
  'Query Name'?: string;
  'País'?: string;
  'Cargo Incluído - Li'?: string;
  'Palabras Claves - Li'?: string;
  'Ubicación - Li'?: string;
  'Continuar en'?: string;
  'Cargo Excluído - Li'?: string;
  'Cargo Anterior'?: string;
  'Idioma del perfil - Li'?: string[];
  'Revisión Usuario'?: string;
  'Created By Agent'?: string;
  Version?: number;
};

type AgentResponse = {
  queries?: QueryPayload[];
};

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function buildAgentSessionKey(agentName: string): string {
  return `agent:${slugify(agentName)}:airtable-run:${Date.now()}`;
}

function normalizeSpaces(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function stripOuterParens(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function compactKeywordGroup(rawGroup: string): string {
  const cleaned = stripOuterParens(rawGroup);
  const terms = cleaned
    .split(/\s+OR\s+/i)
    .map((term) => normalizeSpaces(term))
    .filter(Boolean)
    .slice(0, MAX_KEYWORDS_TERMS_PER_GROUP);

  if (terms.length === 0) {
    return '';
  }

  return terms.length === 1 ? terms[0] : `(${terms.join(' OR ')})`;
}

function compactKeywords(rawKeywords: string): string {
  const normalized = normalizeSpaces(rawKeywords || '');
  if (!normalized) {
    return '';
  }

  const rawGroups = normalized
    .split(/\s+AND\s+/i)
    .map((group) => normalizeSpaces(group))
    .filter(Boolean)
    .slice(0, MAX_KEYWORDS_GROUPS);

  const compactedGroups = rawGroups
    .map(compactKeywordGroup)
    .filter(Boolean);

  if (compactedGroups.length === 0) {
    return normalized.slice(0, MAX_KEYWORDS_LENGTH);
  }

  let compacted = compactedGroups.join(' AND ');
  if (compacted.length <= MAX_KEYWORDS_LENGTH) {
    return compacted;
  }

  const groupTerms = compactedGroups.map((group) => {
    const core = stripOuterParens(group);
    return core.split(/\s+OR\s+/i).map((term) => normalizeSpaces(term)).filter(Boolean);
  });

  while (groupTerms.some((terms) => terms.length > 1)) {
    for (const terms of groupTerms) {
      if (terms.length > 1) {
        terms.pop();
      }
      const rebuilt = groupTerms
        .map((termsInGroup) => {
          if (termsInGroup.length === 0) {
            return '';
          }
          return termsInGroup.length === 1
            ? termsInGroup[0]
            : `(${termsInGroup.join(' OR ')})`;
        })
        .filter(Boolean)
        .join(' AND ');
      if (rebuilt.length <= MAX_KEYWORDS_LENGTH) {
        return rebuilt;
      }
    }
  }

  compacted = groupTerms
    .map((terms) => terms[0])
    .filter(Boolean)
    .join(' AND ');

  return compacted.slice(0, MAX_KEYWORDS_LENGTH);
}

function formatExistingQueries(records: Array<{ id: string; fields: SearchQueryFields }>): string {
  if (records.length === 0) {
    return 'None.';
  }

  return records.map((record, index) => {
    const fields = record.fields;
    return [
      `${index + 1}. ${fields['Query Name'] || record.id}`,
      `Pais: ${fields['País'] || ''}`,
      `Cargo Incluido: ${fields['Cargo Incluído - Li'] || ''}`,
      `Palabras Claves: ${fields['Palabras Claves - Li'] || ''}`,
      `Ubicacion: ${fields['Ubicación - Li'] || ''}`,
      `Cargo Excluido: ${fields['Cargo Excluído - Li'] || ''}`,
    ].join(' | ');
  }).join('\n');
}

function buildPrompt(params: {
  agentName: string;
  jobName: string;
  jd: string;
  existingQueries?: Array<{ id: string; fields: SearchQueryFields }>;
  additionalCount?: number;
  reviewFeedback?: string;
  focusQuery?: { id: string; fields: SearchQueryFields } | null;
}): string {
  const isAppend = Boolean(params.existingQueries?.length);
  const hasReviewFeedback = Boolean(params.reviewFeedback?.trim());
  return [
    `Run the "${params.agentName}" workflow for this job.`,
    'Follow your own role instructions from SOUL.md and AGENTS.md.',
    '',
    `Job Name: ${params.jobName}`,
    'JD:',
    params.jd,
    '',
    isAppend
      ? `You are extending an existing search plan. Generate exactly ${params.additionalCount || 3} NEW queries.`
      : 'Generate a fresh search plan.',
    isAppend ? 'Existing Queries:' : 'Existing Queries:',
    formatExistingQueries(params.existingQueries || []),
    hasReviewFeedback ? 'User Review Feedback (must be applied):' : '',
    hasReviewFeedback ? (params.reviewFeedback || '').trim() : '',
    hasReviewFeedback && params.focusQuery
      ? `Focus Query To Improve: ${params.focusQuery.fields['Query Name'] || params.focusQuery.id} | Cargo Incluido: ${params.focusQuery.fields['Cargo Incluído - Li'] || ''} | Palabras Claves: ${params.focusQuery.fields['Palabras Claves - Li'] || ''} | Ubicacion: ${params.focusQuery.fields['Ubicación - Li'] || ''}`
      : '',
    '',
    'Return ONLY valid JSON with this shape:',
    '{',
    '  "queries": [',
    '    {',
    '      "query_name": "string",',
    '      "pais": "string",',
    '      "cargo_incluido_li": "string",',
    '      "palabras_claves_li": "string",',
    '      "ubicacion_li": "string",',
    '      "continuar_en": "Listo para buscar",',
    '      "cargo_excluido_li": "string",',
    '      "cargo_anterior": "string",',
    '      "idioma_del_perfil_li": ["string"],',
    `      "created_by_agent": "${params.agentName}",`,
    `      "version": ${DEFAULT_QUERY_VERSION}`,
    '    }',
    '  ]',
    '}',
    '',
    'Execution constraints:',
    isAppend ? `- Generate exactly ${params.additionalCount || 3} NEW queries.` : '- Generate between 5 and 10 queries.',
    hasReviewFeedback ? '- Treat this as a correction pass using the provided review feedback.' : '',
    '- Output ONLY valid JSON. No extra text.',
    '- If existing queries are provided, continue that same sequence and avoid duplicates.',
    '- Keep all required fields non-empty in every query object.',
    '- Internally classify JD requirements into: MANDATORY_FILTERABLES, MANDATORY_EVALUATION, DESIRABLE.',
    '- Use ONLY MANDATORY_FILTERABLES for search filters (titles, keywords, location, seniority, exclusions).',
    '- Never use soft skills/behavioral traits as query filters (e.g., communication, adaptability, teamwork, empathy, organization, confidentiality).',
    '- Keep each query narrow enough to stay under 500 expected results; if broad, tighten before returning.',
    '- Hard rule: any query likely to exceed 500 results is invalid; subdivide it into smaller, connected queries before returning output.',
    '- Do not use generic-only keyword groups (examples to avoid: "reportes", "indicadores", "gestión", "RRHH", "Human Resources").',
    '- If the role family is already in cargo_incluido_li, do not repeat that same family wording in palabras_claves_li.',
    '- palabras_claves_li must include at least two concrete mandatory pillars and at least one hard operational/process signal from the JD.',
    '- Keep the title block tight for early queries (prefer 2-3 anchor titles; avoid broad variants unless explicitly mandatory).',
    '- Keep early queries geographically specific (city/metro); expand only in later chain steps.',
    '- Never output a keyword block like (People Experience/ciclo de vida/experiencia del colaborador) AND (reportes/indicadores/RRHH/recursos humanos).',
    '- Never output keywords that are only role-family restatement terms: RRHH, Recursos Humanos, HR, Human Resources.',
    '- For each query, keywords must contain: (1) one hard process pillar and (2) one operational artifact pillar, both from mandatory requirements.',
    '- Keep palabras_claves_li short and high-signal: max 2 AND groups, max 3 OR terms per group, target under 160 characters.',
    '- Prefer concrete phrase pairs over long keyword lists.',
    '- Avoid country-wide location for analyst-level roles; use specific city/metro areas unless JD explicitly requires national scope.',
    '- Hard bans unless explicitly mandatory in JD text: "Analista de People", "Analista de Gestión de Personas".',
    '- Hard ban for HR Analyst role family: do not include "HR Generalist" in cargo_incluido_li unless explicitly mandatory.',
    '- Hard ban for analyst-level runs: do not set ubicacion_li to country-only values like "Argentina".',
    '- Use valid real location strings (no typos) aligned with JD geography.',
    '- For Argentina, set idioma_del_perfil_li to ["Spanish"] unless English is explicitly mandatory in the JD.',
    `- Always set "continuar_en" to "${DEFAULT_QUERY_STATUS}".`,
    `- Always set "created_by_agent" to "${params.agentName}".`,
    `- Always set "version" to ${DEFAULT_QUERY_VERSION}.`,
  ].join('\n');
}

function parseAgentResponse(content: string): QueryPayload[] | null {
  const parsed = extractJSON(content) as AgentResponse | null;
  if (!parsed || !Array.isArray(parsed.queries) || parsed.queries.length === 0) {
    return null;
  }

  return parsed.queries.filter((query) => {
    return Boolean(
      query &&
      typeof query.query_name === 'string' &&
      query.query_name.trim() &&
      typeof query.cargo_incluido_li === 'string' &&
      query.cargo_incluido_li.trim() &&
      typeof query.palabras_claves_li === 'string' &&
      query.palabras_claves_li.trim()
    );
  });
}

async function waitForQueries(
  sessionKey: string,
  baselineTimestamp?: number
): Promise<QueryPayload[]> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < RUN_TIMEOUT_MS) {
    const messages = await getAssistantMessagesFromOpenClaw(sessionKey);
    const candidates = messages.filter((message) => (message.timestamp || 0) > (baselineTimestamp || 0));

    for (const message of candidates.reverse()) {
      if (message.errorMessage?.trim()) {
        throw new Error(message.errorMessage.trim());
      }

      const queries = parseAgentResponse(message.content);
      if (queries && queries.length > 0) {
        return queries;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }

  throw new Error('Timed out waiting for Interpretador response');
}

function toSearchQueryFields(jobRecordId: string, query: QueryPayload, agentName: string) {
  const compactedKeywords = compactKeywords(query.palabras_claves_li?.trim() || '');

  return {
    'Query Name': query.query_name?.trim() || 'Untitled Query',
    Job: [jobRecordId],
    'País': query.pais?.trim() || '',
    'Cargo Incluído - Li': query.cargo_incluido_li?.trim() || '',
    'Palabras Claves - Li': compactedKeywords,
    'Ubicación - Li': query.ubicacion_li?.trim() || '',
    'Continuar en': query.continuar_en?.trim() || DEFAULT_QUERY_STATUS,
    'Cargo Excluído - Li': query.cargo_excluido_li?.trim() || '',
    'Cargo Anterior': query.cargo_anterior?.trim() || '',
    'Idioma del perfil - Li': Array.isArray(query.idioma_del_perfil_li) ? query.idioma_del_perfil_li : [],
    'Revisión Usuario': DEFAULT_USER_REVIEW_STATUS,
    'Created By Agent': query.created_by_agent?.trim() || agentName,
    Version: typeof query.version === 'number' ? query.version : DEFAULT_QUERY_VERSION,
  };
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({})) as RunJobRequest;
    const jobRecordId = body.jobRecordId?.trim();
    const workspaceId = body.workspaceId?.trim() || 'default';
    const agentName = body.agentName?.trim() || DEFAULT_AGENT_NAME;
    const force = body.force === true;
    const append = body.append === true;
    const additionalCount = Math.max(1, Math.min(body.additionalCount || 3, 10));
    const reviewFeedback = body.reviewFeedback?.trim();
    const focusQueryRecordId = body.focusQueryRecordId?.trim();

    if (!jobRecordId) {
      return NextResponse.json({ error: 'jobRecordId is required' }, { status: 400 });
    }

    const agent = queryOne<Pick<Agent, 'id' | 'name' | 'workspace_id'>>(
      `SELECT id, name, workspace_id
       FROM agents
       WHERE workspace_id = ?
         AND (
           lower(name) = lower(?)
           OR lower(replace(name, ' ', '-')) = ?
           OR lower(gateway_agent_id) = ?
         )
       LIMIT 1`,
      [workspaceId, agentName, slugify(agentName), slugify(agentName)]
    );

    if (!agent) {
      return NextResponse.json({ error: `Agent "${agentName}" not found in workspace "${workspaceId}"` }, { status: 404 });
    }

    const job = await getAirtableRecord<JobFields>(JOBS_TABLE, jobRecordId);
    const jobName = job.fields['Job Name']?.trim();
    const jd = job.fields.JD?.trim();
    const existingQueries = Array.isArray(job.fields['Search Queries']) ? job.fields['Search Queries'] : [];

    if (!jobName || !jd) {
      return NextResponse.json({ error: 'Job must have "Job Name" and "JD"' }, { status: 400 });
    }

    if (!force && !append && existingQueries.length > 0) {
      return NextResponse.json(
        { error: 'Job already has linked search queries. Re-run with force=true to replace or append=true to add more.' },
        { status: 409 }
      );
    }

    if (force && existingQueries.length > 0) {
      await deleteAirtableRecords(SEARCH_QUERIES_TABLE, existingQueries);
    }

    const existingQueryRecords = !force && append && existingQueries.length > 0
      ? await getAirtableRecordsByIds<SearchQueryFields>(SEARCH_QUERIES_TABLE, existingQueries)
      : [];
    const focusQuery = focusQueryRecordId
      ? existingQueryRecords.find((record) => record.id === focusQueryRecordId) || null
      : null;

    const client = getOpenClawClient();
    if (!client.isConnected()) {
      await client.connect();
    }

    const sessionKey = buildAgentSessionKey(agent.name);
    const baselineMessages = await getAssistantMessagesFromOpenClaw(sessionKey);
    const baselineTimestamp = baselineMessages[baselineMessages.length - 1]?.timestamp;

    await client.call('chat.send', {
      sessionKey,
      message: buildPrompt({
        agentName: agent.name,
        jobName,
        jd,
        existingQueries: existingQueryRecords,
        additionalCount,
        reviewFeedback,
        focusQuery,
      }),
      idempotencyKey: `airtable-run-job-${jobRecordId}-${Date.now()}`,
    });
    const queries = await waitForQueries(sessionKey, baselineTimestamp);

    const createdRecords = await createAirtableRecords(
      SEARCH_QUERIES_TABLE,
      queries.map((query) => toSearchQueryFields(jobRecordId, query, agent.name))
    );

    await updateAirtableRecord<JobFields>(JOBS_TABLE, jobRecordId, {
      Status: DEFAULT_JOB_STATUS,
    });

    return NextResponse.json({
      success: true,
      agent: agent.name,
      session_key: sessionKey,
      job: {
        id: job.id,
        name: jobName,
      },
      created_query_count: createdRecords.length,
      created_query_ids: createdRecords.map((record) => record.id),
      mode: force ? 'replace' : append ? 'append' : 'create',
      status: DEFAULT_JOB_STATUS,
    });
  } catch (error) {
    console.error('Failed to run Airtable job:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Failed to run Airtable job' },
      { status: 500 }
    );
  }
}
