import { NextRequest, NextResponse } from 'next/server';
import { queryAll, queryOne, run } from '@/lib/db';
import type { Workspace, WorkspaceStats, TaskStatus } from '@/lib/types';

// Helper to generate slug from name
function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

// GET /api/workspaces - List all workspaces with stats
export async function GET(request: NextRequest) {
  const includeStats = request.nextUrl.searchParams.get('stats') === 'true';

  try {
    if (includeStats) {
      // Get workspaces with task counts and agent counts
      const workspaces = queryAll<Workspace>('SELECT * FROM workspaces ORDER BY name');

      const stats: WorkspaceStats[] = workspaces.map(workspace => {
        // Get task counts by status
        const taskCounts = queryAll<{ status: TaskStatus; count: number }>(
          `SELECT status, COUNT(*) as count
           FROM tasks
           WHERE workspace_id = ?
           GROUP BY status`,
          [workspace.id]
        );

        const counts: WorkspaceStats['taskCounts'] = {
          pending_dispatch: 0,
          planning: 0,
          inbox: 0,
          assigned: 0,
          in_progress: 0,
          testing: 0,
          review: 0,
          blocked: 0,
          done: 0,
          archived: 0,
          total: 0
        };

        taskCounts.forEach(tc => {
          counts[tc.status] = tc.count;
          counts.total += tc.count;
        });

        // Get agent count
        const agentRow = queryOne<{ count: number }>(
          'SELECT COUNT(*) as count FROM agents WHERE workspace_id = ?',
          [workspace.id]
        );

        return {
          id: workspace.id,
          name: workspace.name,
          slug: workspace.slug,
          icon: workspace.icon,
          taskCounts: counts,
          agentCount: agentRow?.count ?? 0,
        };
      });

      return NextResponse.json(stats);
    }

    const workspaces = queryAll<Workspace>('SELECT * FROM workspaces ORDER BY name');
    return NextResponse.json(workspaces);
  } catch (error) {
    console.error('Failed to fetch workspaces:', error);
    return NextResponse.json({ error: 'Failed to fetch workspaces' }, { status: 500 });
  }
}

const MAX_WORKSPACE_NAME_LENGTH = 100;

// POST /api/workspaces - Create a new workspace
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { name, description, icon } = body;

    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    }

    if (name.trim().length > MAX_WORKSPACE_NAME_LENGTH) {
      return NextResponse.json(
        { error: `Workspace name must be ${MAX_WORKSPACE_NAME_LENGTH} characters or less` },
        { status: 400 }
      );
    }

    const id = crypto.randomUUID();
    const slug = generateSlug(name);

    // Check if slug already exists
    const existing = queryOne<{ id: string }>('SELECT id FROM workspaces WHERE slug = ?', [slug]);
    if (existing) {
      return NextResponse.json({ error: 'A workspace with this name already exists' }, { status: 400 });
    }

    run(
      `INSERT INTO workspaces (id, name, slug, description, icon) VALUES (?, ?, ?, ?, ?)`,
      [id, name.trim(), slug, description || null, icon || '📁']
    );

    const workspace = queryOne<Workspace>('SELECT * FROM workspaces WHERE id = ?', [id]);
    return NextResponse.json(workspace, { status: 201 });
  } catch (error) {
    console.error('Failed to create workspace:', error);
    return NextResponse.json({ error: 'Failed to create workspace' }, { status: 500 });
  }
}
