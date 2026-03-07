/**
 * DeliverablesList Component
 * Displays deliverables (files, URLs, artifacts) for a task
 */

'use client';

import { useEffect, useState, useCallback } from 'react';
import { FileText, Link as LinkIcon, Package, ExternalLink, Eye } from 'lucide-react';
import { debug } from '@/lib/debug';
import type { TaskDeliverable } from '@/lib/types';
import { formatDateTime24 } from '@/lib/time';

interface DeliverablesListProps {
  taskId: string;
}

export function DeliverablesList({ taskId }: DeliverablesListProps) {
  const [deliverables, setDeliverables] = useState<TaskDeliverable[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    deliverable_type: 'artifact' as TaskDeliverable['deliverable_type'],
    title: '',
    path: '',
    description: '',
  });

  const loadDeliverables = useCallback(async () => {
    try {
      const res = await fetch(`/api/tasks/${taskId}/deliverables`);
      if (res.ok) {
        const data = await res.json();
        setDeliverables(data);
      }
    } catch (error) {
      console.error('Failed to load deliverables:', error);
    } finally {
      setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    loadDeliverables();
  }, [loadDeliverables]);

  const handleCreateDeliverable = async () => {
    if (!form.title.trim()) return;

    try {
      setSubmitting(true);
      const res = await fetch(`/api/tasks/${taskId}/deliverables`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deliverable_type: form.deliverable_type,
          title: form.title.trim(),
          path: form.path.trim() || undefined,
          description: form.description.trim() || undefined,
        }),
      });

      if (!res.ok) return;

      await loadDeliverables();
      setForm({
        deliverable_type: 'artifact',
        title: '',
        path: '',
        description: '',
      });
      setAdding(false);
    } catch (error) {
      console.error('Failed to create deliverable:', error);
    } finally {
      setSubmitting(false);
    }
  };

  const getDeliverableIcon = (type: string) => {
    switch (type) {
      case 'file':
        return <FileText className="w-4 h-4" />;
      case 'url':
        return <LinkIcon className="w-4 h-4" />;
      case 'artifact':
        return <Package className="w-4 h-4" />;
      default:
        return <FileText className="w-4 h-4" />;
    }
  };

  const handleOpen = async (deliverable: TaskDeliverable) => {
    // URLs open directly in new tab
    if (deliverable.deliverable_type === 'url' && deliverable.path) {
      window.open(deliverable.path, '_blank');
      return;
    }

    // Files - try to open in Finder
    if (deliverable.path) {
      try {
        debug.file('Opening file in Finder', { path: deliverable.path });
        const res = await fetch('/api/files/reveal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filePath: deliverable.path }),
        });

        if (res.ok) {
          debug.file('Opened in Finder successfully');
          return;
        }

        const error = await res.json();
        debug.file('Failed to open', error);

        if (res.status === 404) {
          alert(`File not found:\n${deliverable.path}\n\nThe file may have been moved or deleted.`);
        } else if (res.status === 403) {
          alert(`Cannot open this location:\n${deliverable.path}\n\nPath is outside allowed directories.`);
        } else {
          throw new Error(error.error || 'Unknown error');
        }
      } catch (error) {
        console.error('Failed to open file:', error);
        // Fallback: copy path to clipboard
        try {
          await navigator.clipboard.writeText(deliverable.path);
          alert(`Could not open Finder. Path copied to clipboard:\n${deliverable.path}`);
        } catch {
          alert(`File path:\n${deliverable.path}`);
        }
      }
    }
  };

  const handlePreview = (deliverable: TaskDeliverable) => {
    if (deliverable.path) {
      debug.file('Opening preview', { path: deliverable.path });
      window.open(`/api/files/preview?path=${encodeURIComponent(deliverable.path)}`, '_blank');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center rounded-[16px] border border-mc-border bg-mc-bg px-4 py-8">
        <div className="text-mc-text-secondary">Loading deliverables...</div>
      </div>
    );
  }

  if (deliverables.length === 0) {
    return (
      <div className="rounded-[16px] border border-dashed border-mc-border bg-mc-bg px-4 py-8 text-center text-sm text-mc-text-secondary">
        No deliverables yet
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-[11px] text-mc-text-secondary">Files, URLs y artefactos ligados a esta tarea.</p>
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          className="rounded-full border border-mc-border bg-white px-3 py-1.5 text-[11px] font-medium text-mc-text-secondary hover:text-mc-text"
        >
          {adding ? 'Cancel' : 'Add deliverable'}
        </button>
      </div>

      {adding && (
        <div className="rounded-[16px] border border-mc-border bg-mc-bg p-3 space-y-2">
          <div className="grid grid-cols-[120px_minmax(0,1fr)] gap-2">
            <select
              value={form.deliverable_type}
              onChange={(e) => setForm({ ...form, deliverable_type: e.target.value as TaskDeliverable['deliverable_type'] })}
              className="rounded-[12px] border border-mc-border bg-mc-bg-secondary px-2.5 py-2 text-[11px] text-mc-text"
            >
              <option value="artifact">Artifact</option>
              <option value="url">URL</option>
              <option value="file">File</option>
            </select>
            <input
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Title"
              className="rounded-[12px] border border-mc-border bg-mc-bg-secondary px-2.5 py-2 text-[11px] text-mc-text"
            />
          </div>
          <input
            value={form.path}
            onChange={(e) => setForm({ ...form, path: e.target.value })}
            placeholder="Path or URL"
            className="w-full rounded-[12px] border border-mc-border bg-mc-bg-secondary px-2.5 py-2 text-[11px] text-mc-text"
          />
          <textarea
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            rows={3}
            placeholder="Description"
            className="w-full rounded-[12px] border border-mc-border bg-mc-bg-secondary px-2.5 py-2 text-[11px] text-mc-text"
          />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleCreateDeliverable}
              disabled={submitting || !form.title.trim()}
              className="rounded-full border border-mc-border bg-[#111827] px-4 py-2 text-[11px] font-medium text-white disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save deliverable'}
            </button>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-[16px] border border-mc-border bg-white">
      {deliverables.map((deliverable) => (
        <div
          key={deliverable.id}
          className="grid grid-cols-[16px_1fr_auto] items-start gap-2 border-b border-mc-divider px-3 py-3 last:border-b-0"
        >
          <div className="pt-0.5 text-mc-accent">
            {getDeliverableIcon(deliverable.deliverable_type)}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              {deliverable.deliverable_type === 'url' && deliverable.path ? (
                <a
                  href={deliverable.path}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 text-[12px] text-mc-accent hover:text-mc-accent/80 hover:underline"
                >
                  {deliverable.title}
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <h4 className="text-[12px] text-mc-text">{deliverable.title}</h4>
              )}
            </div>

            {deliverable.description && (
              <p className="mt-0.5 text-[11px] text-mc-text-secondary">
                {deliverable.description}
              </p>
            )}

            {deliverable.path && (
              deliverable.deliverable_type === 'url' ? (
                <a
                  href={deliverable.path}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 block truncate text-[10px] text-mc-accent hover:text-mc-accent/80"
                >
                  {deliverable.path}
                </a>
              ) : (
                <div className="mt-1 truncate text-[10px] text-mc-text-secondary font-mono">
                  {deliverable.path}
                </div>
              )
            )}

            <div className="mt-1 flex items-center gap-2 text-[10px] text-mc-text-secondary">
              <span className="capitalize">{deliverable.deliverable_type}</span>
              <span>•</span>
              <span>{formatDateTime24(deliverable.created_at)}</span>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {deliverable.deliverable_type === 'file' && deliverable.path?.endsWith('.html') && (
              <button
                onClick={() => handlePreview(deliverable)}
                className="p-1 text-mc-accent-cyan hover:bg-mc-bg-tertiary rounded"
                title="Preview in browser"
                aria-label="Preview in browser"
              >
                <Eye className="w-3.5 h-3.5" />
              </button>
            )}
            {deliverable.path && (
              <button
                onClick={() => handleOpen(deliverable)}
                className="p-1 text-mc-accent hover:bg-mc-bg-tertiary rounded"
                title={deliverable.deliverable_type === 'url' ? 'Open URL' : 'Reveal in Finder'}
                aria-label={deliverable.deliverable_type === 'url' ? 'Open URL' : 'Reveal in Finder'}
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      ))}
      </div>
    </div>
  );
}
