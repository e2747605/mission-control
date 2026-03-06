import { NextRequest, NextResponse } from 'next/server';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';

// Lazy-load playwright (optional heavy dependency ~115MB)
async function getPlaywright() {
  try {
    return await import('playwright');
  } catch {
    throw new Error('playwright is not installed. Install it with: npm install playwright');
  }
}

// Use generic types for Playwright — actual types resolved at runtime
type Page = Awaited<ReturnType<Awaited<ReturnType<Awaited<ReturnType<typeof getPlaywright>>['chromium']['launch']>>['newPage']>>;
type Locator = ReturnType<Page['locator']>;
import path from 'path';
import {
  createAirtableRecords,
  ensureAirtableTableFields,
  getAirtableRecord,
  getAirtableRecordsByIds,
  listAirtableRecords,
  listAirtableTables,
  updateAirtableRecord,
  type AirtableTableSchema,
  type AirtableFieldSpec,
} from '@/lib/integrations/airtable';

const JOBS_TABLE = 'Jobs';
const SEARCH_QUERIES_TABLE = 'Search Queries';
const DEFAULT_QUERY_STATUS = 'Listo para buscar';
const DEFAULT_NEXT_STATUS = 'Query cargada en Sales Navigator';
const DEFAULT_SEARCH_URL = 'https://www.linkedin.com/sales/search/people';
const DEFAULT_DELAY_MS = 3500;
const DEFAULT_SLOW_DELAY_MIN_MS = 5000;
const DEFAULT_SLOW_DELAY_MAX_MS = 12000;
const DEFAULT_TYPE_DELAY_MIN_MS = 90;
const DEFAULT_TYPE_DELAY_MAX_MS = 220;
const DEFAULT_BREAK_EVERY = 3;
const DEFAULT_BREAK_MS = 45000;
const DEFAULT_RESULTS_PER_PAGE = 25;
const DEFAULT_PAGE_COUNT_FIELD = 'Cantidad de hojas';
const DEFAULT_TOTAL_RESULTS_FIELD = 'Total resultados SN';
const DEFAULT_SALES_URL_FIELD = 'Sales Nav URL';
const DEFAULT_CANDIDATES_TABLE = 'Candidates';
const DEFAULT_ALLOW_MANUAL_LOGIN = true;
const DEFAULT_MANUAL_LOGIN_TIMEOUT_MS = 180000;
const DEFAULT_HEADLESS = false;
const DEFAULT_MAX_QUERIES = 5;
const DEFAULT_MAX_SAFE_RESULTS = 500;
const DEFAULT_STOP_ON_HIGH_VOLUME = true;
const DEFAULT_HIGH_VOLUME_STATUS = 'Requiere ajuste (volumen alto)';
const DEFAULT_COOLDOWN_MS = 120000;
const DEFAULT_ENABLE_WARMUP = true;
const DEFAULT_RUNTIME_DIR = path.resolve(process.cwd(), '.runtime');
const DEFAULT_STORAGE_STATE_PATH = path.join(DEFAULT_RUNTIME_DIR, 'sales-navigator-storage-state.json');
const DEFAULT_LAST_RUN_AT_PATH = path.join(DEFAULT_RUNTIME_DIR, 'sourcer-last-run-at.txt');
const DEFAULT_EVIDENCE_DIR = path.join(DEFAULT_RUNTIME_DIR, 'sourcer-evidence');
const DEFAULT_CAPTURE_CANDIDATES = true;
const DEFAULT_MAX_CANDIDATES_PER_QUERY = 0; // 0 = all visible candidates per page
const DEFAULT_PAGE_BLOCK_SIZE = 3;
const DEFAULT_RESUME_FROM_CURSOR = true;
const DEFAULT_CURSOR_FIELD = 'Última página procesada';
const DEFAULT_HIGH_VOLUME_REVIEW_STATUS = 'Requiere cambios';
const DEFAULT_HIGH_VOLUME_QUERY_STATUS = 'Draft';
const DEFAULT_HIGH_VOLUME_FEEDBACK_FIELD = 'Feedback del query';
const DEFAULT_AUTO_SUBDIVIDE_HIGH_VOLUME = true;
const DEFAULT_SUBDIVIDE_QUERY_COUNT = 3;
const DEFAULT_SUBDIVIDE_WORKSPACE_ID = 'default';
const DEFAULT_SUBDIVIDE_AGENT_NAME = 'Interpretador';
const DEFAULT_CANDIDATES_FIELDS: AirtableFieldSpec[] = [
  { name: 'Nombre', type: 'singleLineText' },
  { name: 'Apellido', type: 'singleLineText' },
  { name: 'Titulo LinkedIn', type: 'singleLineText' },
  { name: 'Empresa Actual', type: 'singleLineText' },
  { name: 'Ubicacion', type: 'singleLineText' },
  { name: 'URL Perfil', type: 'url' },
  { name: 'Query Name', type: 'singleLineText' },
  { name: 'Query Record ID', type: 'singleLineText' },
  { name: 'Job Record ID', type: 'singleLineText' },
  { name: 'Total resultados query', type: 'number', options: { precision: 0 } },
  { name: 'Cantidad de hojas query', type: 'number', options: { precision: 0 } },
  {
    name: 'Fecha captura',
    type: 'dateTime',
    options: {
      dateFormat: { name: 'local', format: 'l' },
      timeFormat: { name: '24hour', format: 'HH:mm' },
      timeZone: 'client',
    },
  },
];

type RunSourcerRequest = {
  jobRecordId?: string;
  onlyStatus?: string | null;
  onlyReviewStatus?: string | null;
  queryRecordIds?: string[];
  nextStatus?: string | null;
  updateStatus?: boolean;
  dryRun?: boolean;
  headless?: boolean;
  saveSearches?: boolean;
  maxQueries?: number;
  delayMs?: number;
  slowMode?: boolean;
  delayMinMs?: number;
  delayMaxMs?: number;
  typeDelayMinMs?: number;
  typeDelayMaxMs?: number;
  breakEvery?: number;
  breakMs?: number;
  abortOnBlockedFlow?: boolean;
  ensureCandidatesFields?: boolean;
  candidatesTableName?: string | null;
  captureCounts?: boolean;
  resultsPerPage?: number;
  pageCountField?: string | null;
  totalResultsField?: string | null;
  salesUrlField?: string | null;
  allowManualLogin?: boolean;
  manualLoginTimeoutMs?: number;
  cooldownMs?: number;
  maxSafeResults?: number;
  stopOnHighVolume?: boolean;
  highVolumeStatus?: string | null;
  warmUp?: boolean;
  evidenceDir?: string | null;
  captureCandidates?: boolean;
  maxCandidatesPerQuery?: number;
  pageBlockSize?: number;
  startPage?: number;
  resumeFromCursor?: boolean;
  cursorField?: string | null;
  autoSubdivideHighVolume?: boolean;
  subdivideQueryCount?: number;
  subdivideWorkspaceId?: string;
  subdivideAgentName?: string;
};

type JobFields = {
  'Job Name'?: string;
  'Search Queries'?: string[];
};

type SearchQueryFields = {
  'Query Name'?: string;
  'País'?: string;
  'Cargo Incluído - Li'?: string;
  'Palabras Claves - Li'?: string;
  'Ubicación - Li'?: string;
  'Continuar en'?: string;
  'Revisión Usuario'?: string;
  'Feedback del query'?: string;
  Status?: string;
  'Cargo Excluído - Li'?: string;
  'Cargo Anterior'?: string;
  'Idioma del perfil - Li'?: string[];
  'Última página procesada'?: number;
  [key: string]: unknown;
};

type CandidateQuery = {
  id: string;
  fields: SearchQueryFields;
  queryName: string;
  searchText: string;
  includedTitleTerms: string[];
  excludedTitleTerms: string[];
  lastProcessedPage: number;
};

type QueryResult = {
  id: string;
  query_name: string;
  status: 'loaded' | 'failed' | 'skipped';
  search_text: string;
  source_status: string;
  sales_url?: string;
  saved_search?: boolean;
  airtable_status_updated?: boolean;
  error?: string;
  warning?: string;
  total_results?: number | null;
  page_count?: number | null;
  high_volume?: boolean;
  stopped_reason?: string;
  evidence_path?: string;
  evidence_url?: string;
  candidates_created?: number;
  page_start?: number;
  page_end?: number;
  has_more_pages?: boolean;
  subdivision_triggered?: boolean;
  subdivision_created_query_count?: number;
  subdivision_error?: string;
};

