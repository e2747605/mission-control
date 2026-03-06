import { getOpenClawClient } from './openclaw/client';

// Maximum input length for extractJSON to prevent ReDoS attacks
const MAX_EXTRACT_JSON_LENGTH = 1_000_000; // 1MB

/**
 * Extract JSON from a response that might have markdown code blocks or surrounding text.
 * Handles various formats:
 * - Direct JSON
 * - Markdown code blocks (```json ... ``` or ``` ... ```)
 * - JSON embedded in text (first { to last })
 */
export function extractJSON(text: string): object | null {
  // Security: Prevent ReDoS on massive inputs
  if (text.length > MAX_EXTRACT_JSON_LENGTH) {
    console.warn('[Planning Utils] Input exceeds maximum length for JSON extraction:', text.length);
    return null;
  }

  // First, try direct parse
  try {
    return JSON.parse(text.trim());
  } catch {
    // Continue to other methods
  }

  // Try to extract from markdown code block (```json ... ``` or ``` ... ```)
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) {
    try {
      return JSON.parse(codeBlockMatch[1].trim());
    } catch {
      // Continue
    }
  }

  // Try to find JSON object in the text (first { to last })
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(text.slice(firstBrace, lastBrace + 1));
    } catch {
      // Continue
    }
  }

  return null;
}

export type OpenClawAssistantMessage = {
  role: 'assistant';
  content: string;
  timestamp?: number;
  stopReason?: string;
  errorMessage?: string;
};

function extractTextContent(content?: Array<{ type: string; text?: string }>): string {
  return (content || [])
    .filter((item) => item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text?.trim() || '')
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Get assistant messages from OpenClaw API for a given session.
 * Preserves provider-level error fields so callers can distinguish tool/model failures
 * from normal assistant replies.
 */
export async function getAssistantMessagesFromOpenClaw(
  sessionKey: string
): Promise<OpenClawAssistantMessage[]> {
  try {
    const client = getOpenClawClient();
    if (!client.isConnected()) {
      await client.connect();
    }

    const result = await client.call<{
      messages: Array<{
        role: string;
        timestamp?: number;
        stopReason?: string;
        errorMessage?: string;
        content: Array<{ type: string; text?: string }>;
      }>;
    }>('chat.history', {
      sessionKey,
      limit: 200,
    });

    const messages: OpenClawAssistantMessage[] = [];

    for (const msg of result.messages || []) {
      if (msg.role !== 'assistant') {
        continue;
      }

      const textContent = extractTextContent(msg.content);
      if (!textContent && !msg.errorMessage && !msg.stopReason) {
        continue;
      }

      messages.push({
        role: 'assistant',
        content: textContent,
        timestamp: msg.timestamp,
        stopReason: msg.stopReason,
        errorMessage: msg.errorMessage,
      });
    }

    return messages;
  } catch (err) {
    console.error('[Planning Utils] Failed to get messages from OpenClaw:', err);
    return [];
  }
}

/**
 * Get messages from OpenClaw API for a given session.
 * Returns assistant messages with text content extracted.
 */
export async function getMessagesFromOpenClaw(
  sessionKey: string
): Promise<Array<{ role: string; content: string; timestamp?: number }>> {
  const messages = await getAssistantMessagesFromOpenClaw(sessionKey);
  return messages
    .filter((message) => message.content.trim().length > 0)
    .map(({ role, content, timestamp }) => ({ role, content, timestamp }));
}
