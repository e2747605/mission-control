import { NextResponse } from 'next/server';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

type CronEntry = {
  id: string;
  kind: 'automation' | 'launchd' | 'crontab';
  name: string;
  schedule?: string;
  path?: string;
  status?: string;
};

async function readAutomations(): Promise<CronEntry[]> {
  const codeXHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const automationsDir = path.join(codeXHome, 'automations');

  try {
    const dirs = await fs.readdir(automationsDir, { withFileTypes: true });
    const entries = await Promise.all(
      dirs
        .filter((dirent) => dirent.isDirectory())
        .map(async (dirent) => {
          const automationPath = path.join(automationsDir, dirent.name, 'automation.toml');
          try {
            const content = await fs.readFile(automationPath, 'utf8');
            const name = content.match(/^name\s*=\s*"(.+)"$/m)?.[1] || dirent.name;
            const status = content.match(/^status\s*=\s*"(.+)"$/m)?.[1] || 'ACTIVE';
            const rrule = content.match(/^rrule\s*=\s*"(.+)"$/m)?.[1] || 'No schedule';
            return {
              id: `automation:${dirent.name}`,
              kind: 'automation' as const,
              name,
              status,
              schedule: rrule,
              path: automationPath,
            };
          } catch {
            return null;
          }
        })
    );

    return entries.reduce<CronEntry[]>((acc, entry) => {
      if (entry) acc.push(entry);
      return acc;
    }, []);
  } catch {
    return [];
  }
}

async function readCrontab(): Promise<CronEntry[]> {
  try {
    const { stdout } = await execFileAsync('crontab', ['-l']);
    return stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map((line, index) => ({
        id: `crontab:${index}`,
        kind: 'crontab' as const,
        name: `crontab ${index + 1}`,
        schedule: line,
      }));
  } catch {
    return [];
  }
}

async function readLaunchAgents(): Promise<CronEntry[]> {
  const launchAgentsDir = path.join(os.homedir(), 'Library', 'LaunchAgents');

  try {
    const files = await fs.readdir(launchAgentsDir);
    const relevant = files.filter((file) => file.endsWith('.plist') && (file.includes('openclaw') || file.includes('mission-control')));

    const entries = await Promise.all(
      relevant.map(async (file) => {
        const fullPath = path.join(launchAgentsDir, file);
        try {
          const { stdout } = await execFileAsync('plutil', ['-convert', 'json', '-o', '-', fullPath]);
          const parsed = JSON.parse(stdout) as Record<string, unknown>;
          return {
            id: `launchd:${file}`,
            kind: 'launchd' as const,
            name: String(parsed.Label || file),
            schedule:
              typeof parsed.StartInterval === 'number'
                ? `Every ${parsed.StartInterval}s`
                : parsed.RunAtLoad
                  ? 'Run at load'
                  : 'Managed by launchd',
            status: parsed.KeepAlive ? 'KeepAlive' : 'On demand',
            path: fullPath,
          };
        } catch {
          return {
            id: `launchd:${file}`,
            kind: 'launchd' as const,
            name: file,
            schedule: 'Managed by launchd',
            path: fullPath,
          };
        }
      })
    );

    return entries;
  } catch {
    return [];
  }
}

export async function GET() {
  try {
    const [automations, crontabEntries, launchAgents] = await Promise.all([
      readAutomations(),
      readCrontab(),
      readLaunchAgents(),
    ]);

    return NextResponse.json({
      entries: [...automations, ...launchAgents, ...crontabEntries],
    });
  } catch (error) {
    console.error('Failed to load cron entries:', error);
    return NextResponse.json({ error: 'Failed to load cron entries' }, { status: 500 });
  }
}
