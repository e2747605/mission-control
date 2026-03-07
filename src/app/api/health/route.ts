import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';

/**
 * GET /api/health
 *
 * Lightweight health check endpoint.
 * Returns 200 when the server and database are operational.
 */
export async function GET() {
  try {
    // Verify DB connection with a minimal query
    const db = getDb();
    const row = db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;

    if (!row || row.ok !== 1) {
      return NextResponse.json(
        { status: 'error', message: 'Database check failed' },
        { status: 503 }
      );
    }

    return NextResponse.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version || '0.0.0',
    });
  } catch (error) {
    console.error('[health] check failed:', error);
    return NextResponse.json(
      { status: 'error', message: 'Internal error' },
      { status: 503 }
    );
  }
}
