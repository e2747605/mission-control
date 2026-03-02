'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquare, PlusSquare, Send, X } from 'lucide-react';
import { useMissionControl } from '@/lib/store';
import type { Agent, Task } from '@/lib/types';
import { formatDateTime24 } from '@/lib/time';

type BoardChatMessage = {
  id: string;
  content: string;
  created_at: string;
  sender_name?: string;
  sender_avatar_emoji?: string;
  sender_agent_id?: string | null;
  task_id?: string | null;
};

interface BoardChatPanelProps {
  workspaceId: string;
  agents: Agent[];
  tasks: Task[];
}

function hasMention(text: string) {
  return /@[a-z0-9_-]+/i.test(text) || /@all\b/i.test(text);
}

function MentionText({ content }: { content: string }) {
  const parts = content.split(/(@[a-z0-9_-]+)/gi);
  return (
    <>
      {parts.map((part, index) => {
        if (/^@[a-z0-9_-]+$/i.test(part)) {
          return (
            <span key={`${part}-${index}`} className="text-blue-700">
              {part}
            </span>
          );
        }
        return <span key={`${part}-${index}`}>{part}</span>;
      })}
    </>
  );
}

export function BoardChatPanel({ workspaceId, agents, tasks }: BoardChatPanelProps) {
  const { addTask } = useMissionControl();
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<BoardChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [senderAgentId, setSenderAgentId] = useState<string>('');
  const [taskFilterId, setTaskFilterId] = useState<string>('');
  const [taskForNewMessage, setTaskForNewMessage] = useState<string>('');
  const [unreadMentions, setUnreadMentions] = useState(0);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const leadAgent = useMemo(() => agents.find((a) => a.is_master) || agents[0], [agents]);

  useEffect(() => {
    if (leadAgent && !senderAgentId) {
      setSenderAgentId(leadAgent.id);
    }
  }, [leadAgent, senderAgentId]);

  const loadMessages = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/board-chat`);
      if (!res.ok) return;
      const data = await res.json();
      const incoming: BoardChatMessage[] = data.messages || [];

      const unseen = incoming.filter((m) => !seenIdsRef.current.has(m.id));
      unseen.forEach((m) => seenIdsRef.current.add(m.id));

      if (!isOpen && unseen.length > 0) {
        const mentionCount = unseen.filter((m) => hasMention(m.content)).length;
        if (mentionCount > 0) {
          setUnreadMentions((prev) => prev + mentionCount);
        }
      }

      setMessages(incoming);

      if (isOpen) {
        setUnreadMentions(0);
        setTimeout(() => {
          if (scrollRef.current) {
            scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
          }
        }, 0);
      }
    } catch (error) {
      console.error('Failed to load board chat:', error);
    } finally {
      setLoading(false);
    }
  }, [workspaceId, isOpen]);

  useEffect(() => {
    loadMessages();
    const interval = setInterval(loadMessages, 12000);
    return () => clearInterval(interval);
  }, [loadMessages]);

  useEffect(() => {
    if (isOpen) {
      setUnreadMentions(0);
    }
  }, [isOpen]);

  const sendMessage = async () => {
    const content = input.trim();
    if (!content) return;

    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/board-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content,
          sender_agent_id: senderAgentId || null,
          task_id: taskForNewMessage || null,
        }),
      });

      if (!res.ok) return;
      const data = await res.json();
      if (data.message) {
        setMessages((prev) => [...prev, data.message]);
        seenIdsRef.current.add(data.message.id);
        setInput('');
        setTimeout(() => {
          if (scrollRef.current) {
            scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
          }
        }, 0);
      }
    } catch (error) {
      console.error('Failed to send message:', error);
    }
  };

  const createTaskFromMessage = async (msg: BoardChatMessage) => {
    const line = msg.content.split('\n').find((l) => l.trim().length > 0) || msg.content;
    const title = line.slice(0, 120).trim() || 'Board chat task';

    try {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          description: `Created from Board Chat\n\n${msg.content}`,
          workspace_id: workspaceId,
          status: 'inbox',
          assigned_agent_id: msg.sender_agent_id || undefined,
        }),
      });

      if (!res.ok) return;
      const task = await res.json();
      addTask(task);
      alert('Task created from message.');
    } catch (error) {
      console.error('Failed to create task from chat message:', error);
    }
  };

  const filteredMessages = useMemo(
    () => messages.filter((m) => !taskFilterId || (m.task_id || '') === taskFilterId),
    [messages, taskFilterId]
  );

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="fixed bottom-4 right-4 z-40 inline-flex items-center gap-2 rounded-lg border border-mc-border bg-mc-accent px-3 py-2 text-[11px] text-white shadow"
      >
        <MessageSquare className="h-3.5 w-3.5" />
        Board Chat
        {unreadMentions > 0 && (
          <span className="rounded-full bg-white px-1.5 py-0.5 text-[10px] text-mc-accent">
            {unreadMentions}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-50 bg-black/35 flex items-end justify-end p-4">
          <div className="w-full max-w-[620px] h-[78vh] bg-mc-bg-secondary border border-mc-border rounded-lg flex flex-col overflow-hidden">
            <div className="flex items-start justify-between border-b border-mc-border px-3 py-2">
              <div>
                <p className="text-[10px] uppercase tracking-wide text-mc-text-secondary">Board Chat</p>
                <p className="text-[12px] text-mc-text">Talk to the lead agent. Tag others with @name.</p>
              </div>
              <button
                onClick={() => setIsOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-mc-border text-mc-text-secondary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-mc-border px-3 py-2 bg-mc-bg-secondary flex gap-2">
              <select
                value={taskFilterId}
                onChange={(e) => setTaskFilterId(e.target.value)}
                className="flex-1 rounded border border-mc-border bg-mc-bg px-2 py-1 text-[11px] text-mc-text"
              >
                <option value="">All tasks</option>
                {tasks.map((task) => (
                  <option key={task.id} value={task.id}>
                    {task.title.slice(0, 80)}
                  </option>
                ))}
              </select>
            </div>

            <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-2 bg-mc-bg">
              {loading ? (
                <p className="text-[11px] text-mc-text-secondary">Loading chat...</p>
              ) : filteredMessages.length === 0 ? (
                <p className="text-[11px] text-mc-text-secondary">No messages yet.</p>
              ) : (
                filteredMessages.map((msg) => (
                  <div key={msg.id} className="rounded-lg border border-mc-border bg-white p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-mc-text">
                        {msg.sender_avatar_emoji ? `${msg.sender_avatar_emoji} ` : ''}
                        {msg.sender_name || 'You'}
                      </p>
                      <span className="text-[10px] text-mc-text-secondary">
                        {formatDateTime24(msg.created_at)}
                      </span>
                    </div>
                    {msg.task_id && (
                      <p className="mt-1 text-[10px] text-mc-text-secondary">Task linked</p>
                    )}
                    <p className="mt-1 whitespace-pre-wrap text-[12px] text-mc-text">
                      <MentionText content={msg.content} />
                    </p>
                    <div className="mt-2">
                      <button
                        onClick={() => createTaskFromMessage(msg)}
                        className="inline-flex items-center gap-1 rounded border border-mc-border px-2 py-1 text-[10px] text-mc-text-secondary hover:text-mc-text"
                      >
                        <PlusSquare className="h-3 w-3" />
                        Create task
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="border-t border-mc-border p-3 bg-mc-bg-secondary">
              <div className="mb-2 grid grid-cols-2 gap-2">
                <select
                  value={senderAgentId}
                  onChange={(e) => setSenderAgentId(e.target.value)}
                  className="rounded border border-mc-border bg-mc-bg px-2 py-1 text-[11px] text-mc-text"
                >
                  <option value="">You (human)</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.avatar_emoji} {agent.name}
                    </option>
                  ))}
                </select>
                <select
                  value={taskForNewMessage}
                  onChange={(e) => setTaskForNewMessage(e.target.value)}
                  className="rounded border border-mc-border bg-mc-bg px-2 py-1 text-[11px] text-mc-text"
                >
                  <option value="">No task link</option>
                  {tasks.map((task) => (
                    <option key={task.id} value={task.id}>
                      Link: {task.title.slice(0, 60)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end gap-2">
                <textarea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendMessage();
                    }
                  }}
                  placeholder="Message the board lead. Tag agents with @name."
                  className="min-h-[72px] flex-1 rounded border border-mc-border bg-mc-bg px-2 py-1.5 text-[12px] text-mc-text resize-y"
                />
                <button
                  onClick={sendMessage}
                  className="inline-flex h-9 items-center gap-1 rounded bg-mc-accent px-3 text-[11px] text-white"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
