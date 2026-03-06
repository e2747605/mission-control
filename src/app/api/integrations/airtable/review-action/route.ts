import { NextRequest, NextResponse } from 'next/server';
import { getAirtableRecord, updateAirtableRecord } from '@/lib/integrations/airtable';

const SEARCH_QUERIES_TABLE = 'Search Queries';
const REVIEW_PENDING = 'Pendiente';
const REVIEW_APPROVED = 'Aprobado para usar';
const REVIEW_CHANGES = 'Requiere cambios';
const DEFAULT_QUERY_READY_STATUS = 'Listo para buscar';
const DEFAULT_AGENT_NAME = 'Interpretador';
const DEFAULT_WORKSPACE_ID = 'default';

type ReviewActionRequest = {
  queryRecordId?: string;
  action?: string;
  feedback?: string;
  workspaceId?: string;
  agentName?: string;
  triggerSourcer?: boolean;
  triggerRegeneration?: boolean;
  regenerationCount?: number;
  sourcerOptions?: Record<string, unknown>;
};

type SearchQueryFields = {
  'Query Name'?: string;
  Job?: string[];
  'Revisión Usuario'?: string;
  'Feedback del query'?: string;
  Status?: string;
  Notes?: string;
  'Continuar en'?: string;
};

function normalize(value: string | undefined | null): string {
  return (value || '').trim().toLowerCase();
}

function mapAction(value: string | undefined | null): string | null {
  const normalized = normalize(value);
  if (normalized === normalize(REVIEW_APPROVED)) {
    return REVIEW_APPROVED;
  }
  if (normalized === normalize(REVIEW_CHANGES)) {
    return REVIEW_CHANGES;
  }
  if (normalized === normalize(REVIEW_PENDING)) {
    return REVIEW_PENDING;
  }
  return null;
}

function buildNotes(existing: string | undefined, feedback: string | undefined): string | undefined {
  const cleanFeedback = feedback?.trim();
  if (!cleanFeedback) {
    return undefined;
  }

  const timestamp = new Date().toISOString();
  const line = `[${timestamp}] Revisión usuario: ${cleanFeedback}`;
  return existing?.trim() ? `${existing.trim()}\n${line}` : line;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({})) as ReviewActionRequest;
    const queryRecordId = body.queryRecordId?.trim();

    if (!queryRecordId) {
      return NextResponse.json({ error: 'queryRecordId is required' }, { status: 400 });
    }

    const query = await getAirtableRecord<SearchQueryFields>(SEARCH_QUERIES_TABLE, queryRecordId);
    const jobRecordId = Array.isArray(query.fields.Job) ? query.fields.Job[0] : undefined;
    if (!jobRecordId) {
      return NextResponse.json({ error: 'Query is not linked to a Job' }, { status: 400 });
    }

    const action = mapAction(body.action) || mapAction(query.fields['Revisión Usuario']);
    if (!action) {
      return NextResponse.json(
        { error: `Unsupported review action. Allowed: "${REVIEW_PENDING}", "${REVIEW_APPROVED}", "${REVIEW_CHANGES}"` },
        { status: 400 }
      );
    }

    const missionControlUrl = process.env.MISSION_CONTROL_URL?.trim() || request.nextUrl.origin;
    const updates: Partial<SearchQueryFields> = {};
    const feedbackFromBody = body.feedback?.trim();
    const feedbackFromField = query.fields['Feedback del query']?.trim();
    const resolvedFeedback = feedbackFromBody || feedbackFromField;

    if (action === REVIEW_APPROVED) {
      updates.Status = 'Approved';
      updates['Revisión Usuario'] = REVIEW_APPROVED;
    } else if (action === REVIEW_CHANGES) {
      updates.Status = 'Draft';
      updates['Revisión Usuario'] = REVIEW_CHANGES;
      updates.Notes = buildNotes(query.fields.Notes, resolvedFeedback) || query.fields.Notes;
    } else {
      updates['Revisión Usuario'] = REVIEW_PENDING;
    }

    await updateAirtableRecord<SearchQueryFields>(SEARCH_QUERIES_TABLE, queryRecordId, updates);

    let sourcerRun: unknown = null;
    let regenerationRun: unknown = null;

    if (action === REVIEW_APPROVED && body.triggerSourcer !== false) {
      const sourcerPayload = {
        jobRecordId,
        queryRecordIds: [queryRecordId],
        onlyStatus: DEFAULT_QUERY_READY_STATUS,
        onlyReviewStatus: REVIEW_APPROVED,
        maxQueries: 1,
        ensureCandidatesFields: false,
        ...(body.sourcerOptions || {}),
      };

      const sourcerResponse = await fetch(`${missionControlUrl}/api/integrations/airtable/run-sourcer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sourcerPayload),
      });
      sourcerRun = await sourcerResponse.json().catch(() => ({ error: 'Invalid sourcer response' }));
    }

    if (action === REVIEW_CHANGES && body.triggerRegeneration !== false) {
      const regenerationCount = Math.max(1, Math.min(body.regenerationCount || 1, 3));
      const runJobPayload = {
        jobRecordId,
        workspaceId: body.workspaceId?.trim() || DEFAULT_WORKSPACE_ID,
        agentName: body.agentName?.trim() || DEFAULT_AGENT_NAME,
        append: true,
        additionalCount: regenerationCount,
        reviewFeedback: resolvedFeedback || `El usuario marcó esta query como "${REVIEW_CHANGES}". Regenerar más precisa.`,
        focusQueryRecordId: queryRecordId,
      };

      const regenerationResponse = await fetch(`${missionControlUrl}/api/integrations/airtable/run-job`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(runJobPayload),
      });
      regenerationRun = await regenerationResponse.json().catch(() => ({ error: 'Invalid run-job response' }));
    }

    return NextResponse.json({
      success: true,
      queryRecordId,
      jobRecordId,
      action,
      feedback_used: resolvedFeedback || null,
      sourcer_run: sourcerRun,
      regeneration_run: regenerationRun,
    });
  } catch (error) {
    console.error('Failed to process Airtable review action:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Failed to process review action' },
      { status: 500 }
    );
  }
}
