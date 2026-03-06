import { NextRequest, NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { getOpenClawClient } from '@/lib/openclaw/client';
import { extractJSON, getAssistantMessagesFromOpenClaw } from '@/lib/planning-utils';
import {
  getAirtableRecord,
  listAirtableRecords,
  updateAirtableRecord,
  ensureAirtableTableFields,
  type AirtableFieldSpec,
} from '@/lib/integrations/airtable';
import type { Agent } from '@/lib/types';

const JOBS_TABLE = 'Jobs';
const CANDIDATES_TABLE = 'Candidates';
const DEFAULT_AGENT_NAME = 'Sourcer';
const DEFAULT_BATCH_SIZE = 15;
const RUN_TIMEOUT_MS = 120000;
const POLL_INTERVAL_MS = 3000;

const CLASSIFICATION_FIELDS: AirtableFieldSpec[] = [
  { name: 'Clasificación', type: 'singleLineText', description: 'Preseleccionado, Descartado, Revisar' },
  { name: 'Confianza', type: 'singleLineText', description: 'Alta, Media, Baja' },
  { name: 'Razonamiento', type: 'multilineText', description: 'Justificación de la clasificación' },
  { name: 'Señales positivas', type: 'multilineText', description: 'Señales que matchean con el JD' },
  { name: 'Señales de riesgo', type: 'multilineText', description: 'Señales de riesgo encontradas' },
  { name: 'Clasificado por', type: 'singleLineText', description: 'Agente que clasificó' },
  {
    name: 'Fecha clasificación',
    type: 'dateTime',
    options: {
      dateFormat: { name: 'local', format: 'l' },
      timeFormat: { name: '24hour', format: 'HH:mm' },
      timeZone: 'client',
    },
  },
];

type ClassifyCandidatesRequest = {
  jobRecordId?: string;
  workspaceId?: string;
  agentName?: string;
  force?: boolean;
  candidateIds?: string[];
  batchSize?: number;
  maxCandidates?: number;
  candidatesTableName?: string;
};

type JobFields = {
  'Job Name'?: string;
  JD?: string;
  Status?: string;
};

type CandidateFields = {
  Nombre?: string;
  Apellido?: string;
  'Titulo LinkedIn'?: string;
  'Empresa Actual'?: string;
  Ubicacion?: string;
  'URL Perfil'?: string;
  'Job Record ID'?: string;
  'Clasificación'?: string;
  [key: string]: unknown;
};

type ClassificationPayload = {
  record_id: string;
  clasificacion: string;
  confianza: string;
  razonamiento: string;
  senales_positivas: string;
  senales_de_riesgo: string;
};

type AgentClassificationResponse = {
  classifications?: ClassificationPayload[];
};

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function buildAgentSessionKey(agentName: string): string {
  return `agent:${slugify(agentName)}:classify-candidates:${Date.now()}`;
}

function escapeFormulaValue(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function buildCandidateName(fields: CandidateFields): string {
  const nombre = (fields.Nombre || '').trim();
  const apellido = (fields.Apellido || '').trim();
  return [nombre, apellido].filter(Boolean).join(' ') || 'Sin nombre';
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

function buildClassificationPrompt(params: {
  agentName: string;
  jobName: string;
  jd: string;
  candidates: Array<{
    recordId: string;
    name: string;
    title: string;
    company: string;
    location: string;
  }>;
  batchIndex: number;
  totalBatches: number;
}): string {
  const candidateList = params.candidates
    .map((c, i) => [
      `${i + 1}. [${c.recordId}]`,
      `   Nombre: ${c.name}`,
      `   Titulo: ${c.title}`,
      `   Empresa: ${c.company}`,
      `   Ubicación: ${c.location}`,
    ].join('\n'))
    .join('\n');

  return [
    `Run the "${params.agentName}" workflow for candidate classification.`,
    'Follow your own role instructions from SOUL.md.',
    '',
    `Job Name: ${params.jobName}`,
    `Batch: ${params.batchIndex + 1} of ${params.totalBatches}`,
    '',
    'Job Description (JD):',
    params.jd,
    '',
    `Candidates to classify (${params.candidates.length}):`,
    candidateList,
    '',
    'Return ONLY valid JSON with this shape:',
    '{',
    '  "classifications": [',
    '    {',
    '      "record_id": "string (the Airtable record ID in brackets above)",',
    '      "clasificacion": "Preseleccionado" | "Descartado" | "Revisar",',
    '      "confianza": "Alta" | "Media" | "Baja",',
    '      "razonamiento": "string (1-3 sentences explaining the classification)",',
    '      "senales_positivas": "string (bullet points of matching signals, or empty)",',
    '      "senales_de_riesgo": "string (bullet points of risk signals, or empty)"',
    '    }',
    '  ]',
    '}',
    '',
    'Execution constraints:',
    `- Classify exactly ${params.candidates.length} candidates. Every candidate must appear in the output.`,
    '- Output ONLY valid JSON. No extra text before or after.',
    '- Use the exact record_id values provided in brackets [recXXXXX] for each candidate.',
    '- clasificacion must be exactly one of: "Preseleccionado", "Descartado", "Revisar".',
    '- confianza must be exactly one of: "Alta", "Media", "Baja".',
    '- Do NOT assume or invent information not present in the candidate data.',
    '- When a candidate title is vague or generic, classify as "Revisar" with confianza "Baja".',
    '- Be conservative: prefer "Revisar" over "Descartado" when uncertain.',
    '- Keep razonamiento to 1-3 concise sentences.',
    '- senales_positivas and senales_de_riesgo should use bullet format: "- signal one\\n- signal two".',
    '- First decompose the JD internally into MANDATORY_FILTERABLE, MANDATORY_EVALUATION, DESIRABLE before classifying.',
    '- Only use MANDATORY_FILTERABLE criteria for hard Descartado decisions.',
  ].join('\n');
}

const VALID_CLASIFICACION = new Set(['Preseleccionado', 'Descartado', 'Revisar']);
const VALID_CONFIANZA = new Set(['Alta', 'Media', 'Baja']);

function parseClassificationResponse(content: string): ClassificationPayload[] | null {
  const parsed = extractJSON(content) as AgentClassificationResponse | null;
  if (!parsed || !Array.isArray(parsed.classifications) || parsed.classifications.length === 0) {
    return null;
  }

  return parsed.classifications.filter((item) => {
    return Boolean(
      item &&
      typeof item.record_id === 'string' &&
      item.record_id.trim() &&
      VALID_CLASIFICACION.has(item.clasificacion) &&
      VALID_CONFIANZA.has(item.confianza)
    );
  });
}

async function waitForClassifications(
  sessionKey: string,
  baselineTimestamp?: number
): Promise<ClassificationPayload[]> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < RUN_TIMEOUT_MS) {
    const messages = await getAssistantMessagesFromOpenClaw(sessionKey);
    const candidates = messages.filter((message) => (message.timestamp || 0) > (baselineTimestamp || 0));

    for (const message of candidates.reverse()) {
      if (message.errorMessage?.trim()) {
        throw new Error(message.errorMessage.trim());
      }

      const classifications = parseClassificationResponse(message.content);
      if (classifications && classifications.length > 0) {
        return classifications;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }

  throw new Error('Timed out waiting for Sourcer classification response');
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({})) as ClassifyCandidatesRequest;
    const jobRecordId = body.jobRecordId?.trim();
    const workspaceId = body.workspaceId?.trim() || 'default';
    const agentName = body.agentName?.trim() || DEFAULT_AGENT_NAME;
    const force = body.force === true;
    const batchSize = Math.max(1, Math.min(body.batchSize || DEFAULT_BATCH_SIZE, 25));
    const maxCandidates = body.maxCandidates ? Math.max(1, Math.min(body.maxCandidates, 500)) : 500;
    const specificCandidateIds = Array.isArray(body.candidateIds)
      ? body.candidateIds.map((id) => id.trim()).filter(Boolean)
      : [];
    const candidatesTableName = body.candidatesTableName?.trim() || CANDIDATES_TABLE;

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
      return NextResponse.json(
        { error: `Agent "${agentName}" not found in workspace "${workspaceId}"` },
        { status: 404 }
      );
    }

    const job = await getAirtableRecord<JobFields>(JOBS_TABLE, jobRecordId);
    const jobName = job.fields['Job Name']?.trim();
    const jd = job.fields.JD?.trim();

    if (!jobName || !jd) {
      return NextResponse.json({ error: 'Job must have "Job Name" and "JD"' }, { status: 400 });
    }

    await ensureAirtableTableFields(candidatesTableName, CLASSIFICATION_FIELDS).catch(() => null);

    let filterFormula: string;
    if (specificCandidateIds.length > 0) {
      const orClauses = specificCandidateIds.map((id) => `RECORD_ID() = "${escapeFormulaValue(id)}"`).join(', ');
      filterFormula = force
        ? `OR(${orClauses})`
        : `AND(OR(${orClauses}), OR({Clasificación} = '', {Clasificación} = BLANK()))`;
    } else {
      filterFormula = force
        ? `{Job Record ID} = "${escapeFormulaValue(jobRecordId)}"`
        : `AND({Job Record ID} = "${escapeFormulaValue(jobRecordId)}", OR({Clasificación} = '', {Clasificación} = BLANK()))`;
    }

    const candidateRecords = await listAirtableRecords<CandidateFields>(candidatesTableName, {
      maxRecords: maxCandidates,
      filterByFormula: filterFormula,
      fields: ['Nombre', 'Apellido', 'Titulo LinkedIn', 'Empresa Actual', 'Ubicacion', 'URL Perfil', 'Job Record ID', 'Clasificación'],
    });

    if (candidateRecords.length === 0) {
      return NextResponse.json({
        success: true,
        job: { id: job.id, name: jobName },
        message: force
          ? 'No candidates found for this job.'
          : 'No unclassified candidates found for this job.',
        classified_count: 0,
        error_count: 0,
      });
    }

    const client = getOpenClawClient();
    if (!client.isConnected()) {
      await client.connect();
    }

    const batches = chunkArray(candidateRecords, batchSize);
    const allResults: Array<{ recordId: string; success: boolean; clasificacion?: string; error?: string }> = [];
    let totalClassified = 0;
    let totalErrors = 0;

    for (let batchIdx = 0; batchIdx < batches.length; batchIdx++) {
      const batch = batches[batchIdx];

      const candidatesForPrompt = batch.map((record) => ({
        recordId: record.id,
        name: buildCandidateName(record.fields),
        title: (record.fields['Titulo LinkedIn'] || '').trim() || 'Sin titulo',
        company: (record.fields['Empresa Actual'] || '').trim() || 'Sin empresa',
        location: (record.fields.Ubicacion || '').trim() || 'Sin ubicación',
      }));

      const sessionKey = buildAgentSessionKey(agent.name);
      const baselineMessages = await getAssistantMessagesFromOpenClaw(sessionKey);
      const baselineTimestamp = baselineMessages[baselineMessages.length - 1]?.timestamp;

      const prompt = buildClassificationPrompt({
        agentName: agent.name,
        jobName,
        jd,
        candidates: candidatesForPrompt,
        batchIndex: batchIdx,
        totalBatches: batches.length,
      });

      await client.call('chat.send', {
        sessionKey,
        message: prompt,
        idempotencyKey: `classify-candidates-${jobRecordId}-batch${batchIdx}-${Date.now()}`,
      });

      try {
        const classifications = await waitForClassifications(sessionKey, baselineTimestamp);
        const classificationMap = new Map(
          classifications.map((c) => [c.record_id, c])
        );
        const nowIso = new Date().toISOString();

        for (const record of batch) {
          const classification = classificationMap.get(record.id);
          if (classification) {
            try {
              await updateAirtableRecord(candidatesTableName, record.id, {
                'Clasificación': classification.clasificacion,
                Confianza: classification.confianza,
                Razonamiento: classification.razonamiento,
                'Señales positivas': classification.senales_positivas || '',
                'Señales de riesgo': classification.senales_de_riesgo || '',
                'Clasificado por': agent.name,
                'Fecha clasificación': nowIso,
              });
              allResults.push({ recordId: record.id, success: true, clasificacion: classification.clasificacion });
              totalClassified++;
            } catch (updateErr) {
              allResults.push({ recordId: record.id, success: false, error: (updateErr as Error).message });
              totalErrors++;
            }
          } else {
            allResults.push({ recordId: record.id, success: false, error: 'No classification returned by agent' });
            totalErrors++;
          }
        }
      } catch (batchErr) {
        for (const record of batch) {
          allResults.push({ recordId: record.id, success: false, error: (batchErr as Error).message });
          totalErrors++;
        }
      }
    }

    const summary = {
      preseleccionado: allResults.filter((r) => r.clasificacion === 'Preseleccionado').length,
      descartado: allResults.filter((r) => r.clasificacion === 'Descartado').length,
      revisar: allResults.filter((r) => r.clasificacion === 'Revisar').length,
    };

    return NextResponse.json({
      success: true,
      agent: agent.name,
      job: { id: job.id, name: jobName },
      total_candidates: candidateRecords.length,
      classified_count: totalClassified,
      error_count: totalErrors,
      batch_count: batches.length,
      batch_size: batchSize,
      mode: force ? 'force' : 'unclassified_only',
      summary,
      results: allResults,
    });
  } catch (error) {
    console.error('Failed to classify candidates:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Failed to classify candidates' },
      { status: 500 }
    );
  }
}
