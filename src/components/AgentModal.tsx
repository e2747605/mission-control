'use client';

import { useState, useEffect } from 'react';
import { X, Save, Trash2 } from 'lucide-react';
import { useMissionControl } from '@/lib/store';
import type { Agent, AgentStatus } from '@/lib/types';

interface AgentModalProps {
  agent?: Agent;
  onClose: () => void;
  workspaceId?: string;
  onAgentCreated?: (agentId: string) => void;
}

const EMOJI_OPTIONS = ['🤖', '🦞', '💻', '🔍', '✍️', '🎨', '📊', '🧠', '⚡', '🚀', '🎯', '🔧'];

export function AgentModal({ agent, onClose, workspaceId, onAgentCreated }: AgentModalProps) {
  const { addAgent, updateAgent, agents } = useMissionControl();
  const [activeTab, setActiveTab] = useState<'info' | 'soul' | 'user' | 'agents'>('info');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [defaultModel, setDefaultModel] = useState<string>('');
  const [modelsLoading, setModelsLoading] = useState(true);
  const [syncLoading, setSyncLoading] = useState(false);

  const [form, setForm] = useState({
    name: agent?.name || '',
    role: agent?.role || '',
    description: agent?.description || '',
    avatar_emoji: agent?.avatar_emoji || '🤖',
    status: agent?.status || 'standby' as AgentStatus,
    is_master: agent?.is_master || false,
    soul_md: agent?.soul_md || '',
    user_md: agent?.user_md || '',
    agents_md: agent?.agents_md || '',
    model: agent?.model || '',
  });

  useEffect(() => {
    setForm({
      name: agent?.name || '',
      role: agent?.role || '',
      description: agent?.description || '',
      avatar_emoji: agent?.avatar_emoji || '🤖',
      status: agent?.status || ('standby' as AgentStatus),
      is_master: agent?.is_master || false,
      soul_md: agent?.soul_md || '',
      user_md: agent?.user_md || '',
      agents_md: agent?.agents_md || '',
      model: agent?.model || defaultModel || '',
    });
  }, [agent, defaultModel]);

  useEffect(() => {
    if (!agent?.id) return;
    let isCancelled = false;

    const loadSyncedAgent = async () => {
      setSyncLoading(true);
      try {
        const res = await fetch(`/api/agents/${agent.id}?sync_md=true`);
        if (!res.ok) return;
        const synced = await res.json();
        if (isCancelled) return;

        setForm((prev) => ({
          ...prev,
          name: synced.name || prev.name,
          role: synced.role || prev.role,
          description: synced.description || '',
          avatar_emoji: synced.avatar_emoji || prev.avatar_emoji,
          status: synced.status || prev.status,
          is_master: !!synced.is_master,
          soul_md: synced.soul_md || '',
          user_md: synced.user_md || '',
          agents_md: synced.agents_md || '',
          model: synced.model || prev.model,
        }));
      } catch (error) {
        console.error('Failed to load synced agent md:', error);
      } finally {
        if (!isCancelled) setSyncLoading(false);
      }
    };

    loadSyncedAgent();
    return () => {
      isCancelled = true;
    };
  }, [agent?.id]);

  // Load available models from OpenClaw config
  useEffect(() => {
    const loadModels = async () => {
      try {
        const res = await fetch('/api/openclaw/models');
        if (res.ok) {
          const data = await res.json();
          setAvailableModels(data.availableModels || []);
          setDefaultModel(data.defaultModel || '');
          // If agent has no model set, use default
          if (!agent?.model && data.defaultModel) {
            setForm(prev => ({ ...prev, model: data.defaultModel }));
          }
        }
      } catch (error) {
        console.error('Failed to load models:', error);
      } finally {
        setModelsLoading(false);
      }
    };
    loadModels();
  }, [agent]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      const url = agent ? `/api/agents/${agent.id}` : '/api/agents';
      const method = agent ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          workspace_id: workspaceId || agent?.workspace_id || 'default',
        }),
      });

      if (res.ok) {
        const savedAgent = await res.json();
        if (agent) {
          updateAgent(savedAgent);
        } else {
          addAgent(savedAgent);
          // Notify parent if callback provided (e.g., for inline agent creation)
          if (onAgentCreated) {
            onAgentCreated(savedAgent.id);
          }
        }
        onClose();
      } else {
        const errorBody = await res.json().catch(() => ({ error: 'Failed to save agent' }));
        alert(errorBody.error || 'Failed to save agent');
      }
    } catch (error) {
      console.error('Failed to save agent:', error);
      alert('Failed to save agent');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!agent || !confirm(`Delete ${agent.name}?`)) return;

    try {
      const res = await fetch(`/api/agents/${agent.id}`, { method: 'DELETE' });
      if (res.ok) {
        // Remove from store
        useMissionControl.setState((state) => ({
          agents: state.agents.filter((a) => a.id !== agent.id),
          selectedAgent: state.selectedAgent?.id === agent.id ? null : state.selectedAgent,
        }));
        onClose();
      }
    } catch (error) {
      console.error('Failed to delete agent:', error);
    }
  };

  const tabs = [
    { id: 'info', label: 'Info' },
    { id: 'soul', label: 'SOUL.md' },
    { id: 'user', label: 'USER.md' },
    { id: 'agents', label: 'AGENTS.md' },
  ] as const;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]">
      <div className="mc-card w-full max-w-2xl max-h-[84vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-mc-divider px-5 py-4">
          <div className="min-w-0">
            <div className="text-[11px] font-medium uppercase tracking-[0.16em] text-mc-text-muted">
              {agent ? 'Agent details' : 'New agent'}
            </div>
            <h2 className="mt-1 truncate text-[18px] font-semibold text-mc-text">
              {agent ? `Edit ${agent.name}` : 'Create Agent'}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="mc-icon-button"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b border-mc-divider px-4 py-3">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors ${
                activeTab === tab.id
                  ? 'bg-[#111827] text-white'
                  : 'text-mc-text-secondary hover:bg-mc-bg hover:text-mc-text'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <form id="agent-modal-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-5">
          {syncLoading && (
            <div className="mb-3 rounded-[14px] border border-mc-border bg-mc-bg px-3 py-2 text-[11px] text-mc-text-secondary">
              Syncing md files from OpenClaw...
            </div>
          )}
          {activeTab === 'info' && (
            <div className="space-y-4">
              {/* Avatar Selection */}
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-mc-text-secondary">Avatar</label>
                <div className="flex flex-wrap gap-2">
                  {EMOJI_OPTIONS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => setForm({ ...form, avatar_emoji: emoji })}
                      className={`rounded-[14px] p-2 text-2xl hover:bg-mc-bg-tertiary ${
                        form.avatar_emoji === emoji
                          ? 'bg-mc-accent/20 ring-2 ring-mc-accent'
                          : ''
                      }`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>

              {/* Name */}
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-mc-text-secondary">Name</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  className="w-full rounded-[14px] border border-mc-border bg-mc-bg px-3 py-2.5 text-[13px] text-mc-text focus:outline-none"
                  placeholder="Agent name"
                />
              </div>

              {/* Role */}
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-mc-text-secondary">Role</label>
                <input
                  type="text"
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value })}
                  required
                  className="w-full rounded-[14px] border border-mc-border bg-mc-bg px-3 py-2.5 text-[13px] text-mc-text focus:outline-none"
                  placeholder="e.g., Code & Automation"
                />
              </div>

              {/* Description */}
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-mc-text-secondary">Description</label>
                <textarea
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  rows={3}
                  className="w-full resize-y rounded-[14px] border border-mc-border bg-mc-bg px-3 py-2.5 text-[13px] text-mc-text focus:outline-none"
                  placeholder="What does this agent do?"
                />
              </div>

              {/* Status */}
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-mc-text-secondary">Status</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as AgentStatus })}
                  className="w-full rounded-[14px] border border-mc-border bg-mc-bg px-3 py-2.5 text-[13px] text-mc-text focus:outline-none"
                >
                  <option value="standby">Standby</option>
                  <option value="working">Working</option>
                  <option value="offline">Offline</option>
                </select>
              </div>

              {/* Master Toggle */}
              <div className="flex items-center gap-2 rounded-[14px] border border-mc-border bg-mc-bg px-3 py-3">
                <input
                  type="checkbox"
                  id="is_master"
                  checked={form.is_master}
                  onChange={(e) => setForm({ ...form, is_master: e.target.checked })}
                  className="w-4 h-4"
                />
                <label htmlFor="is_master" className="text-[12px] text-mc-text-secondary">
                  Master Orchestrator (can coordinate other agents)
                </label>
              </div>

              {/* Model Selection */}
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-mc-text-secondary">
                  Model
                  {defaultModel && form.model === defaultModel && (
                    <span className="ml-2 text-xs text-mc-text-secondary">(Default)</span>
                  )}
                </label>
                {modelsLoading ? (
                  <div className="text-[12px] text-mc-text-secondary">Loading available models...</div>
                ) : (
                  <select
                    value={form.model}
                    onChange={(e) => setForm({ ...form, model: e.target.value })}
                    className="w-full rounded-[14px] border border-mc-border bg-mc-bg px-3 py-2.5 text-[13px] text-mc-text focus:outline-none"
                  >
                    <option value="">-- Use Default Model --</option>
                    {availableModels.map((model) => (
                      <option key={model} value={model}>
                        {model}{defaultModel === model ? ' (Default)' : ''}
                      </option>
                    ))}
                  </select>
                )}
                <p className="mt-1 text-[11px] text-mc-text-secondary">
                  AI model used by this agent. Leave empty to use OpenClaw default.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'soul' && (
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-mc-text-secondary">
                SOUL.md - Agent Personality & Identity
              </label>
              <textarea
                value={form.soul_md}
                onChange={(e) => setForm({ ...form, soul_md: e.target.value })}
                rows={10}
                className="w-full min-h-[280px] resize-y rounded-[14px] border border-mc-border bg-mc-bg px-3 py-3 font-mono text-[12px] text-mc-text focus:outline-none"
                placeholder="# Agent Name&#10;&#10;Define this agent's personality, values, and communication style..."
              />
            </div>
          )}

          {activeTab === 'user' && (
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-mc-text-secondary">
                USER.md - Context About the Human
              </label>
              <textarea
                value={form.user_md}
                onChange={(e) => setForm({ ...form, user_md: e.target.value })}
                rows={10}
                className="w-full min-h-[280px] resize-y rounded-[14px] border border-mc-border bg-mc-bg px-3 py-3 font-mono text-[12px] text-mc-text focus:outline-none"
                placeholder="# User Context&#10;&#10;Information about the human this agent works with..."
              />
            </div>
          )}

          {activeTab === 'agents' && (
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-mc-text-secondary">
                AGENTS.md - Team Awareness
              </label>
              <textarea
                value={form.agents_md}
                onChange={(e) => setForm({ ...form, agents_md: e.target.value })}
                rows={10}
                className="w-full min-h-[280px] resize-y rounded-[14px] border border-mc-border bg-mc-bg px-3 py-3 font-mono text-[12px] text-mc-text focus:outline-none"
                placeholder="# Team Roster&#10;&#10;Information about other agents this agent works with..."
              />
            </div>
          )}
        </form>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-mc-divider px-5 py-4">
          <div>
            {agent && (
              <button
                type="button"
                onClick={handleDelete}
                className="flex items-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-medium text-rose-600 hover:bg-rose-50"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 text-[12px] font-medium text-mc-text-secondary hover:text-mc-text"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="agent-modal-form"
              disabled={isSubmitting}
              className="flex items-center gap-1.5 rounded-full border border-mc-border bg-[#111827] px-4 py-2 text-[12px] font-medium text-white hover:opacity-95 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {isSubmitting ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
