'use client';

import { useState, useEffect, useCallback } from 'react';
import { Plus, ChevronRight, ChevronLeft, Zap, ZapOff, Loader2, Search } from 'lucide-react';
import { useMissionControl } from '@/lib/store';
import type { Agent, AgentStatus, OpenClawSession } from '@/lib/types';
import { AgentModal } from './AgentModal';
import { DiscoverAgentsModal } from './DiscoverAgentsModal';

type FilterTab = 'all' | 'working' | 'standby';

interface AgentsSidebarProps {
  workspaceId?: string;
  defaultMinimized?: boolean;
}

export function AgentsSidebar({ workspaceId, defaultMinimized = true }: AgentsSidebarProps) {
  const { agents, selectedAgent, setSelectedAgent, agentOpenClawSessions, setAgentOpenClawSession } = useMissionControl();
  const [filter, setFilter] = useState<FilterTab>('all');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [showDiscoverModal, setShowDiscoverModal] = useState(false);
  const [connectingAgentId, setConnectingAgentId] = useState<string | null>(null);
  const [activeSubAgents, setActiveSubAgents] = useState(0);
  const [isMinimized, setIsMinimized] = useState(defaultMinimized);

  useEffect(() => {
    setIsMinimized(defaultMinimized);
  }, [defaultMinimized]);

  const toggleMinimize = () => setIsMinimized(!isMinimized);

  const loadOpenClawSessions = useCallback(async () => {
    for (const agent of agents) {
      try {
        const res = await fetch(`/api/agents/${agent.id}/openclaw`);
        if (res.ok) {
          const data = await res.json();
          if (data.linked && data.session) {
            setAgentOpenClawSession(agent.id, data.session as OpenClawSession);
          }
        }
      } catch (error) {
        console.error(`Failed to load OpenClaw session for ${agent.name}:`, error);
      }
    }
  }, [agents, setAgentOpenClawSession]);

  useEffect(() => {
    if (agents.length > 0) {
      loadOpenClawSessions();
    }
  }, [loadOpenClawSessions, agents.length]);

  useEffect(() => {
    const loadSubAgentCount = async () => {
      try {
        const res = await fetch('/api/openclaw/sessions?session_type=subagent&status=active');
        if (res.ok) {
          const sessions = await res.json();
          setActiveSubAgents(sessions.length);
        }
      } catch (error) {
        console.error('Failed to load sub-agent count:', error);
      }
    };

    loadSubAgentCount();
    const interval = setInterval(loadSubAgentCount, 30000);
    return () => clearInterval(interval);
  }, []);

  const handleConnectToOpenClaw = async (agent: Agent, e: React.MouseEvent) => {
    e.stopPropagation();
    setConnectingAgentId(agent.id);

    try {
      const existingSession = agentOpenClawSessions[agent.id];

      if (existingSession) {
        const res = await fetch(`/api/agents/${agent.id}/openclaw`, { method: 'DELETE' });
        if (res.ok) {
          setAgentOpenClawSession(agent.id, null);
        }
      } else {
        const res = await fetch(`/api/agents/${agent.id}/openclaw`, { method: 'POST' });
        if (res.ok) {
          const data = await res.json();
          setAgentOpenClawSession(agent.id, data.session as OpenClawSession);
        } else {
          const error = await res.json();
          alert(`Failed to connect: ${error.error || 'Unknown error'}`);
        }
      }
    } catch (error) {
      console.error('OpenClaw connection error:', error);
    } finally {
      setConnectingAgentId(null);
    }
  };

  const filteredAgents = agents.filter((agent) => {
    if (filter === 'all') return true;
    return agent.status === filter;
  });

  const getStatusBadge = (status: AgentStatus) => {
    const styles = {
      standby: 'status-standby',
      working: 'status-working',
      offline: 'status-offline',
    };
    return styles[status] || styles.standby;
  };

  return (
    <aside
      className={`border-r border-mc-border bg-mc-bg-secondary flex flex-col transition-all duration-300 ${
        isMinimized ? 'w-12' : 'w-[252px]'
      }`}
    >
      <div className="p-3 border-b border-mc-border">
        <div className="flex items-center">
          <button
            onClick={toggleMinimize}
            className="p-1 rounded-lg hover:bg-mc-bg-tertiary text-mc-text-secondary"
            aria-label={isMinimized ? 'Expand agents' : 'Minimize agents'}
            aria-expanded={!isMinimized}
          >
            {isMinimized ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
          {!isMinimized && (
            <>
              <span className="ml-2 text-xs font-normal tracking-wide text-mc-text">AGENTS</span>
              <span className="ml-2 rounded-full bg-mc-bg-tertiary px-1.5 py-0.5 text-[11px] text-mc-text-secondary">{agents.length}</span>
            </>
          )}
        </div>

        {!isMinimized && (
          <>
            {activeSubAgents > 0 && (
              <div className="mt-3 rounded-xl border border-mc-border bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
                Active sub-agents: <span className="font-normal">{activeSubAgents}</span>
              </div>
            )}

            <div className="mt-3 inline-flex rounded-xl border border-mc-border bg-mc-bg-tertiary p-1">
              {(['all', 'working', 'standby'] as FilterTab[]).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setFilter(tab)}
                  className={`rounded-lg px-3 py-1 text-xs font-normal capitalize ${
                    filter === tab ? 'bg-white text-mc-text shadow-sm' : 'text-mc-text-secondary'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {filteredAgents.map((agent) => {
          const openclawSession = agentOpenClawSessions[agent.id];

          if (isMinimized) {
            return (
              <div key={agent.id} className="flex justify-center py-2">
                <button
                  onClick={() => {
                    setSelectedAgent(agent);
                    setEditingAgent(agent);
                  }}
                  className="relative"
                  title={`${agent.name} - ${agent.role}`}
                >
                  <span className="text-2xl">{agent.avatar_emoji}</span>
                  {openclawSession && (
                    <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-emerald-500 rounded-full border-2 border-white" />
                  )}
                </button>
              </div>
            );
          }

          const isConnecting = connectingAgentId === agent.id;

          return (
            <div
              key={agent.id}
              className={`rounded-xl border p-2 transition-colors ${
                selectedAgent?.id === agent.id ? 'border-mc-accent bg-blue-50/60' : 'border-mc-border bg-white hover:bg-mc-bg-tertiary/60'
              }`}
            >
              <button
                onClick={() => {
                  setSelectedAgent(agent);
                  setEditingAgent(agent);
                }}
                className="w-full flex items-center gap-3 text-left"
              >
                <div className="text-xl relative">
                  {agent.avatar_emoji}
                  {openclawSession && (
                    <span className="absolute -bottom-1 -right-1 w-3 h-3 bg-emerald-500 rounded-full border-2 border-white" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] font-normal truncate text-mc-text">{agent.name}</span>
                    {!!agent.is_master && <span className="text-xs text-mc-accent-yellow">★</span>}
                  </div>
                  <div className="text-[11px] text-mc-text-secondary truncate">{agent.role}</div>
                </div>

                <span className={`text-[10px] px-2 py-0.5 rounded-full uppercase ${getStatusBadge(agent.status)}`}>
                  {agent.status}
                </span>
              </button>

              {!!agent.is_master && (
                <button
                  onClick={(e) => handleConnectToOpenClaw(agent, e)}
                  disabled={isConnecting}
                  className={`mt-2 w-full rounded-lg px-2 py-1.5 text-xs font-medium ${
                    openclawSession
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-mc-bg-tertiary text-mc-text-secondary border border-mc-border'
                  }`}
                >
                  {isConnecting ? (
                    <span className="inline-flex items-center gap-1.5"><Loader2 className="w-3 h-3 animate-spin" />Connecting...</span>
                  ) : openclawSession ? (
                    <span className="inline-flex items-center gap-1.5"><Zap className="w-3 h-3" />OpenClaw Connected</span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5"><ZapOff className="w-3 h-3" />Connect to OpenClaw</span>
                  )}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {!isMinimized && (
        <div className="p-3 border-t border-mc-border space-y-2">
          <button
            onClick={() => setShowCreateModal(true)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-mc-border bg-mc-bg-tertiary px-3 py-2 text-sm font-medium text-mc-text-secondary hover:text-mc-text"
          >
            <Plus className="w-4 h-4" />
            Add Agent
          </button>
          <button
            onClick={() => setShowDiscoverModal(true)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-700"
          >
            <Search className="w-4 h-4" />
            Import from Gateway
          </button>
        </div>
      )}

      {showCreateModal && <AgentModal onClose={() => setShowCreateModal(false)} workspaceId={workspaceId} />}
      {editingAgent && <AgentModal agent={editingAgent} onClose={() => setEditingAgent(null)} workspaceId={workspaceId} />}
      {showDiscoverModal && <DiscoverAgentsModal onClose={() => setShowDiscoverModal(false)} workspaceId={workspaceId} />}
    </aside>
  );
}
