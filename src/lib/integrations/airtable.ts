const AIRTABLE_API_BASE = 'https://api.airtable.com/v0';

export type AirtableRecord<TFields extends Record<string, unknown>> = {
  id: string;
  createdTime?: string;
  fields: TFields;
};

type AirtableErrorResponse = {
  error?: {
    type?: string;
    message?: string;
  };
};

type AirtableListResponse<TFields extends Record<string, unknown>> = {
  records?: Array<AirtableRecord<TFields>>;
  offset?: string;
};

export type AirtableFieldSchema = {
  id: string;
  name: string;
  type: string;
};

export type AirtableTableSchema = {
  id: string;
  name: string;
  fields: AirtableFieldSchema[];
};

export type AirtableFieldSpec = {
  name: string;
  type: string;
  description?: string;
  options?: Record<string, unknown>;
};

type AirtableMetaTablesResponse = {
  tables?: AirtableTableSchema[];
};

type AirtableMetaTableResponse = {
  id: string;
  name: string;
  fields?: AirtableFieldSchema[];
};

function getAirtableConfig() {
  const apiKey = process.env.AIRTABLE_API_KEY;
  const baseId = process.env.AIRTABLE_BASE_ID;

  if (!apiKey) {
    throw new Error('Missing AIRTABLE_API_KEY');
  }

  if (!baseId) {
    throw new Error('Missing AIRTABLE_BASE_ID');
  }

  return { apiKey, baseId };
}

function buildTableUrl(tableName: string, recordId?: string): string {
  const { baseId } = getAirtableConfig();
  const encodedTable = encodeURIComponent(tableName);
  const encodedRecordId = recordId ? `/${encodeURIComponent(recordId)}` : '';
  return `${AIRTABLE_API_BASE}/${baseId}/${encodedTable}${encodedRecordId}`;
}

async function airtableRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const { apiKey } = getAirtableConfig();
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({})) as AirtableErrorResponse;
    throw new Error(errorBody.error?.message || `Airtable request failed with status ${response.status}`);
  }

  return response.json() as Promise<T>;
}

function buildMetaTablesUrl(tableId?: string): string {
  const { baseId } = getAirtableConfig();
  return `${AIRTABLE_API_BASE}/meta/bases/${baseId}/tables${tableId ? `/${encodeURIComponent(tableId)}` : ''}`;
}

async function airtableMetaRequest<T>(url: string, init?: RequestInit): Promise<T> {
  return airtableRequest<T>(url, init);
}

export async function getAirtableRecord<TFields extends Record<string, unknown>>(
  tableName: string,
  recordId: string
): Promise<AirtableRecord<TFields>> {
  return airtableRequest<AirtableRecord<TFields>>(buildTableUrl(tableName, recordId));
}

export async function getAirtableRecordsByIds<TFields extends Record<string, unknown>>(
  tableName: string,
  recordIds: string[]
): Promise<Array<AirtableRecord<TFields>>> {
  const records: Array<AirtableRecord<TFields>> = [];

  for (const recordId of recordIds) {
    records.push(await getAirtableRecord<TFields>(tableName, recordId));
  }

  return records;
}

export async function listAirtableRecords<TFields extends Record<string, unknown>>(
  tableName: string,
  options?: {
    maxRecords?: number;
    filterByFormula?: string;
    fields?: string[];
    view?: string;
  }
): Promise<Array<AirtableRecord<TFields>>> {
  const maxRecords = Math.max(1, Math.min(options?.maxRecords || 100, 1000));
  const allRecords: Array<AirtableRecord<TFields>> = [];
  let offset: string | undefined;

  while (allRecords.length < maxRecords) {
    const params = new URLSearchParams();
    params.set('pageSize', String(Math.min(100, maxRecords - allRecords.length)));
    params.set('maxRecords', String(maxRecords));

    if (offset) {
      params.set('offset', offset);
    }

    if (options?.filterByFormula?.trim()) {
      params.set('filterByFormula', options.filterByFormula.trim());
    }

    if (options?.view?.trim()) {
      params.set('view', options.view.trim());
    }

    if (Array.isArray(options?.fields) && options.fields.length > 0) {
      for (const field of options.fields) {
        if (field?.trim()) {
          params.append('fields[]', field.trim());
        }
      }
    }

    const response = await airtableRequest<AirtableListResponse<TFields>>(
      `${buildTableUrl(tableName)}?${params.toString()}`
    );
    const records = response.records || [];
    allRecords.push(...records);

    offset = response.offset;
    if (!offset || records.length === 0) {
      break;
    }
  }

  return allRecords.slice(0, maxRecords);
}

