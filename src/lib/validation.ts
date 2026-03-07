import { z } from 'zod';

// Task status enums from types
const TaskStatus = z.enum([
  'pending_dispatch',
  'planning',
  'inbox',
  'assigned',
  'in_progress',
  'testing',
  'review',
  'blocked',
  'done',
  'archived'
]);

const ActivityType = z.enum([
  'spawned',
  'updated',
  'completed',
  'file_created',
  'status_changed'
]);

const DeliverableType = z.enum(['file', 'url', 'artifact']);

// Valid status transitions map
// Key: current status, Value: array of valid target statuses
export const VALID_STATUS_TRANSITIONS: Record<string, string[]> = {
  pending_dispatch: ['inbox', 'assigned', 'planning', 'archived'],
  planning: ['inbox', 'assigned', 'archived'],
  inbox: ['assigned', 'planning', 'archived'],
  assigned: ['in_progress', 'inbox', 'blocked', 'archived'],
  in_progress: ['testing', 'review', 'blocked', 'assigned', 'archived'],
  testing: ['review', 'assigned', 'blocked'],
  review: ['done', 'assigned', 'blocked'],
  blocked: ['assigned', 'inbox', 'archived'],
  done: ['archived'],
  archived: ['inbox'],
};

/**
 * Validate that a status transition is allowed.
 * Returns null if valid, or an error message if invalid.
 */
export function validateStatusTransition(from: string, to: string): string | null {
  if (from === to) return null; // No-op transitions are always fine
  const validTargets = VALID_STATUS_TRANSITIONS[from];
  if (!validTargets) {
    return `Unknown current status: ${from}`;
  }
  if (!validTargets.includes(to)) {
    return `Invalid transition: ${from} → ${to}. Allowed: ${validTargets.join(', ')}`;
  }
  return null;
}

// Task validation schemas
export const CreateTaskSchema = z.object({
  title: z.string().min(1, 'Title is required').max(500, 'Title must be 500 characters or less'),
  description: z.string().max(10000, 'Description must be 10000 characters or less').optional().nullable(),
  status: TaskStatus.optional(),
  assigned_agent_id: z.string().uuid().optional(),
  assigned_agent_name: z.string().optional(),
  created_by_agent_id: z.string().uuid().optional(),
  created_by_agent_name: z.string().optional(),
  business_id: z.string().optional(),
  workspace_id: z.string().optional(),
  workspaceId: z.string().optional(),
});

export const UpdateTaskSchema = z.object({
  title: z.string().min(1).max(500).optional(),
  description: z.string().max(10000).optional().nullable(),
  status: TaskStatus.optional(),
  assigned_agent_id: z.string().uuid().optional().nullable(),
  updated_by_agent_id: z.string().uuid().optional(),
});

// Activity validation schema
export const CreateActivitySchema = z.object({
  activity_type: ActivityType,
  message: z.string().min(1, 'Message is required').max(5000, 'Message must be 5000 characters or less'),
  agent_id: z.string().uuid().optional(),
  metadata: z.string().optional(),
});

// Deliverable validation schema
export const CreateDeliverableSchema = z.object({
  deliverable_type: DeliverableType,
  title: z.string().min(1, 'Title is required'),
  path: z.string().optional(),
  description: z.string().optional(),
});

// Type exports for use in routes
export type CreateTaskInput = z.infer<typeof CreateTaskSchema>;
export type UpdateTaskInput = z.infer<typeof UpdateTaskSchema>;
export type CreateActivityInput = z.infer<typeof CreateActivitySchema>;
export type CreateDeliverableInput = z.infer<typeof CreateDeliverableSchema>;
