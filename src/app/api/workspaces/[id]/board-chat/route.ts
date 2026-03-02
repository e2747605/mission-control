import { NextRequest, NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import { queryAll, queryOne, run } from '@/lib/db';

type ChatMessage = {
  id: string;
  conversation_id: string;
  sender_agent_id: string | null;
  content: string;
  message_type: string;
  metadata: string | null;
  created_at: string;
  sender_name?: string;
  sender_avatar_emoji?: string;
  task_id?: string | null;
};

function getConversationTitle(workspaceId: string) {
  return `__board_chat__:${workspaceId}`;
}

function ensureBoardConversation(workspaceId: string) {
  const title = getConversationTitle(workspaceId);
  const existing = queryOne<{ id: string }>('SELECT id FROM conversations WHERE title = ? LIMIT 1', [title]);
  if (existing) return existing.id;

  const id = uuidv4();
  const now = new Date().toISOString();
  run(
    `INSERT INTO conversations (id, title, type, created_at, updated_at)
     VALUES (?, ?, 'group', ?, ?)`,
    [id, title, now, now]
  );
  return id;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: workspaceId } = await params;
    const conversationId = ensureBoardConversation(workspaceId);

    const rawMessages = queryAll<ChatMessage>(
      `SELECT m.*, a.name as sender_name, a.avatar_emoji as sender_avatar_emoji
       FROM messages m
       LEFT JOIN agents a ON m.sender_agent_id = a.id
       WHERE m.conversation_id = ?
       ORDER BY m.created_at ASC
       LIMIT 200`,
      [conversationId]
    );

    const messages = rawMessages.map((m) => {
      let taskId: string | null = null;
      if (m.metadata) {
        try {
          const parsed = JSON.parse(m.metadata) as { task_id?: string };
          taskId = parsed.task_id || null;
        } catch {
          taskId = null;
        }
      }
      return { ...m, task_id: taskId };
    });

    return NextResponse.json({ conversation_id: conversationId, messages });
  } catch (error) {
    console.error('Failed to load board chat:', error);
    return NextResponse.json({ error: 'Failed to load board chat' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: workspaceId } = await params;
    const body = await request.json();
    const content = String(body.content || '').trim();
    const senderAgentId = body.sender_agent_id ? String(body.sender_agent_id) : null;
    const taskId = body.task_id ? String(body.task_id) : null;

    if (!content) {
      return NextResponse.json({ error: 'Message content is required' }, { status: 400 });
    }

    const conversationId = ensureBoardConversation(workspaceId);
    const id = uuidv4();
    const now = new Date().toISOString();

    run(
      `INSERT INTO messages (id, conversation_id, sender_agent_id, content, message_type, metadata, created_at)
       VALUES (?, ?, ?, ?, 'text', ?, ?)`,
      [id, conversationId, senderAgentId, content, JSON.stringify({ task_id: taskId }), now]
    );

    run('UPDATE conversations SET updated_at = ? WHERE id = ?', [now, conversationId]);

    run(
      `INSERT INTO events (id, type, agent_id, message, created_at)
       VALUES (?, 'message_sent', ?, ?, ?)`,
      [uuidv4(), senderAgentId, `Board chat: ${content.slice(0, 120)}`, now]
    );

    const message = queryOne<ChatMessage>(
      `SELECT m.*, a.name as sender_name, a.avatar_emoji as sender_avatar_emoji
       FROM messages m
       LEFT JOIN agents a ON m.sender_agent_id = a.id
       WHERE m.id = ?`,
      [id]
    );

    return NextResponse.json(
      {
        message: message
          ? {
              ...message,
              task_id: taskId,
            }
          : null,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Failed to send board chat message:', error);
    return NextResponse.json({ error: 'Failed to send board chat message' }, { status: 500 });
  }
}