type ScrapedCandidate = {
  name: string;
  title: string;
  company: string;
  location: string;
  profileUrl: string;
};

type CandidateFieldMap = {
  candidateName?: string | null;
  nombre?: string | null;
  apellido?: string | null;
  title?: string | null;
  headline?: string | null;
  company?: string | null;
  currentCompany?: string | null;
  location?: string | null;
  ubicacion?: string | null;
  profileUrl?: string | null;
  linkedinUrl?: string | null;
  queryName?: string | null;
  queryRecordId?: string | null;
  sourceQuery?: string | null;
  jobRecordId?: string | null;
  jobLink?: string | null;
  totalResultsQuery?: string | null;
  pageCountQuery?: string | null;
  captureDate?: string | null;
};

type SalesNavigatorConfig = {
  email?: string;
  password?: string;
  storageStatePath?: string;
  searchUrl: string;
  headless: boolean;
  allowManualLogin: boolean;
  manualLoginTimeoutMs: number;
};

type SlowModeConfig = {
  enabled: boolean;
  fixedDelayMs: number;
  delayMinMs: number;
  delayMaxMs: number;
  typeDelayMinMs: number;
  typeDelayMaxMs: number;
  breakEvery: number;
  breakMs: number;
  abortOnBlockedFlow: boolean;
};

type SafetyConfig = {
  cooldownMs: number;
  maxSafeResults: number;
  stopOnHighVolume: boolean;
  highVolumeStatus: string | null;
  warmUp: boolean;
  evidenceDir: string;
};

