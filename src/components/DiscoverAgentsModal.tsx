'use client';

import { useState, useEffect, useCallback } from 'react';
import { X, Search, Download, Check, AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { useMissionControl } from '@/lib/store';
import type { DiscoveredAgent } from '@/lib/types';

interface DiscoverAgentsModalProps {
  onClose: () => void;
  workspaceId?: string;
}

export function DiscoverAgentsModal({ onClose, workspaceId }: DiscoverAgentsModalProps) {
  const { addAgent } = useMissionControl();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [agents, setAgents] = useState<DiscoveredAgent[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    imported: number;
    skipped: number;
  } | null>(null);

  const discover = useCallback(async () => {
    setLoading(true);
    setError(null);
    setImportResult(null);

    try {
      const res = await fetch('/api/agents/discover');
      if (!res.ok) {
        const data = await res.json();
        setError(data.error || `Failed to discover agents (${res.status})`);
        return;
      }
      const data = await res.json();
      setAgents(data.agents || []);
    } catch (err) {
      setError('Failed to connect to the server');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    discover();
  }, [discover]);

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const selectAllAvailable = () => {
    const available = agents.filter((a) => !a.already_imported).map((a) => a.id);
    setSelectedIds(new Set(available));
  };

  const deselectAll = () => {
    setSelectedIds(new Set());
  };

  const handleImport = async () => {
    if (selectedIds.size === 0) return;

    setImporting(true);
    setError(null);

    try {
      const agentsToImport = agents
        .filter((a) => selectedIds.has(a.id))
        .map((a) => ({
          gateway_agent_id: a.id,
          name: a.name,
          model: a.model,
          workspace_id: workspaceId || 'default',
        }));

      const res = await fetch('/api/agents/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agents: agentsToImport }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || 'Failed to import agents');
        return;
      }

      const data = await res.json();

      // Add imported agents to the store
      for (const agent of data.imported) {
        addAgent(agent);
      }

      setImportResult({
        imported: data.imported.length,
        skipped: data.skipped.length,
      });

      // Refresh the discovery list
      await discover();
      setSelectedIds(new Set());
    } catch (err) {
      setError('Failed to import agents');
    } finally {
      setImporting(false);
    }
  };

  const availableCount = agents.filter((a) => !a.already_imported).length;
  const availableAgents = agents.filter((a) => !a.already_imported);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-mc-bg-secondary border border-mc-border rounded-lg w-full max-w-xl max-h-[72vh] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-mc-border">
          <div>
            <h2 className="text-[15px] text-mc-text flex items-center gap-2">
              <Search className="w-4 h-4 text-mc-accent" />
              Import from Gateway
            </h2>
            <p className="text-[11px] text-mc-text-secondary mt-0.5">
              Select only agents not yet imported.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1 hover:bg-mc-bg-tertiary rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {loading && (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="w-4 h-4 animate-spin text-mc-accent mr-2" />
              <span className="text-[12px] text-mc-text-secondary">Loading agents...</span>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 p-3 bg-red-500/10 border border-red-500/20 rounded-lg mb-3">
              <AlertCircle className="w-4 h-4 text-red-400 flex-shrink-0" />
              <span className="text-[11px] text-red-400">{error}</span>
            </div>
          )}

          {importResult && (
            <div className="flex items-center gap-2 p-3 bg-green-500/10 border border-green-500/20 rounded-lg mb-3">
              <Check className="w-4 h-4 text-green-400 flex-shrink-0" />
              <span className="text-[11px] text-green-400">
                Imported {importResult.imported} agent{importResult.imported !== 1 ? 's' : ''}
                {importResult.skipped > 0 && ` (${importResult.skipped} skipped)`}
              </span>
            </div>
          )}

          {!loading && !error && agents.length === 0 && (
            <div className="text-center py-10 text-mc-text-secondary">
              <p>No agents found in the Gateway.</p>
              <p className="text-[11px] mt-1.5">Make sure the OpenClaw Gateway is running.</p>
            </div>
          )}

          {!loading && agents.length > 0 && (
            <>
              <div className="flex items-center justify-between mb-3">
                <span className="text-[11px] text-mc-text-secondary">
                  {availableCount} available
                  {availableCount < agents.length && ` · ${agents.length - availableCount} already imported`}
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={discover}
                    className="flex items-center gap-1 px-2 py-1 text-[10px] text-mc-text-secondary hover:text-mc-text hover:bg-mc-bg-tertiary rounded"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Refresh
                  </button>
                  {availableCount > 0 && (
                    <>
                      <button
                        onClick={selectAllAvailable}
                        className="px-2 py-1 text-[10px] text-mc-accent hover:bg-mc-accent/10 rounded"
                      >
                        Select All
                      </button>
                      <button
                        onClick={deselectAll}
                        className="px-2 py-1 text-[10px] text-mc-text-secondary hover:bg-mc-bg-tertiary rounded"
                      >
                        Deselect All
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                {availableAgents.map((agent) => {
                  const isSelected = selectedIds.has(agent.id);

                  return (
                    <div
                      key={agent.id}
                      className={`flex items-center gap-3 p-3 rounded-lg border transition-colors ${
                        isSelected
                          ? 'border-mc-accent/50 bg-mc-accent/5'
                          : 'border-mc-border hover:border-mc-border/80 hover:bg-mc-bg-tertiary cursor-pointer'
                      }`}
                      onClick={() => toggleSelection(agent.id)}
                    >
                      <div
                        className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 ${
                          isSelected
                            ? 'border-mc-accent bg-mc-accent'
                            : 'border-mc-border'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 text-mc-bg" />}
                      </div>

                      <span className="text-sm">🤖</span>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[12px] text-mc-text">{agent.name}</span>
                        </div>
                        <div className="flex items-center gap-2 text-[10px] text-mc-text-secondary mt-0.5">
                          {agent.model && <span>{agent.model}</span>}
                          {agent.channel && <span>· {agent.channel}</span>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-between px-4 py-3 border-t border-mc-border">
          <span className="text-[11px] text-mc-text-secondary">
            {selectedIds.size > 0 ? `${selectedIds.size} selected` : 'Select agents to import'}
          </span>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="px-2 py-1 text-[11px] text-mc-text-secondary hover:text-mc-text"
            >
              {importResult ? 'Done' : 'Cancel'}
            </button>
            <button
              onClick={handleImport}
              disabled={selectedIds.size === 0 || importing}
              className="flex items-center gap-1.5 rounded-md bg-mc-accent px-2.5 py-1.5 text-[11px] text-mc-bg hover:bg-mc-accent/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {importing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Importing...
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  Import {selectedIds.size > 0 ? `(${selectedIds.size})` : ''}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
