import fs from 'fs/promises';
import path from 'path';

export type AgentMdFields = {
  soul_md?: string | null;
  user_md?: string | null;
  agents_md?: string | null;
};

type AgentIdentity = {
  name: string;
  gateway_agent_id?: string | null;
};

const DEFAULT_OPENCLAW_WORKSPACE = '/Users/patriciodussel/.openclaw/workspace';

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getAgentsRoot() {
  const workspaceRoot = process.env.OPENCLAW_WORKSPACE_PATH || DEFAULT_OPENCLAW_WORKSPACE;
  return path.join(workspaceRoot, 'agents');
}

function getWorkspaceRoot() {
  return process.env.OPENCLAW_WORKSPACE_PATH || DEFAULT_OPENCLAW_WORKSPACE;
}

async function dirExists(dirPath: string) {
  try {
    const stat = await fs.stat(dirPath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

export async function resolveAgentDirectory(identity: AgentIdentity): Promise<string | null> {
  const agentsRoot = getAgentsRoot();
  const workspaceRoot = getWorkspaceRoot();
  const candidates = [
    identity.gateway_agent_id?.trim(),
    slugify(identity.name),
    identity.name.trim(),
  ].filter((v): v is string => !!v);

  for (const candidate of candidates) {
    const candidatePath = path.join(agentsRoot, candidate);
    if (await dirExists(candidatePath)) {
      return candidatePath;
    }
  }

  // Fallback for root-level main orchestrator profile files.
  const mainLike =
    identity.gateway_agent_id?.toLowerCase() === 'main' ||
    slugify(identity.name) === 'main' ||
    slugify(identity.name).includes('orchestrator');
  if (mainLike) {
    return workspaceRoot;
  }

  return null;
}

export async function readAgentMd(identity: AgentIdentity): Promise<{ fields: AgentMdFields; directory: string | null }> {
  const directory = await resolveAgentDirectory(identity);
  if (!directory) {
    return { fields: {}, directory: null };
  }

  const files = {
    soul_md: 'SOUL.md',
    user_md: 'USER.md',
    agents_md: 'AGENTS.md',
  } as const;

  const fields: AgentMdFields = {};

  for (const [key, fileName] of Object.entries(files) as Array<[keyof AgentMdFields, string]>) {
    const filePath = path.join(directory, fileName);
    try {
      fields[key] = await fs.readFile(filePath, 'utf8');
    } catch {
      // keep unset if file does not exist
    }
  }

  return { fields, directory };
}

export async function writeAgentMd(identity: AgentIdentity, fields: AgentMdFields): Promise<{ directory: string }> {
  const agentsRoot = getAgentsRoot();
  const existingDirectory = await resolveAgentDirectory(identity);
  const targetDirectory =
    existingDirectory ||
    path.join(agentsRoot, identity.gateway_agent_id?.trim() || slugify(identity.name) || 'agent');

  await fs.mkdir(targetDirectory, { recursive: true });

  const fileMap: Array<[keyof AgentMdFields, string]> = [
    ['soul_md', 'SOUL.md'],
    ['user_md', 'USER.md'],
    ['agents_md', 'AGENTS.md'],
  ];

  for (const [key, fileName] of fileMap) {
    const value = fields[key];
    if (value === undefined) continue;
    await fs.writeFile(path.join(targetDirectory, fileName), value ?? '', 'utf8');
  }

  return { directory: targetDirectory };
}
