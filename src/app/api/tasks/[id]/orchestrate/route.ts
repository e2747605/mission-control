import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { startComplexTaskOrchestration } from '@/lib/complex-task-orchestrator';
import type { Task } from '@/lib/types';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const task = queryOne<Task>('SELECT * FROM tasks WHERE id = ?', [id]);
    if (!task) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    }

    await startComplexTaskOrchestration(id);

    return NextResponse.json({
      success: true,
      task_id: id,
      message: 'Complex task orchestration started',
    });
  } catch (error) {
    console.error('Failed to start complex task orchestration:', error);
    return NextResponse.json(
      { error: 'Failed to start complex task orchestration' },
      { status: 500 }
    );
  }
}