function normalize(value: string | undefined | null): string {
  return (value || '').trim().toLowerCase();
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function clampInteger(value: number, min: number, max: number): number {
  return Math.trunc(clampNumber(value, min, max));
}

function randomBetween(min: number, max: number): number {
  if (max <= min) {
    return min;
  }
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function isBlockedFlowError(error: unknown): boolean {
  const message = (error as Error)?.message || '';
  return /captcha|checkpoint|challenge|verificaci[oó]n|señal de riesgo|risk/i.test(message);
}

function resolveOptionalPath(rawPath: string | undefined): string | undefined {
  if (!rawPath || !rawPath.trim()) {
    return undefined;
  }

  const cleanPath = rawPath.trim();
  return path.isAbsolute(cleanPath) ? cleanPath : path.resolve(process.cwd(), cleanPath);
}

function getSlowModeConfig(body: RunSourcerRequest): SlowModeConfig {
  const fixedDelayMs = clampInteger(body.delayMs ?? DEFAULT_DELAY_MS, 0, 30000);
  const delayMinMs = clampInteger(body.delayMinMs ?? DEFAULT_SLOW_DELAY_MIN_MS, 0, 60000);
  const delayMaxMs = clampInteger(body.delayMaxMs ?? DEFAULT_SLOW_DELAY_MAX_MS, delayMinMs, 90000);
  const typeDelayMinMs = clampInteger(body.typeDelayMinMs ?? DEFAULT_TYPE_DELAY_MIN_MS, 0, 1000);
  const typeDelayMaxMs = clampInteger(body.typeDelayMaxMs ?? DEFAULT_TYPE_DELAY_MAX_MS, typeDelayMinMs, 2000);

  return {
    enabled: body.slowMode !== false,
    fixedDelayMs,
    delayMinMs,
    delayMaxMs,
    typeDelayMinMs,
    typeDelayMaxMs,
    breakEvery: clampInteger(body.breakEvery ?? DEFAULT_BREAK_EVERY, 1, 50),
    breakMs: clampInteger(body.breakMs ?? DEFAULT_BREAK_MS, 0, 300000),
    abortOnBlockedFlow: body.abortOnBlockedFlow !== false,
  };
}

async function waitHuman(page: Page, slowConfig: SlowModeConfig) {
  if (!slowConfig.enabled) {
    if (slowConfig.fixedDelayMs > 0) {
      await page.waitForTimeout(slowConfig.fixedDelayMs);
    }
    return;
  }

  const delay = randomBetween(slowConfig.delayMinMs, slowConfig.delayMaxMs);
  if (delay > 0) {
    await page.waitForTimeout(delay);
  }
}

async function typeLikeHuman(input: Locator, text: string, slowConfig: SlowModeConfig) {
  await input.click({ timeout: 5000 });
  await input.fill('', { timeout: 5000 });

  if (!slowConfig.enabled) {
    await input.fill(text, { timeout: 10000 });
    return;
  }

  for (const char of text) {
    await input.type(char, { delay: randomBetween(slowConfig.typeDelayMinMs, slowConfig.typeDelayMaxMs) });
    if (Math.random() < 0.03) {
      await input.page().waitForTimeout(randomBetween(200, 700));
    }
  }
}

function getSalesNavigatorConfig(body: RunSourcerRequest): SalesNavigatorConfig {
  const envHeadless = normalize(process.env.SALES_NAVIGATOR_HEADLESS) === 'true';
  const envAllowManualLogin = normalize(process.env.SALES_NAVIGATOR_ALLOW_MANUAL_LOGIN || '') !== 'false';
  const envManualTimeout =
    Number.parseInt(process.env.SALES_NAVIGATOR_MANUAL_LOGIN_TIMEOUT_MS || '', 10) || DEFAULT_MANUAL_LOGIN_TIMEOUT_MS;
  const manualLoginTimeoutMs = clampInteger(
    body.manualLoginTimeoutMs ?? envManualTimeout,
    10000,
    600000
  );

  const headless = typeof body.headless === 'boolean' ? body.headless : envHeadless || DEFAULT_HEADLESS;
  const allowManualLogin = body.allowManualLogin === undefined
    ? envAllowManualLogin
    : body.allowManualLogin;
  const storageStatePath = resolveOptionalPath(process.env.SALES_NAVIGATOR_STORAGE_STATE_PATH) || DEFAULT_STORAGE_STATE_PATH;

  return {
    email: process.env.SALES_NAVIGATOR_EMAIL?.trim() || process.env.LINKEDIN_EMAIL?.trim(),
    password: process.env.SALES_NAVIGATOR_PASSWORD?.trim() || process.env.LINKEDIN_PASSWORD?.trim(),
    storageStatePath,
    searchUrl: process.env.SALES_NAVIGATOR_SEARCH_URL?.trim() || DEFAULT_SEARCH_URL,
    headless,
    allowManualLogin: allowManualLogin && !headless ? DEFAULT_ALLOW_MANUAL_LOGIN : false,
    manualLoginTimeoutMs,
  };
}

function getSafetyConfig(body: RunSourcerRequest): SafetyConfig {
  const requestedHighVolumeStatus = body.highVolumeStatus === undefined ? DEFAULT_HIGH_VOLUME_STATUS : body.highVolumeStatus;
  const requestedEvidenceDir = body.evidenceDir?.trim();

  return {
    cooldownMs: clampInteger(body.cooldownMs ?? DEFAULT_COOLDOWN_MS, 0, 3600000),
    maxSafeResults: clampInteger(body.maxSafeResults ?? DEFAULT_MAX_SAFE_RESULTS, 1, 100000),
    stopOnHighVolume: body.stopOnHighVolume ?? DEFAULT_STOP_ON_HIGH_VOLUME,
    highVolumeStatus: typeof requestedHighVolumeStatus === 'string' && requestedHighVolumeStatus.trim()
      ? requestedHighVolumeStatus.trim()
      : null,
    warmUp: body.warmUp ?? DEFAULT_ENABLE_WARMUP,
    evidenceDir: requestedEvidenceDir || DEFAULT_EVIDENCE_DIR,
  };
}

function ensureDirIfMissing(dirPath: string) {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}

function getLastRunAtMs(lastRunAtPath: string): number | null {
  if (!existsSync(lastRunAtPath)) {
    return null;
  }

  try {
    const raw = readFileSync(lastRunAtPath, 'utf8').trim();
    const value = Number.parseInt(raw, 10);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function setLastRunAtMs(lastRunAtPath: string, timestampMs: number) {
  const dir = path.dirname(lastRunAtPath);
  ensureDirIfMissing(dir);
  writeFileSync(lastRunAtPath, String(timestampMs), 'utf8');
}

function checkCooldownRemainingMs(lastRunAtPath: string, cooldownMs: number): number {
  if (cooldownMs <= 0) {
    return 0;
  }

  const lastRunAt = getLastRunAtMs(lastRunAtPath);
  if (!lastRunAt) {
    return 0;
  }

  const elapsed = Date.now() - lastRunAt;
  if (elapsed >= cooldownMs) {
    return 0;
  }

  return cooldownMs - elapsed;
}

function sanitizeForFilename(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'query';
}

function resolveFieldName(
  requestedField: string | null | undefined,
  existingFields: Set<string>,
  aliases: string[] = []
): string | null {
  const candidates = [
    ...(requestedField && requestedField.trim() ? [requestedField.trim()] : []),
    ...aliases,
  ];

  for (const candidate of candidates) {
    if (existingFields.has(candidate)) {
      return candidate;
    }
  }

  return null;
}

function extractFieldNames(table: AirtableTableSchema | undefined): Set<string> {
  return new Set((table?.fields || []).map((field) => field.name));
}

function resolveCandidateFieldMap(existingFields: Set<string>): CandidateFieldMap {
  if (existingFields.size === 0) {
    return {
      nombre: 'Nombre',
      apellido: 'Apellido',
      title: 'Titulo LinkedIn',
      company: 'Empresa Actual',
      location: 'Ubicacion',
      profileUrl: 'URL Perfil',
      queryName: 'Query Name',
      queryRecordId: 'Query Record ID',
      jobRecordId: 'Job Record ID',
      totalResultsQuery: 'Total resultados query',
      pageCountQuery: 'Cantidad de hojas query',
      captureDate: 'Fecha captura',
    };
  }

  return {
    candidateName: resolveFieldName('Candidate Name', existingFields, []),
    nombre: resolveFieldName('Nombre', existingFields, []),
    apellido: resolveFieldName('Apellido', existingFields, ['Last Name']),
    title: resolveFieldName('Titulo LinkedIn', existingFields, []),
    headline: resolveFieldName('Headline', existingFields, []),
    company: resolveFieldName('Empresa Actual', existingFields, []),
    currentCompany: resolveFieldName('Current Company', existingFields, []),
    location: resolveFieldName('Ubicacion', existingFields, []),
    ubicacion: resolveFieldName('Location', existingFields, []),
    profileUrl: resolveFieldName('URL Perfil', existingFields, []),
    linkedinUrl: resolveFieldName('LinkedIn URL', existingFields, []),
    queryName: resolveFieldName('Query Name', existingFields, []),
    queryRecordId: resolveFieldName('Query Record ID', existingFields, []),
    sourceQuery: resolveFieldName('Source Query', existingFields, []),
    jobRecordId: resolveFieldName('Job Record ID', existingFields, []),
    jobLink: resolveFieldName('Job', existingFields, []),
    totalResultsQuery: resolveFieldName('Total resultados query', existingFields, []),
    pageCountQuery: resolveFieldName('Cantidad de hojas query', existingFields, []),
    captureDate: resolveFieldName('Fecha captura', existingFields, []),
  };
}

function safeText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function toInteger(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value || ''), 10);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

function getCursorFromFields(fields: SearchQueryFields, preferredField?: string | null): number {
  const candidates = [
    preferredField || '',
    'Última página procesada',
    'Ultima pagina procesada',
    'Last Processed Page',
  ].filter(Boolean);

  for (const fieldName of candidates) {
    const value = toInteger(fields[fieldName]);
    if (value !== null && value >= 0) {
      return value;
    }
  }

  return 0;
}

function escapeFormulaValue(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function buildPageWindow(params: {
  requestedStartPage: number;
  pageBlockSize: number;
  pageCount: number | null;
}): { startPage: number; endPage: number; hasMorePages: boolean } | null {
  const startPage = Math.max(1, params.requestedStartPage);
  if (params.pageCount !== null && startPage > params.pageCount) {
    return null;
  }

  const maxEnd = params.pageCount === null
    ? startPage
    : params.pageCount;
  const endPage = Math.min(startPage + Math.max(1, params.pageBlockSize) - 1, maxEnd);
  const hasMorePages = params.pageCount !== null && endPage < params.pageCount;

  return { startPage, endPage, hasMorePages };
}

function normalizeForCompare(value: string): string {
  return safeText(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function goToResultsPage(page: Page, targetPage: number, slowConfig: SlowModeConfig): Promise<void> {
  if (targetPage <= 1) {
    return;
  }

  const pageSelectors = [
    `button[aria-label="Page ${targetPage}"]`,
    `button[aria-label="Página ${targetPage}"]`,
    `li[data-test-pagination-page-btn="${targetPage}"] button`,
    `button:has-text("${targetPage}")`,
  ];

  for (const selector of pageSelectors) {
    const locator = page.locator(selector).first();
    try {
      await locator.waitFor({ state: 'visible', timeout: 2500 });
      await waitHuman(page, slowConfig);
      await locator.click({ timeout: 2500 });
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);
      return;
    } catch {
      // try next selector
    }
  }

  const currentUrl = page.url();
  if (!currentUrl) {
    throw new Error(`No se pudo navegar a la página ${targetPage} de resultados.`);
  }

  const url = new URL(currentUrl);
  url.searchParams.set('page', String(targetPage));
  await waitHuman(page, slowConfig);
  await page.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);
}

function parseTitleTerms(raw: string): string[] {
  return (raw || '')
    .split(/\s+OR\s+/i)
    .map((chunk) => chunk.replace(/[()"']/g, ' ').replace(/\s+/g, ' ').trim())
    .map((chunk) => normalizeForCompare(chunk))
    .filter((chunk) => chunk.length >= 3);
}

function dedupeFragments(parts: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const part of parts) {
    const normalized = normalizeForCompare(part);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    unique.push(part);
  }

  return unique;
}

function buildLocationFragment(rawLocation: string, rawCountry: string): string {
  const location = safeText(rawLocation);
  const country = safeText(rawCountry);

  if (!location) {
    return country;
  }
  if (!country) {
    return location;
  }

  const normalizedLocation = normalizeForCompare(location);
  const normalizedCountry = normalizeForCompare(country);

  if (normalizedLocation && normalizedCountry) {
    if (normalizedLocation.includes(normalizedCountry)) {
      return location;
    }
    if (normalizedCountry.includes(normalizedLocation)) {
      return country;
    }
  }

  return `${location} ${country}`.trim();
}

function stripMetaTokens(raw: string): string {
  return safeText(raw)
    .replace(/\bQ\d+\b/gi, ' ')
    .replace(/\b(?:Spanish|English|Portuguese|Español|Ingl[eé]s|Portugu[eê]s)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseOrTerms(raw: string): string[] {
  const clean = safeText(raw)
    .replace(/^\s*-\s*/, '')
    .replace(/[()]/g, ' ');
  const chunks = clean.split(/\s+OR\s+/i);
  const terms: string[] = [];

  for (const chunk of chunks) {
    const quoted: string[] = [];
    const quotedPattern = /"([^"]+)"|'([^']+)'/g;
    let match: RegExpExecArray | null = quotedPattern.exec(chunk);
    while (match) {
      const phrase = stripMetaTokens((match[1] || match[2] || '').trim());
      if (phrase) {
        quoted.push(phrase);
      }
      match = quotedPattern.exec(chunk);
    }

    if (quoted.length > 0) {
      terms.push(...quoted);
      continue;
    }

    const normalizedChunk = stripMetaTokens(
      chunk.replace(/["']/g, ' ').replace(/\s+/g, ' ').trim()
    );
    if (normalizedChunk) {
      terms.push(normalizedChunk);
    }
  }

  return terms.filter((chunk) => chunk.length >= 3);
}

function isValidExcludedTerm(term: string): boolean {
  if (!term) {
    return false;
  }

  if (/^Q\d+$/i.test(term)) {
    return false;
  }

  if (/^(spanish|english|portuguese|espanol|ingl[eé]s|portugu[eê]s)$/i.test(term)) {
    return false;
  }

  return true;
}

function formatExcludedTitleFragment(rawExcludedTitle: string): string {
  const terms = dedupeFragments(parseOrTerms(rawExcludedTitle).filter(isValidExcludedTerm));
  if (terms.length === 0) {
    return '';
  }

  const quoted = terms.map((term) => `"${term}"`);
  return `-(${quoted.join(' OR ')})`;
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = safeText(fullName).split(' ').filter(Boolean);
  if (parts.length <= 1) {
    return { firstName: parts[0] || '', lastName: '' };
  }
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  };
}

function titleMatchesQuery(candidateTitle: string, includedTerms: string[], excludedTerms: string[]): boolean {
  const normalizedTitle = normalizeForCompare(candidateTitle);
  if (!normalizedTitle) {
    return false;
  }

  if (excludedTerms.some((term) => term && normalizedTitle.includes(term))) {
    return false;
  }

  if (includedTerms.length === 0) {
    return true;
  }

  return includedTerms.some((term) => term && normalizedTitle.includes(term));
}

function toAbsoluteLinkedInUrl(rawUrl: string): string {
  const clean = safeText(rawUrl);
  if (!clean) {
    return '';
  }

  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    return clean;
  }

  if (clean.startsWith('/')) {
    return `https://www.linkedin.com${clean}`;
  }

  return clean;
}

async function extractTopCandidates(page: Page, maxCandidates: number): Promise<ScrapedCandidate[]> {
  const limit = maxCandidates <= 0 ? 0 : Math.max(1, Math.min(maxCandidates, 100));

  const scraped = await page.evaluate((requestedLimit) => {
    type BrowserCandidate = {
      name: string;
      title: string;
      company: string;
      location: string;
      profileUrl: string;
    };

    const normalize = (value: string | null | undefined): string => (value || '').replace(/\s+/g, ' ').trim();
    const pick = (root: Element, selectors: string[]): string => {
      for (const selector of selectors) {
        const value = normalize(root.querySelector(selector)?.textContent || '');
        if (value) {
          return value;
        }
      }
      return '';
    };

    const cards = Array.from(
      document.querySelectorAll(
        'li.reusable-search__result-container, li[data-x-search-result], li.artdeco-list__item, div[data-test-search-result]'
      )
    );
    const out: BrowserCandidate[] = [];
    const seen = new Set<string>();

    for (const card of cards) {
      if (requestedLimit > 0 && out.length >= requestedLimit) {
        break;
      }

      const profileAnchor = card.querySelector<HTMLAnchorElement>(
        'a[href*="/sales/lead/"], a[href*="/in/"], a[data-anonymize="person-name"]'
      );
      if (!profileAnchor) {
        continue;
      }

      const profileUrl = normalize(profileAnchor.getAttribute('href') || profileAnchor.href || '');
      if (!profileUrl || seen.has(profileUrl)) {
        continue;
      }

      const name = pick(card, [
        '[data-anonymize="person-name"]',
        'a[data-anonymize="person-name"] span[aria-hidden="true"]',
        '.artdeco-entity-lockup__title',
        'a[href*="/sales/lead/"] span',
      ]) || normalize(profileAnchor.textContent || '');
      if (!name) {
        continue;
      }

      const title = pick(card, [
        '[data-anonymize="title"]',
        '.artdeco-entity-lockup__subtitle',
        '.entity-result__primary-subtitle',
      ]);
      const company = pick(card, [
        '[data-anonymize="company-name"]',
        '.artdeco-entity-lockup__subtitle + div',
        '.entity-result__secondary-subtitle',
      ]);
      const location = pick(card, [
        '[data-anonymize="location"]',
        '.artdeco-entity-lockup__caption',
        '.entity-result__secondary-subtitle + div',
      ]);

      seen.add(profileUrl);
      out.push({ name, title, company, location, profileUrl });
    }

    return out;
  }, limit);

  return scraped
    .map((candidate) => ({
      name: safeText(candidate.name),
      title: safeText(candidate.title),
      company: safeText(candidate.company),
      location: safeText(candidate.location),
      profileUrl: toAbsoluteLinkedInUrl(candidate.profileUrl),
    }))
    .filter((candidate) => candidate.name && candidate.profileUrl)
    .slice(0, limit > 0 ? limit : undefined);
}

function buildCandidateRecordFields(
  fieldMap: CandidateFieldMap,
  candidate: ScrapedCandidate,
  context: {
    jobRecordId: string;
    queryRecordId: string;
    queryName: string;
    totalResults?: number | null;
    pageCount?: number | null;
    capturedAtIso: string;
  }
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  const nameParts = splitName(candidate.name);

  if (fieldMap.candidateName) fields[fieldMap.candidateName] = nameParts.firstName || candidate.name;
  if (fieldMap.nombre) fields[fieldMap.nombre] = nameParts.firstName || candidate.name;
  if (fieldMap.apellido) fields[fieldMap.apellido] = nameParts.lastName;
  if (fieldMap.title) fields[fieldMap.title] = candidate.title;
  if (fieldMap.headline) fields[fieldMap.headline] = candidate.title;
  if (fieldMap.company) fields[fieldMap.company] = candidate.company;
  if (fieldMap.currentCompany) fields[fieldMap.currentCompany] = candidate.company;
  if (fieldMap.location) fields[fieldMap.location] = candidate.location;
  if (fieldMap.ubicacion) fields[fieldMap.ubicacion] = candidate.location;
  if (fieldMap.profileUrl) fields[fieldMap.profileUrl] = candidate.profileUrl;
  if (fieldMap.linkedinUrl) fields[fieldMap.linkedinUrl] = candidate.profileUrl;
  if (fieldMap.queryName) fields[fieldMap.queryName] = context.queryName;
  if (fieldMap.queryRecordId) fields[fieldMap.queryRecordId] = context.queryRecordId;
  if (fieldMap.jobRecordId) fields[fieldMap.jobRecordId] = context.jobRecordId;
  if (fieldMap.sourceQuery) fields[fieldMap.sourceQuery] = [context.queryRecordId];
  if (fieldMap.jobLink) fields[fieldMap.jobLink] = [context.jobRecordId];
  if (fieldMap.captureDate) fields[fieldMap.captureDate] = context.capturedAtIso;
  if (fieldMap.totalResultsQuery && typeof context.totalResults === 'number') {
    fields[fieldMap.totalResultsQuery] = context.totalResults;
  }
  if (fieldMap.pageCountQuery && typeof context.pageCount === 'number') {
    fields[fieldMap.pageCountQuery] = context.pageCount;
  }

  return fields;
}

async function loadExistingCandidateUrlsForQuery(
  tableName: string,
  queryRecordId: string,
  fieldMap: CandidateFieldMap
): Promise<Set<string>> {
  const queryRecordIdField = fieldMap.queryRecordId;
  const urlField = fieldMap.profileUrl || fieldMap.linkedinUrl;

  if (!queryRecordIdField || !urlField) {
    return new Set<string>();
  }

  const filterFormula = `{${queryRecordIdField}}="${escapeFormulaValue(queryRecordId)}"`;
  const records = await listAirtableRecords<Record<string, unknown>>(tableName, {
    maxRecords: 1000,
    filterByFormula: filterFormula,
    fields: [urlField],
  });

  const urls = new Set<string>();
  for (const record of records) {
    const raw = safeText(record.fields[urlField]);
    const absolute = toAbsoluteLinkedInUrl(raw);
    if (absolute) {
      urls.add(absolute);
    }
  }

  return urls;
}

async function waitForManualLogin(page: Page, timeoutMs: number): Promise<boolean> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (!(await detectLoginNeeded(page))) {
      return true;
    }
    await page.waitForTimeout(2000);
  }

  return !(await detectLoginNeeded(page));
}

function buildSearchText(fields: SearchQueryFields): string {
  const title = stripMetaTokens(safeText(fields['Cargo Incluído - Li']));
  const keywords = stripMetaTokens(safeText(fields['Palabras Claves - Li']));
  const location = buildLocationFragment(
    stripMetaTokens(safeText(fields['Ubicación - Li'])),
    stripMetaTokens(safeText(fields['País']))
  );
  const excludedTitle = formatExcludedTitleFragment(
    safeText(fields['Cargo Excluído - Li'])
  );

  const fragments = dedupeFragments([title, keywords, location].filter(Boolean));
  if (excludedTitle) {
    fragments.push(excludedTitle);
  }

  return fragments.join(' ').replace(/\s+/g, ' ').trim();
}

function parseFirstInteger(text: string): number | null {
  const match = text.match(/\d[\d.,\s]*/);
  if (!match) {
    return null;
  }

  const digits = match[0].replace(/\D/g, '');
  if (!digits) {
    return null;
  }

  const value = Number.parseInt(digits, 10);
  return Number.isFinite(value) ? value : null;
}

async function extractResultCounts(page: Page, resultsPerPage: number): Promise<{
  totalResults: number | null;
  pageCount: number | null;
}> {
  const patterns = [
    'text=/\\d[\\d\\.,\\s]*\\s*results?/i',
    'text=/\\d[\\d\\.,\\s]*\\s*resultados?/i',
  ];

  for (const pattern of patterns) {
    const locator = page.locator(pattern).first();
    try {
      await locator.waitFor({ state: 'visible', timeout: 2500 });
      const text = (await locator.textContent()) || '';
      const totalResults = parseFirstInteger(text);
      if (totalResults !== null) {
        return {
          totalResults,
          pageCount: Math.ceil(totalResults / resultsPerPage),
        };
      }
    } catch {
      // try next pattern
    }
  }

  const fallbackSelectors = [
    '[data-test-search-results-title]',
    'h1',
    'h2',
    'main',
  ];

  for (const selector of fallbackSelectors) {
    const locator = page.locator(selector).first();
    try {
      await locator.waitFor({ state: 'visible', timeout: 1500 });
      const text = (await locator.textContent()) || '';
      if (!/results?|resultados?/i.test(text)) {
        continue;
      }

      const totalResults = parseFirstInteger(text);
      if (totalResults !== null) {
        return {
          totalResults,
          pageCount: Math.ceil(totalResults / resultsPerPage),
        };
      }
    } catch {
      // try next selector
    }
  }

  return { totalResults: null, pageCount: null };
}

async function detectLoginNeeded(page: Page): Promise<boolean> {
  if (page.url().includes('/login')) {
    return true;
  }

  try {
    return await page.locator('input#username').first().isVisible({ timeout: 1500 });
  } catch {
    return false;
  }
}

async function detectBlockedFlow(page: Page): Promise<boolean> {
  const url = page.url();
  if (url.includes('/checkpoint/') || url.includes('/challenge/')) {
    return true;
  }

  try {
    return await page.locator('iframe[src*="captcha"], input[name="captcha"]').first().isVisible({ timeout: 1200 });
  } catch {
    return false;
  }
}

async function detectRiskSignal(page: Page): Promise<string | null> {
  if (await detectBlockedFlow(page)) {
    return 'blocked_flow';
  }

  if (await detectLoginNeeded(page)) {
    return 'login_required';
  }

  return null;
}

async function clickFirstVisible(page: Page, selectors: string[], timeoutMs = 2000): Promise<boolean> {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    try {
      await locator.waitFor({ state: 'visible', timeout: timeoutMs });
      await locator.click({ timeout: timeoutMs });
      return true;
    } catch {
      // try next selector
    }
  }

  return false;
}

async function findSearchInput(page: Page) {
  const selectors = [
    'input[aria-label*="Search"]',
    'input[placeholder*="Search"]',
    'input[aria-label*="Buscar"]',
    'input[placeholder*="Buscar"]',
    'input[data-test-keyword-input]',
    'input[role="combobox"]',
  ];

  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    try {
      await locator.waitFor({ state: 'visible', timeout: 2500 });
      return locator;
    } catch {
      // try next selector
    }
  }

  throw new Error('No se encontró el input de búsqueda de Sales Navigator');
}

async function saveSearch(page: Page, queryName: string): Promise<boolean> {
  const saveButtonClicked = await clickFirstVisible(page, [
    'button:has-text("Save search")',
    'button:has-text("Guardar búsqueda")',
    'button[aria-label*="Save search"]',
    'button[aria-label*="Guardar búsqueda"]',
  ]);

  if (!saveButtonClicked) {
    return false;
  }

  const nameSelectors = [
    'input[placeholder*="search name"]',
    'input[placeholder*="nombre"]',
    'input[aria-label*="search name"]',
    'input[aria-label*="nombre"]',
  ];

  for (const selector of nameSelectors) {
    const input = page.locator(selector).first();
    try {
      await input.waitFor({ state: 'visible', timeout: 2500 });
      await input.fill(queryName, { timeout: 2500 });
      break;
    } catch {
      // try next selector
    }
  }

  const saved = await clickFirstVisible(page, [
    'button:has-text("Save")',
    'button:has-text("Guardar")',
  ]);

  await page.waitForTimeout(800);
  return saved;
}

async function ensureSalesNavigatorSession(page: Page, config: SalesNavigatorConfig) {
  await page.goto(config.searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);

  if (!(await detectLoginNeeded(page))) {
    if (await detectBlockedFlow(page)) {
      throw new Error('LinkedIn pidió verificación (checkpoint/captcha). Completá el desafío manualmente.');
    }
    return;
  }

  if (!config.email || !config.password) {
    if (!config.allowManualLogin) {
      throw new Error(
        'Missing Sales Navigator auth. Set SALES_NAVIGATOR_STORAGE_STATE_PATH with a valid state file, or SALES_NAVIGATOR_EMAIL/SALES_NAVIGATOR_PASSWORD.'
      );
    }

    await page.goto('https://www.linkedin.com/login', { waitUntil: 'domcontentloaded', timeout: 45000 });
    const loggedIn = await waitForManualLogin(page, config.manualLoginTimeoutMs);
    if (!loggedIn) {
      throw new Error(`Manual LinkedIn login timed out after ${Math.round(config.manualLoginTimeoutMs / 1000)}s.`);
    }

    await page.goto(config.searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);

    if (await detectLoginNeeded(page)) {
      throw new Error('Login manual detectado como incompleto. Reintentá y completá la sesión antes de continuar.');
    }

    if (await detectBlockedFlow(page)) {
      throw new Error('LinkedIn pidió verificación (checkpoint/captcha) luego del login manual.');
    }
    return;
  }

  await page.goto('https://www.linkedin.com/login', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.fill('input#username', config.email);
  await page.fill('input#password', config.password);
  await page.keyboard.press('Enter');
  await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => undefined);

  await page.goto(config.searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);

  if (await detectLoginNeeded(page)) {
    throw new Error('No se pudo iniciar sesión en LinkedIn. Revisá credenciales o autenticación adicional.');
  }

  if (await detectBlockedFlow(page)) {
    throw new Error('LinkedIn pidió verificación (checkpoint/captcha). Completá el desafío manualmente.');
  }
}

async function warmUpSalesNavigator(page: Page, searchUrl: string, slowConfig: SlowModeConfig) {
  await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);
  await waitHuman(page, slowConfig);

  try {
    const searchInput = await findSearchInput(page);
    await searchInput.click({ timeout: 3000 });
    await page.waitForTimeout(randomBetween(600, 1400));
    await page.keyboard.press('Escape').catch(() => undefined);
  } catch {
    // Warm-up is best-effort.
  }

  await page.mouse.wheel(0, randomBetween(200, 600));
  await waitHuman(page, slowConfig);
}

async function captureBlockedFlowEvidence(
  page: Page,
  candidate: CandidateQuery,
  evidenceDir: string
): Promise<{ evidencePath?: string; evidenceUrl?: string }> {
  const url = page.url();
  const blocked = await detectBlockedFlow(page);
  if (!blocked) {
    return { evidenceUrl: url || undefined };
  }

  try {
    ensureDirIfMissing(evidenceDir);
    const fileName = `${Date.now()}-${candidate.id}-${sanitizeForFilename(candidate.queryName)}.png`;
    const evidencePath = path.join(evidenceDir, fileName);
    await page.screenshot({ path: evidencePath, fullPage: true });
    return { evidencePath, evidenceUrl: url || undefined };
  } catch {
    return { evidenceUrl: url || undefined };
  }
}

async function loadQuery(
  page: Page,
  searchUrl: string,
  candidate: CandidateQuery,
  saveSearches: boolean,
  resultsPerPage: number,
  captureCounts: boolean,
  slowConfig: SlowModeConfig
) {
  await waitHuman(page, slowConfig);
  await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);

  const preRisk = await detectRiskSignal(page);
  if (preRisk) {
    throw new Error(`LinkedIn devolvió señal de riesgo antes de la búsqueda: ${preRisk}.`);
  }

  if (!candidate.searchText) {
    throw new Error('La query no tiene texto suficiente para ejecutar búsqueda.');
  }

  const searchInput = await findSearchInput(page);
  await typeLikeHuman(searchInput, candidate.searchText, slowConfig);
  await waitHuman(page, slowConfig);
  await searchInput.press('Enter');
  await page.waitForTimeout(1500);
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);

  const postRisk = await detectRiskSignal(page);
  if (postRisk) {
    throw new Error(`LinkedIn devolvió señal de riesgo luego de la búsqueda: ${postRisk}.`);
  }

  const counts = captureCounts
    ? await extractResultCounts(page, resultsPerPage)
    : { totalResults: null, pageCount: null };

  const savedSearch = saveSearches ? await saveSearch(page, candidate.queryName) : false;

  return {
    salesUrl: page.url(),
    savedSearch,
    totalResults: counts.totalResults,
    pageCount: counts.pageCount,
  };
}

