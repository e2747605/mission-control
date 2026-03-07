'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bot, Send } from 'lucide-react';
import {
  BotAvatar,
  ChatBubble,
  StatusPill,
  ThoughtsPanel,
} from '@/components/OperationalUI';
import type { Agent } from '@/lib/types';
import { formatDateTime24 } from '@/lib/time';

type SpawnHistoryMessage = {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp?: string;
};

interface SpawnPanelProps {
  agents: Agent[];
}

export function SpawnPanel({ agents }: SpawnPanelProps) {
  const availableAgents = useMemo(() => agents.filter((agent) => !agent.is_master), [agents]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const [sessionKey, setSessionKey] = useState<string>('');
  const [history, setHistory] = useState<SpawnHistoryMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);

  const selectedAgent = availableAgents.find((agent) => agent.id === selectedAgentId) || null;
  const thoughtItems = useMemo(() => {
    if (!selectedAgent) {
      return [
        'Select a specialist from the left rail.',
        'Sessions reuse the linked OpenClaw context when available.',
        'Messages are synced back from the session history endpoint.',
      ];
    }

    return [
      `${selectedAgent.name} is operating as ${selectedAgent.role}.`,
      sessionKey ? `Session key: ${sessionKey}` : 'A session key will appear once the channel is ready.',
      history.length > 0 ? `${history.length} messages loaded in the current thread.` : 'No messages have been exchanged yet.',
    ];
  }, [selectedAgent, sessionKey, history.length]);
  const curatedHistory = history.map((item) => ({
    ...item,
    displayContent:
      item.role === 'system' && item.content.length > 900
        ? `${item.content.slice(0, 900)}\n\n[system payload truncated]`
        : item.content,
  }));

  useEffect(() => {
    if (!selectedAgentId && availableAgents[0]) {
      setSelectedAgentId(availableAgents[0].id);
    }
  }, [availableAgents, selectedAgentId]);

  const ensureSession = useCallback(async (agentId: string) => {
    const current = await fetch(`/api/agents/${agentId}/openclaw`);
    const currentData = await current.json().catch(() => null);

    if (current.ok && currentData?.linked && currentData?.session?.openclaw_session_id) {
      return currentData.session.openclaw_session_id as string;
    }

    const create = await fetch(`/api/agents/${agentId}/openclaw`, { method: 'POST' });
    const createData = await create.json().catch(() => null);
    if (!create.ok || !createData?.session?.openclaw_session_id) {
      throw new Error(createData?.error || 'Failed to create session');
    }

    return createData.session.openclaw_session_id as string;
  }, []);

  const loadHistory = useCallback(async (agentId: string) => {
    if (!agentId) return;
    try {
      setLoading(true);
      setError(null);
      const key = await ensureSession(agentId);
      setSessionKey(key);

      const res = await fetch(`/api/openclaw/sessions/${encodeURIComponent(key)}/history`);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error || 'Failed to load history');
        return;
      }

      const normalized = (data?.history || []).map((item: any) => {
        const content = Array.isArray(item?.content)
          ? item.content
              .map((part: any) => (typeof part?.text === 'string' ? part.text : ''))
              .join('\n')
              .trim()
          : typeof item?.content === 'string'
            ? item.content
            : '';

        return {
          role: item?.role || 'assistant',
          content,
          timestamp: item?.timestamp ? new Date(Number(item.timestamp)).toISOString() : undefined,
        } satisfies SpawnHistoryMessage;
      }).filter((item: SpawnHistoryMessage) => item.content.length > 0);

      setHistory(normalized);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load history');
    } finally {
      setLoading(false);
    }
  }, [ensureSession]);

  useEffect(() => {
    if (selectedAgentId) {
      loadHistory(selectedAgentId);
    }
  }, [selectedAgentId, loadHistory]);

  const handleSend = async () => {
    if (!selectedAgentId || !message.trim()) return;

    try {
      setSending(true);
      setError(null);
      const key = sessionKey || (await ensureSession(selectedAgentId));
      setSessionKey(key);

      const res = await fetch(`/api/openclaw/sessions/${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: message.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error || 'Failed to send message');
        return;
      }

      setHistory((prev) => [
        ...prev,
        {
          role: 'user',
          content: message.trim(),
          timestamp: new Date().toISOString(),
        },
      ]);
      setMessage('');
      window.setTimeout(() => loadHistory(selectedAgentId), 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mx-auto flex h-full max-w-[1240px] gap-4 px-4 py-4 md:px-5">
      <aside className="mc-card w-[292px] shrink-0 p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-mc-text">Agents</h2>
            <p className="mt-1 text-[12px] text-mc-text-muted">Open a direct session with a specialist.</p>
          </div>
          <span className="rounded-full border border-mc-border bg-mc-bg px-2.5 py-1 text-[11px] font-medium text-mc-text-secondary">
            {availableAgents.length}
          </span>
        </div>

        <div className="mt-4 space-y-2">
          {availableAgents.map((agent) => (
            <button
              key={agent.id}
              type="button"
              onClick={() => setSelectedAgentId(agent.id)}
              className={`w-full rounded-[16px] border px-3 py-3 text-left transition ${
                selectedAgentId === agent.id
                  ? 'border-[rgba(17,24,39,0.08)] bg-white text-mc-text shadow-[var(--mc-shadow-soft)]'
                  : 'border-mc-border bg-mc-bg text-mc-text-secondary hover:border-[var(--mc-border-strong)] hover:bg-white'
              }`}
            >
              <div className="flex items-center gap-3">
                <BotAvatar emoji={agent.avatar_emoji} label={agent.name} />
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium">{agent.name}</p>
                  <p className="truncate text-[11px] text-mc-text-muted">{agent.role}</p>
                </div>
              </div>
            </button>
          ))}
        </div>
      </aside>

      <section className="mc-card flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-3 border-b border-mc-divider px-4 py-4">
          <div className="flex items-center gap-3">
            <BotAvatar emoji={selectedAgent?.avatar_emoji} label={selectedAgent?.name || 'Agent'} />
            <div className="min-w-0">
              <p className="truncate text-[15px] font-semibold text-mc-text">
                {selectedAgent?.name || 'Select an agent'}
              </p>
              <p className="truncate text-[12px] text-mc-text-muted">
                {selectedAgent?.role || 'Choose a specialist from the left rail'}
              </p>
            </div>
          </div>
          <StatusPill online={selectedAgent ? selectedAgent.status !== 'offline' : false} />
        </div>

        <div className="grid flex-1 grid-cols-1 gap-4 overflow-hidden p-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex min-h-0 flex-col overflow-hidden rounded-[16px] border border-mc-border bg-mc-bg">
            <div className="border-b border-mc-divider px-4 py-3 text-[12px] font-medium text-mc-text-secondary">
              Conversation
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-4">
          {loading ? (
            <p className="text-[12px] text-mc-text-secondary">Loading conversation...</p>
          ) : history.length === 0 ? (
                <div className="flex h-full min-h-[280px] items-center justify-center text-[13px] text-mc-text-muted">
                  No messages yet.
                </div>
          ) : (
                <div className="space-y-3">
              {curatedHistory.map((item, index) => (
                    <div key={`${item.role}-${index}`} className="space-y-1">
                      <div className={`flex ${item.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                        <span className="rounded-full border border-mc-border bg-white px-2 py-1 text-[10px] font-medium uppercase tracking-[0.14em] text-mc-text-muted">
                          {item.role}
                        </span>
                      </div>
                      {item.role === 'system' ? (
                        <div className="rounded-[14px] border border-mc-border bg-white px-3 py-3 text-[12px] leading-5 text-mc-text-secondary shadow-[var(--mc-shadow-soft)]">
                          <div className="max-h-[240px] overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-5">
                            {item.displayContent}
                          </div>
                        </div>
                      ) : (
                        <ChatBubble direction={item.role === 'user' ? 'outgoing' : 'incoming'}>
                          <p className="whitespace-pre-wrap text-[13px]">{item.displayContent}</p>
                        </ChatBubble>
                      )}
                      {item.timestamp && (
                        <p className={`text-[10px] text-mc-text-muted ${item.role === 'user' ? 'text-right' : 'text-left'}`}>
                          {formatDateTime24(item.timestamp)}
                        </p>
                      )}
                    </div>
              ))}
            </div>
          )}
        </div>

            <div className="border-t border-mc-divider px-4 py-4">
          {error && <p className="mb-2 text-[11px] text-mc-accent-red">{error}</p>}
          <div className="flex items-end gap-2">
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="Message selected agent..."
                  className="min-h-[96px] flex-1 rounded-[14px] border border-mc-border bg-white px-3 py-3 text-[13px] text-mc-text placeholder:text-mc-text-disabled resize-none"
            />
            <button
              type="button"
              onClick={handleSend}
              disabled={sending || !message.trim() || !selectedAgentId}
                  className="inline-flex h-11 items-center gap-2 rounded-full border border-mc-border bg-[#111827] px-4 text-[12px] font-medium text-white disabled:opacity-50"
            >
                  <Send className="h-4 w-4" />
                  {sending ? 'Sending...' : 'Send'}
            </button>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="rounded-[16px] border border-mc-border bg-mc-bg px-4 py-4">
              <div className="flex items-center gap-2 text-[12px] font-medium text-mc-text-secondary">
                <Bot className="h-4 w-4" />
                Session details
              </div>
              <div className="mt-3 space-y-2 text-[12px] text-mc-text-secondary">
                <div className="rounded-[12px] border border-mc-border bg-white px-3 py-2">
                  <span className="block text-[11px] uppercase tracking-[0.14em] text-mc-text-muted">Agent</span>
                  <span className="mt-1 block text-mc-text">{selectedAgent?.name || 'Not selected'}</span>
                </div>
                <div className="rounded-[12px] border border-mc-border bg-white px-3 py-2">
                  <span className="block text-[11px] uppercase tracking-[0.14em] text-mc-text-muted">Session key</span>
                  <span className="mt-1 block break-all font-mono text-[11px] text-mc-text-secondary">
                    {sessionKey || 'Pending'}
                  </span>
                </div>
                <div className="rounded-[12px] border border-mc-border bg-white px-3 py-2">
                  <span className="block text-[11px] uppercase tracking-[0.14em] text-mc-text-muted">Messages</span>
                  <span className="mt-1 block text-mc-text">{history.length}</span>
                </div>
              </div>
            </div>

            <ThoughtsPanel items={thoughtItems} />
          </div>
        </div>
      </section>
    </div>
  );
}