export async function createAirtableRecords<TFields extends Record<string, unknown>>(
  tableName: string,
  records: TFields[]
): Promise<Array<AirtableRecord<TFields>>> {
  if (records.length === 0) {
    return [];
  }

  const created: Array<AirtableRecord<TFields>> = [];

  for (let index = 0; index < records.length; index += 10) {
    const batch = records.slice(index, index + 10);
    const payload = {
      typecast: true,
      records: batch.map((fields) => ({ fields })),
    };

    const response = await airtableRequest<{ records: Array<AirtableRecord<TFields>> }>(buildTableUrl(tableName), {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    created.push(...(response.records || []));
  }

  return created;
}

export async function updateAirtableRecord<TFields extends Record<string, unknown>>(
  tableName: string,
  recordId: string,
  fields: Partial<TFields>
): Promise<AirtableRecord<TFields>> {
  return airtableRequest<AirtableRecord<TFields>>(buildTableUrl(tableName, recordId), {
    method: 'PATCH',
    body: JSON.stringify({ typecast: true, fields }),
  });
}

export async function deleteAirtableRecords(
  tableName: string,
  recordIds: string[]
): Promise<string[]> {
  if (recordIds.length === 0) {
    return [];
  }

  const deletedIds: string[] = [];

  for (let index = 0; index < recordIds.length; index += 10) {
    const batch = recordIds.slice(index, index + 10);
    const params = new URLSearchParams();
    for (const recordId of batch) {
      params.append('records[]', recordId);
    }

    const response = await airtableRequest<{ records?: Array<{ id: string; deleted: boolean }> }>(
      `${buildTableUrl(tableName)}?${params.toString()}`,
      { method: 'DELETE' }
    );

    deletedIds.push(...(response.records || []).filter((record) => record.deleted).map((record) => record.id));
  }

  return deletedIds;
}

export async function listAirtableTables(): Promise<AirtableTableSchema[]> {
  const response = await airtableMetaRequest<AirtableMetaTablesResponse>(buildMetaTablesUrl());
  return response.tables || [];
}

export async function createAirtableTable(
  tableName: string,
  fields: AirtableFieldSpec[]
): Promise<AirtableTableSchema> {
  if (!tableName.trim()) {
    throw new Error('tableName is required');
  }

  if (!Array.isArray(fields) || fields.length === 0) {
    throw new Error('At least one field is required to create an Airtable table');
  }

  const response = await airtableMetaRequest<AirtableMetaTableResponse>(buildMetaTablesUrl(), {
    method: 'POST',
    body: JSON.stringify({
      name: tableName.trim(),
      fields: fields.map((field) => ({
        name: field.name,
        type: field.type,
        ...(field.description ? { description: field.description } : {}),
        ...(field.options ? { options: field.options } : {}),
      })),
    }),
  });

  return {
    id: response.id,
    name: response.name,
    fields: response.fields || [],
  };
}

export async function createAirtableField(
  tableId: string,
  field: AirtableFieldSpec
): Promise<AirtableFieldSchema> {
  if (!tableId.trim()) {
    throw new Error('tableId is required');
  }

  if (!field.name.trim()) {
    throw new Error('field.name is required');
  }

  if (!field.type.trim()) {
    throw new Error('field.type is required');
  }

  return airtableMetaRequest<AirtableFieldSchema>(`${buildMetaTablesUrl(tableId)}/fields`, {
    method: 'POST',
    body: JSON.stringify({
      name: field.name.trim(),
      type: field.type.trim(),
      ...(field.description ? { description: field.description } : {}),
      ...(field.options ? { options: field.options } : {}),
    }),
  });
}

export async function ensureAirtableTableFields(
  tableName: string,
  requiredFields: AirtableFieldSpec[]
): Promise<{
  tableId: string;
  tableName: string;
  createdTable: boolean;
  createdFields: string[];
  existingFields: string[];
}> {
  if (!tableName.trim()) {
    throw new Error('tableName is required');
  }

  if (!Array.isArray(requiredFields) || requiredFields.length === 0) {
    throw new Error('requiredFields is required');
  }

  const tables = await listAirtableTables();
  const normalizedTableName = tableName.trim().toLowerCase();
  let table = tables.find((item) => item.name.trim().toLowerCase() === normalizedTableName);
  let createdTable = false;

  if (!table) {
    table = await createAirtableTable(tableName.trim(), requiredFields);
    createdTable = true;
  }

  const existingNames = new Set((table.fields || []).map((field) => field.name.trim().toLowerCase()));
  const createdFields: string[] = [];
  const existingFields: string[] = [];

  for (const field of requiredFields) {
    const normalizedFieldName = field.name.trim().toLowerCase();
    if (!normalizedFieldName) {
      continue;
    }

    if (existingNames.has(normalizedFieldName)) {
      existingFields.push(field.name);
      continue;
    }

    await createAirtableField(table.id, field);
    existingNames.add(normalizedFieldName);
    createdFields.push(field.name);
  }

  return {
    tableId: table.id,
    tableName: table.name,
    createdTable,
    createdFields,
    existingFields,
  };
}