export async function POST(request: NextRequest) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let browser: any = null;

  try {
    const body = await request.json().catch(() => ({})) as RunSourcerRequest;
    const jobRecordId = body.jobRecordId?.trim();
    const dryRun = body.dryRun === true;
    const saveSearches = body.saveSearches === true;
    const onlyStatus = body.onlyStatus === undefined ? DEFAULT_QUERY_STATUS : body.onlyStatus;
    const onlyReviewStatus = body.onlyReviewStatus === undefined ? null : body.onlyReviewStatus;
    const nextStatus = body.nextStatus === undefined ? DEFAULT_NEXT_STATUS : body.nextStatus;
    const updateStatus = body.updateStatus !== false;
    const maxQueries = Math.max(1, Math.min(body.maxQueries ?? DEFAULT_MAX_QUERIES, 25));
    const slowConfig = getSlowModeConfig(body);
    const safetyConfig = getSafetyConfig(body);
    const ensureCandidatesFields = body.ensureCandidatesFields !== false;
    const candidatesTableName = body.candidatesTableName?.trim() || DEFAULT_CANDIDATES_TABLE;
    const captureCandidates = body.captureCandidates ?? DEFAULT_CAPTURE_CANDIDATES;
    const parsedMaxCandidates = toInteger(body.maxCandidatesPerQuery);
    const maxCandidatesPerQuery = parsedMaxCandidates === null
      ? DEFAULT_MAX_CANDIDATES_PER_QUERY
      : clampInteger(parsedMaxCandidates, 0, 100);
    const pageBlockSize = clampInteger(body.pageBlockSize ?? DEFAULT_PAGE_BLOCK_SIZE, 1, 25);
    const explicitStartPage = toInteger(body.startPage);
    const resumeFromCursor = body.resumeFromCursor ?? DEFAULT_RESUME_FROM_CURSOR;
    const requestedCursorField = body.cursorField?.trim() || DEFAULT_CURSOR_FIELD;
    const autoSubdivideHighVolume = body.autoSubdivideHighVolume ?? DEFAULT_AUTO_SUBDIVIDE_HIGH_VOLUME;
    const subdivideQueryCount = clampInteger(body.subdivideQueryCount ?? DEFAULT_SUBDIVIDE_QUERY_COUNT, 1, 10);
    const subdivideWorkspaceId = body.subdivideWorkspaceId?.trim() || DEFAULT_SUBDIVIDE_WORKSPACE_ID;
    const subdivideAgentName = body.subdivideAgentName?.trim() || DEFAULT_SUBDIVIDE_AGENT_NAME;
    const captureCounts = body.captureCounts !== false;
    const resultsPerPage = Math.max(1, Math.min(body.resultsPerPage ?? DEFAULT_RESULTS_PER_PAGE, 100));
    const requestedPageCountField = body.pageCountField === undefined ? DEFAULT_PAGE_COUNT_FIELD : body.pageCountField;
    const requestedTotalResultsField = body.totalResultsField === undefined ? DEFAULT_TOTAL_RESULTS_FIELD : body.totalResultsField;
    const requestedSalesUrlField = body.salesUrlField === undefined ? DEFAULT_SALES_URL_FIELD : body.salesUrlField;

    if (!jobRecordId) {
      return NextResponse.json({ error: 'jobRecordId is required' }, { status: 400 });
    }

    const job = await getAirtableRecord<JobFields>(JOBS_TABLE, jobRecordId);
    const jobName = job.fields['Job Name']?.trim() || 'Untitled Job';
    const linkedQueryIds = Array.isArray(job.fields['Search Queries']) ? job.fields['Search Queries'] : [];
    const candidatesSchema = ensureCandidatesFields
      ? await ensureAirtableTableFields(candidatesTableName, DEFAULT_CANDIDATES_FIELDS)
      : null;
    await ensureAirtableTableFields(SEARCH_QUERIES_TABLE, [
      { name: requestedCursorField, type: 'number', options: { precision: 0 } },
    ]).catch(() => null);

    if (linkedQueryIds.length === 0) {
      return NextResponse.json(
        {
          success: true,
          job: { id: job.id, name: jobName },
          processed_count: 0,
          candidates_schema: candidatesSchema,
          reason: 'Job has no linked Search Queries',
        }
      );
    }

    const queryRecords = await getAirtableRecordsByIds<SearchQueryFields>(SEARCH_QUERIES_TABLE, linkedQueryIds);
    const candidates: CandidateQuery[] = queryRecords.map((record) => ({
      id: record.id,
      fields: record.fields,
      queryName: record.fields['Query Name']?.trim() || record.id,
      searchText: buildSearchText(record.fields),
      includedTitleTerms: parseTitleTerms(record.fields['Cargo Incluído - Li']?.trim() || ''),
      excludedTitleTerms: parseTitleTerms(record.fields['Cargo Excluído - Li']?.trim() || ''),
      lastProcessedPage: getCursorFromFields(record.fields, requestedCursorField),
    }));

    const statusFilter = typeof onlyStatus === 'string' ? normalize(onlyStatus) : '';
    const reviewFilter = typeof onlyReviewStatus === 'string' ? normalize(onlyReviewStatus) : '';
    const queryIdFilter = Array.isArray(body.queryRecordIds)
      ? new Set(body.queryRecordIds.map((id) => id.trim()).filter(Boolean))
      : null;

    const filteredByStatus = statusFilter
      ? candidates.filter((candidate) => normalize(candidate.fields['Continuar en']) === statusFilter)
      : candidates;
    const filteredByReview = reviewFilter
      ? filteredByStatus.filter((candidate) => normalize(candidate.fields['Revisión Usuario']) === reviewFilter)
      : filteredByStatus;
    const filteredCandidates = queryIdFilter
      ? filteredByReview.filter((candidate) => queryIdFilter.has(candidate.id))
      : filteredByReview;
    const selectedCandidates = filteredCandidates.slice(0, maxQueries);

    let tables: AirtableTableSchema[] = [];
    let searchQueriesFieldNames = new Set<string>();
    let candidatesFieldNames = new Set<string>();
    try {
      tables = await listAirtableTables();
      const searchQueriesTable = tables.find((table) => normalize(table.name) === normalize(SEARCH_QUERIES_TABLE));
      const candidatesTable = tables.find((table) => normalize(table.name) === normalize(candidatesTableName));
      searchQueriesFieldNames = new Set((searchQueriesTable?.fields || []).map((field) => field.name));
      candidatesFieldNames = extractFieldNames(candidatesTable);
    } catch {
      // If metadata cannot be read, continue without writing optional metrics fields.
      tables = [];
      searchQueriesFieldNames = new Set<string>();
      candidatesFieldNames = new Set<string>();
    }
    const pageCountField = resolveFieldName(
      typeof requestedPageCountField === 'string' ? requestedPageCountField : null,
      searchQueriesFieldNames,
      ['Cantidad de hojas', 'Cantidad hojas', 'Cantidad de hojas SN']
    );
    const totalResultsField = resolveFieldName(
      typeof requestedTotalResultsField === 'string' ? requestedTotalResultsField : null,
      searchQueriesFieldNames,
      ['Total resultados SN', 'Total resultados', 'Resultados totales']
    );
    const salesUrlField = resolveFieldName(
      typeof requestedSalesUrlField === 'string' ? requestedSalesUrlField : null,
      searchQueriesFieldNames,
      ['Sales Nav URL', 'URL busqueda SN', 'URL búsqueda SN']
    );
    const cursorFieldName = resolveFieldName(
      requestedCursorField,
      searchQueriesFieldNames,
      ['Última página procesada', 'Ultima pagina procesada', 'Last Processed Page']
    );
    const candidateFieldMap = resolveCandidateFieldMap(candidatesFieldNames);

    if (selectedCandidates.length === 0) {
      return NextResponse.json({
        success: true,
        job: { id: job.id, name: jobName },
        processed_count: 0,
        filtered_out_count: candidates.length,
        candidates_schema: candidatesSchema,
        reason: statusFilter ? `No queries matched status "${onlyStatus}"` : 'No queries available after filters',
      });
    }

    if (dryRun) {
      return NextResponse.json({
        success: true,
        dry_run: true,
        job: { id: job.id, name: jobName },
        processed_count: selectedCandidates.length,
        candidates_schema: candidatesSchema,
        preview: selectedCandidates.map((candidate) => ({
          id: candidate.id,
          query_name: candidate.queryName,
          source_status: candidate.fields['Continuar en'] || '',
          search_text: candidate.searchText,
        })),
      });
    }

    const remainingCooldownMs = checkCooldownRemainingMs(DEFAULT_LAST_RUN_AT_PATH, safetyConfig.cooldownMs);
    if (remainingCooldownMs > 0) {
      return NextResponse.json(
        {
          error: `Sourcer en cooldown. Reintentá en ${Math.ceil(remainingCooldownMs / 1000)}s.`,
          retry_after_ms: remainingCooldownMs,
        },
        { status: 429 }
      );
    }
    setLastRunAtMs(DEFAULT_LAST_RUN_AT_PATH, Date.now());
    const missionControlUrl = process.env.MISSION_CONTROL_URL?.trim() || request.nextUrl.origin;

    const config = getSalesNavigatorConfig(body);
    const hasStorageState = Boolean(config.storageStatePath && existsSync(config.storageStatePath));

    if (!hasStorageState && (!config.email || !config.password)) {
      if (!config.allowManualLogin) {
        return NextResponse.json(
          {
            error:
              'Missing Sales Navigator auth. Set SALES_NAVIGATOR_STORAGE_STATE_PATH with a valid state file, or SALES_NAVIGATOR_EMAIL/SALES_NAVIGATOR_PASSWORD.',
          },
          { status: 400 }
        );
      }
    }

    const { chromium } = await getPlaywright();
    browser = await chromium.launch({ headless: config.headless });
    const context = await browser.newContext({
      storageState: hasStorageState ? config.storageStatePath : undefined,
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    await ensureSalesNavigatorSession(page, config);

    if (config.storageStatePath) {
      const storageDir = path.dirname(config.storageStatePath);
      if (!existsSync(storageDir)) {
        mkdirSync(storageDir, { recursive: true });
      }
      await context.storageState({ path: config.storageStatePath });
    }

    if (safetyConfig.warmUp) {
      await warmUpSalesNavigator(page, config.searchUrl, slowConfig);
    }

    const results: QueryResult[] = [];
    let loadedSinceLastBreak = 0;
    let stoppedEarlyReason: string | null = null;

    for (const candidate of selectedCandidates) {
      let stopAfterThisResult = false;

      if (slowConfig.enabled && slowConfig.breakMs > 0 && loadedSinceLastBreak >= slowConfig.breakEvery) {
        await page.waitForTimeout(slowConfig.breakMs);
        loadedSinceLastBreak = 0;
      }

      const result: QueryResult = {
        id: candidate.id,
        query_name: candidate.queryName,
        status: 'skipped',
        search_text: candidate.searchText,
        source_status: candidate.fields['Continuar en'] || '',
      };

      try {
        const loaded = await loadQuery(
          page,
          config.searchUrl,
          candidate,
          saveSearches,
          resultsPerPage,
          captureCounts,
          slowConfig
        );
        result.status = 'loaded';
        result.sales_url = loaded.salesUrl;
        result.saved_search = loaded.savedSearch;
        result.total_results = loaded.totalResults;
        result.page_count = loaded.pageCount;
        loadedSinceLastBreak += 1;

        const requestedStartPage = explicitStartPage && explicitStartPage > 0
          ? explicitStartPage
          : (resumeFromCursor ? candidate.lastProcessedPage + 1 : 1);
        const pageWindow = buildPageWindow({
          requestedStartPage,
          pageBlockSize,
          pageCount: loaded.pageCount,
        });

        const cursorEndPage = pageWindow ? pageWindow.endPage : candidate.lastProcessedPage;
        result.page_start = pageWindow ? pageWindow.startPage : requestedStartPage;
        result.page_end = cursorEndPage;
        result.has_more_pages = pageWindow ? pageWindow.hasMorePages : false;

        const isHighVolume = captureCounts
          && typeof loaded.totalResults === 'number'
          && loaded.totalResults > safetyConfig.maxSafeResults;
        result.high_volume = isHighVolume;
        const highVolumeFeedback = isHighVolume
          ? `La query "${candidate.queryName}" devolvió ${loaded.totalResults} resultados (> ${safetyConfig.maxSafeResults}). Esta query es inválida. Subdividir en consultas más específicas y conectadas hasta estimar <= ${safetyConfig.maxSafeResults}.`
          : '';

        const airtableFieldsToUpdate: Record<string, unknown> = {};

        if (updateStatus) {
          const targetStatus = isHighVolume
            ? safetyConfig.highVolumeStatus
            : (pageWindow && pageWindow.hasMorePages
                ? DEFAULT_QUERY_STATUS
                : (typeof nextStatus === 'string' && nextStatus.trim() ? nextStatus.trim() : null));

          if (targetStatus) {
            airtableFieldsToUpdate['Continuar en'] = targetStatus;
          }
        }

        if (typeof cursorFieldName === 'string' && cursorFieldName.trim()) {
          airtableFieldsToUpdate[cursorFieldName.trim()] = cursorEndPage;
        }

        if (captureCounts) {
          if (typeof loaded.pageCount === 'number' && typeof pageCountField === 'string' && pageCountField.trim()) {
            airtableFieldsToUpdate[pageCountField.trim()] = loaded.pageCount;
          }

          if (typeof loaded.totalResults === 'number' && typeof totalResultsField === 'string' && totalResultsField.trim()) {
            airtableFieldsToUpdate[totalResultsField.trim()] = loaded.totalResults;
          }

          if (loaded.salesUrl && typeof salesUrlField === 'string' && salesUrlField.trim()) {
            airtableFieldsToUpdate[salesUrlField.trim()] = loaded.salesUrl;
          }
        }

        if (isHighVolume) {
          const existingFeedback = safeText(candidate.fields[DEFAULT_HIGH_VOLUME_FEEDBACK_FIELD]);
          airtableFieldsToUpdate['Revisión Usuario'] = DEFAULT_HIGH_VOLUME_REVIEW_STATUS;
          airtableFieldsToUpdate.Status = DEFAULT_HIGH_VOLUME_QUERY_STATUS;
          airtableFieldsToUpdate[DEFAULT_HIGH_VOLUME_FEEDBACK_FIELD] = existingFeedback
            ? `${existingFeedback}\n${highVolumeFeedback}`
            : highVolumeFeedback;
        }

        if (Object.keys(airtableFieldsToUpdate).length > 0) {
          try {
            await updateAirtableRecord<Record<string, unknown>>(SEARCH_QUERIES_TABLE, candidate.id, airtableFieldsToUpdate);
            result.airtable_status_updated = true;
          } catch (statusError) {
            result.warning = `Query cargada, pero no se pudo actualizar Airtable: ${(statusError as Error).message}`;
            result.airtable_status_updated = false;
          }
        }

        if (captureCounts && result.page_count === null) {
          result.warning = result.warning
            ? `${result.warning} | No se pudo detectar cantidad de hojas para esta query.`
            : 'No se pudo detectar cantidad de hojas para esta query.';
        }

        if (captureCandidates && !isHighVolume) {
          try {
            if (!pageWindow) {
              result.candidates_created = 0;
              result.warning = result.warning
                ? `${result.warning} | No quedan páginas por procesar para esta query.`
                : 'No quedan páginas por procesar para esta query.';
            } else {
              const existingUrls = await loadExistingCandidateUrlsForQuery(candidatesTableName, candidate.id, candidateFieldMap);
              const seenInRun = new Set<string>();
              const candidateRecords: Record<string, unknown>[] = [];
              const capturedAtIso = new Date().toISOString();

              for (let pageNumber = pageWindow.startPage; pageNumber <= pageWindow.endPage; pageNumber += 1) {
                if (pageNumber > 1) {
                  await goToResultsPage(page, pageNumber, slowConfig);
                  const pageRisk = await detectRiskSignal(page);
                  if (pageRisk) {
                    throw new Error(`LinkedIn devolvió señal de riesgo en paginación: ${pageRisk}.`);
                  }
                }

                const scrapedCandidates = await extractTopCandidates(page, maxCandidatesPerQuery);
                const filteredCandidates = scrapedCandidates.filter((scraped) =>
                  titleMatchesQuery(scraped.title, candidate.includedTitleTerms, candidate.excludedTitleTerms)
                );

                for (const scraped of filteredCandidates) {
                  const dedupeUrl = toAbsoluteLinkedInUrl(scraped.profileUrl);
                  if (!dedupeUrl || existingUrls.has(dedupeUrl) || seenInRun.has(dedupeUrl)) {
                    continue;
                  }
                  seenInRun.add(dedupeUrl);

                  const recordFields = buildCandidateRecordFields(
                    candidateFieldMap,
                    scraped,
                    {
                      jobRecordId: job.id,
                      queryRecordId: candidate.id,
                      queryName: candidate.queryName,
                      totalResults: loaded.totalResults,
                      pageCount: loaded.pageCount,
                      capturedAtIso,
                    }
                  );

                  if (Object.keys(recordFields).length > 0) {
                    candidateRecords.push(recordFields);
                  }
                }
              }

              if (candidateRecords.length > 0) {
                const createdCandidates = await createAirtableRecords<Record<string, unknown>>(candidatesTableName, candidateRecords);
                result.candidates_created = createdCandidates.length;
              } else {
                result.candidates_created = 0;
              }

              if (pageWindow.hasMorePages) {
                result.warning = result.warning
                  ? `${result.warning} | Bloque ${pageWindow.startPage}-${pageWindow.endPage} procesado. Quedan páginas pendientes.`
                  : `Bloque ${pageWindow.startPage}-${pageWindow.endPage} procesado. Quedan páginas pendientes.`;
              }
            }
          } catch (candidateError) {
            const message = (candidateError as Error).message || 'No se pudieron guardar candidatos';
            result.warning = result.warning ? `${result.warning} | ${message}` : message;
            result.candidates_created = 0;
          }
        }

        if (isHighVolume) {
          const highVolumeWarning = `Volumen alto: ${loaded.totalResults} resultados (umbral ${safetyConfig.maxSafeResults}).`;
          result.warning = result.warning ? `${result.warning} | ${highVolumeWarning}` : highVolumeWarning;
          result.candidates_created = 0;

          if (autoSubdivideHighVolume) {
            try {
              const subdivisionPayload = {
                jobRecordId: job.id,
                workspaceId: subdivideWorkspaceId,
                agentName: subdivideAgentName,
                append: true,
                additionalCount: subdivideQueryCount,
                reviewFeedback: highVolumeFeedback,
                focusQueryRecordId: candidate.id,
              };
              const subdivisionResponse = await fetch(`${missionControlUrl}/api/integrations/airtable/run-job`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(subdivisionPayload),
              });
              const subdivisionJson = await subdivisionResponse.json().catch(() => ({}));
              if (!subdivisionResponse.ok) {
                throw new Error((subdivisionJson as { error?: string }).error || `HTTP ${subdivisionResponse.status}`);
              }
              result.subdivision_triggered = true;
              result.subdivision_created_query_count = toInteger(
                (subdivisionJson as { created_query_count?: unknown }).created_query_count
              ) || 0;
            } catch (subdivisionError) {
              const message = (subdivisionError as Error).message || 'No se pudo subdividir query de alto volumen';
              result.subdivision_triggered = false;
              result.subdivision_error = message;
              result.warning = result.warning ? `${result.warning} | ${message}` : message;
            }
          }

          if (safetyConfig.stopOnHighVolume) {
            stoppedEarlyReason = `Corte preventivo por volumen alto en "${candidate.queryName}" (${loaded.totalResults}).`;
            result.stopped_reason = stoppedEarlyReason;
            stopAfterThisResult = true;
          }
        }
      } catch (error) {
        result.status = 'failed';
        result.error = (error as Error).message || 'Unknown error';

        const evidence = await captureBlockedFlowEvidence(page, candidate, safetyConfig.evidenceDir);
        if (evidence.evidencePath) {
          result.evidence_path = evidence.evidencePath;
        }
        if (evidence.evidenceUrl) {
          result.evidence_url = evidence.evidenceUrl;
          if (!result.sales_url) {
            result.sales_url = evidence.evidenceUrl;
          }
        }

        if (slowConfig.abortOnBlockedFlow && isBlockedFlowError(error)) {
          stoppedEarlyReason = `Corte por señal de bloqueo en LinkedIn durante "${candidate.queryName}".`;
          result.stopped_reason = stoppedEarlyReason;
          stopAfterThisResult = true;
        }
      }

      results.push(result);

      if (stopAfterThisResult) {
        break;
      }

      await waitHuman(page, slowConfig);
    }

    if (config.storageStatePath) {
      const storageDir = path.dirname(config.storageStatePath);
      if (!existsSync(storageDir)) {
        mkdirSync(storageDir, { recursive: true });
      }
      await context.storageState({ path: config.storageStatePath });
    }

    await context.close();
    await browser.close();
    browser = null;

    const loadedCount = results.filter((result) => result.status === 'loaded').length;
    const failedCount = results.filter((result) => result.status === 'failed').length;
    const skippedCount = results.filter((result) => result.status === 'skipped').length;

    return NextResponse.json({
      success: failedCount === 0,
      job: { id: job.id, name: jobName },
      processed_count: results.length,
      loaded_count: loadedCount,
      failed_count: failedCount,
      skipped_count: skippedCount,
      stopped_early: Boolean(stoppedEarlyReason),
      stopped_reason: stoppedEarlyReason,
      settings: {
        only_status: onlyStatus ?? null,
        only_review_status: onlyReviewStatus ?? null,
        query_record_ids: queryIdFilter ? Array.from(queryIdFilter) : null,
        next_status: nextStatus ?? null,
        update_status: updateStatus,
        save_searches: saveSearches,
        slow_mode: slowConfig.enabled,
        delay_ms: slowConfig.fixedDelayMs,
        delay_min_ms: slowConfig.delayMinMs,
        delay_max_ms: slowConfig.delayMaxMs,
        type_delay_min_ms: slowConfig.typeDelayMinMs,
        type_delay_max_ms: slowConfig.typeDelayMaxMs,
        break_every: slowConfig.breakEvery,
        break_ms: slowConfig.breakMs,
        abort_on_blocked_flow: slowConfig.abortOnBlockedFlow,
        capture_counts: captureCounts,
        capture_candidates: captureCandidates,
        max_candidates_per_query: maxCandidatesPerQuery,
        page_block_size: pageBlockSize,
        start_page: explicitStartPage ?? null,
        resume_from_cursor: resumeFromCursor,
        cursor_field: cursorFieldName || requestedCursorField,
        auto_subdivide_high_volume: autoSubdivideHighVolume,
        subdivide_query_count: subdivideQueryCount,
        subdivide_workspace_id: subdivideWorkspaceId,
        subdivide_agent_name: subdivideAgentName,
        results_per_page: resultsPerPage,
        page_count_field: pageCountField ?? null,
        total_results_field: totalResultsField ?? null,
        sales_url_field: salesUrlField ?? null,
        ensure_candidates_fields: ensureCandidatesFields,
        candidates_table_name: candidatesTableName,
        headless: config.headless,
        storage_state_path: config.storageStatePath || null,
        cooldown_ms: safetyConfig.cooldownMs,
        max_safe_results: safetyConfig.maxSafeResults,
        stop_on_high_volume: safetyConfig.stopOnHighVolume,
        high_volume_status: safetyConfig.highVolumeStatus,
        warm_up: safetyConfig.warmUp,
        evidence_dir: safetyConfig.evidenceDir,
        tables_metadata_loaded: tables.length > 0,
      },
      candidates_schema: candidatesSchema,
      results,
    });
  } catch (error) {
    console.error('Failed to run Airtable Sales Navigator sourcer:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Failed to run Airtable Sales Navigator sourcer' },
      { status: 500 }
    );
  } finally {
    if (browser) {
      await browser.close().catch(() => undefined);
    }
  }
}
