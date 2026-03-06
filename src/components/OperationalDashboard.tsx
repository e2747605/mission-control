'use client';

import { ArrowUpRight, Briefcase, Cpu, Plus, Sparkles, Workflow } from 'lucide-react';
import { CronPanel } from '@/components/CronPanel';
import {
  BotAvatar,
  CardHeaderActions,
  ChatBubble,
  ChatInput,
  DashboardCard,
  DropdownChip,
  LogsListRow,
  MetricStat,
  StatusPill,
  ThoughtsPanel,
} from '@/components/OperationalUI';
import type { Agent, Event, Task, Workspace } from '@/lib/types';

interface OperationalDashboardProps {
  workspace: Workspace;
  agents: Agent[];
  tasks: Task[];
  events: Event[];
  onCreateTask?: () => void;
  onOpenAgent?: (agent: Agent) => void;
}

type AgentCardModel = {
  id: string;
  name: string;
  role: string;
  emoji?: string;
  online: boolean;
  incomingMessage: string;
  outgoingMessage: string;
  thoughts: string[];
};

const FALLBACK_AGENTS: AgentCardModel[] = [
  {
    id: 'fallback-sourcer',
    name: 'Talent Sourcer',
    role: 'Candidate discovery',
    online: true,
    incomingMessage: 'Pipeline refreshed with five backend profiles matching the updated brief.',
    outgoingMessage: 'Prioritize senior candidates with timezone overlap.',
    thoughts: [
      'Cross-check LinkedIn and GitHub signals before outreach.',
      'Keep shortlist focused on low-risk availability.',
      'Escalate profiles missing salary expectations.',
    ],
  },
  {
    id: 'fallback-ops',
    name: 'Ops Scheduler',
    role: 'Interview coordination',
    online: true,
    incomingMessage: 'Interview slots confirmed for tomorrow morning. Waiting on one panelist.',
    outgoingMessage: 'Lock the final calendar invite and notify candidates.',
    thoughts: [
      'Bundle reminders into one clean digest.',
      'Track no-response windows after six hours.',
      'Flag conflicts before sending calendar updates.',
    ],
  },
  {
    id: 'fallback-qa',
    name: 'QA Reviewer',
    role: 'Offer and handoff review',
    online: false,
    incomingMessage: 'Offer package draft is ready, but comp notes still need final validation.',
    outgoingMessage: 'Hold release until legal notes are attached.',
    thoughts: [
      'Verify compensation terms against current template.',
      'Confirm handoff notes are attached to the candidate record.',
      'Keep blockers visible for the coordinator.',
    ],
  },
];

export function OperationalDashboard({
  workspace,
  agents,
  tasks,
  events,
  onCreateTask,
  onOpenAgent,
}: OperationalDashboardProps) {
  const activeTasks = tasks.filter((task) => !['done', 'archived'].includes(task.status));
  const reviewTasks = tasks.filter((task) => ['review', 'testing', 'blocked'].includes(task.status));
  const workingAgents = agents.filter((agent) => agent.status === 'working');
  const recentEvents = events.slice(0, 7);

  const promptTokens = tasks.length * 1820 + events.length * 165 + agents.length * 420;
  const completionTokens = activeTasks.length * 1160 + workingAgents.length * 640 + events.length * 90;
  const avgPerRunBase = activeTasks.length + reviewTasks.length + workingAgents.length;
  const avgRunTokens = avgPerRunBase === 0 ? 0 : Math.round((promptTokens + completionTokens) / Math.max(avgPerRunBase, 1));
  const agentCards = buildAgentCards(agents, tasks);

  return (
    <div className="flex-1 overflow-auto bg-mc-bg">
      <div className="mx-auto flex min-h-full w-full max-w-[1600px] flex-col gap-4 px-4 py-4 md:px-5 md:py-5">
        <section className="mc-card px-4 py-4">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-mc-border bg-white px-3 py-1 text-[12px] font-medium text-mc-text-muted">
                <Briefcase className="h-4 w-4" />
                {workspace.name}
              </div>
              <h1 className="mt-3 text-[28px] font-semibold tracking-[-0.03em] text-mc-text">Operational Dashboard</h1>
              <p className="mt-2 max-w-[720px] text-[14px] leading-6 text-mc-text-secondary">
                Live view across recruiting operations, runtime logs, recurring jobs and active agent conversations.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="rounded-full border border-mc-border bg-white px-3 py-2 text-[12px] text-mc-text-secondary">
                {activeTasks.length} active tasks
              </div>
              <div className="rounded-full border border-mc-border bg-white px-3 py-2 text-[12px] text-mc-text-secondary">
                {workingAgents.length} agents running
              </div>
              <button
                type="button"
                onClick={onCreateTask}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-mc-border bg-[#111827] px-4 text-[13px] font-medium text-white transition hover:opacity-95"
              >
                <Plus className="h-4 w-4" />
                New task
              </button>
            </div>
          </div>
        </section>

        <section className="grid flex-1 grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(330px,0.85fr)]">
          <DashboardCard
            title="Logs"
            subtitle="Recent workspace events and system traces"
            className="min-h-[390px]"
            bodyClassName="overflow-y-auto space-y-3"
            headerRight={<CardHeaderActions />}
          >
            {recentEvents.length > 0 ? (
              recentEvents.map((event) => <LogsListRow key={event.id} event={event} />)
            ) : (
              <EmptyBlock message="No activity has been recorded yet." />
            )}
          </DashboardCard>

          <div className="grid gap-4">
            <CronPanel compact />

            <DashboardCard
              title="Token Usage"
              subtitle="Derived operational footprint over the last 7 days"
              headerRight={<DropdownChip label="7 days" />}
            >
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <MetricStat
                  icon={Cpu}
                  label="Prompt"
                  value={formatCompact(promptTokens)}
                  helper="Input payload across queued and active work."
                />
                <MetricStat
                  icon={Sparkles}
                  label="Completion"
                  value={formatCompact(completionTokens)}
                  helper="Agent output generated from active execution."
                />
                <MetricStat
                  icon={Workflow}
                  label="Avg / run"
                  value={formatCompact(avgRunTokens)}
                  helper="Estimated per task cycle until real telemetry lands."
                />
              </div>
            </DashboardCard>
          </div>
        </section>

        <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          {agentCards.map((agentCard) => (
            <DashboardCard
              key={agentCard.id}
              title={agentCard.name}
              subtitle={agentCard.role}
              bodyClassName="flex flex-col gap-4"
              headerRight={
                <div className="flex items-center gap-2">
                  <StatusPill online={agentCard.online} />
                  <CardHeaderActions
                    actions={[
                      {
                        label: 'Open agent',
                        icon: ArrowUpRight,
                        onClick: () => {
                          const liveAgent = agents.find((agent) => agent.id === agentCard.id);
                          if (liveAgent && onOpenAgent) onOpenAgent(liveAgent);
                        },
                      },
                    ]}
                  />
                </div>
              }
            >
              <div className="flex items-center gap-3">
                <BotAvatar emoji={agentCard.emoji} label={agentCard.name} />
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-semibold text-mc-text">{agentCard.name}</p>
                  <p className="truncate text-[12px] text-mc-text-muted">{agentCard.role}</p>
                </div>
              </div>

              <div className="space-y-3">
                <ChatBubble direction="incoming">{agentCard.incomingMessage}</ChatBubble>
                <ChatBubble direction="outgoing">{agentCard.outgoingMessage}</ChatBubble>
              </div>

              <ThoughtsPanel items={agentCard.thoughts} />
              <ChatInput placeholder={`Message ${agentCard.name}...`} />
            </DashboardCard>
          ))}
        </section>
      </div>
    </div>
  );
}

function EmptyBlock({ message }: { message: string }) {
  return (
    <div className="flex h-full min-h-[180px] items-center justify-center rounded-[14px] border border-dashed border-mc-border bg-mc-bg px-4 text-center text-[13px] text-mc-text-muted">
      {message}
    </div>
  );
}

function buildAgentCards(agents: Agent[], tasks: Task[]): AgentCardModel[] {
  const prioritizedAgents = [...agents].sort((a, b) => {
    if (a.status === 'working' && b.status !== 'working') return -1;
    if (a.status !== 'working' && b.status === 'working') return 1;
    return 0;
  });

  const liveCards = prioritizedAgents.slice(0, 3).map((agent) => {
    const assignedTasks = tasks.filter((task) => task.assigned_agent_id === agent.id);
    const activeTask = assignedTasks.find((task) => !['done', 'archived'].includes(task.status));

    return {
      id: agent.id,
      name: agent.name,
      role: agent.role,
      emoji: agent.avatar_emoji,
      online: agent.status !== 'offline',
      incomingMessage: activeTask
        ? `Working on "${activeTask.title}" and consolidating the next decision point for the queue.`
        : `No blocking task assigned right now. Monitoring the workspace for the next handoff.`,
      outgoingMessage: activeTask
        ? `Keep the execution concise and surface risks before moving to ${humanizeStatus(activeTask.status)}.`
        : 'Stay warm and be ready to pick up the next priority item.',
      thoughts: buildThoughts(agent, assignedTasks),
    };
  });

  if (liveCards.length >= 3) return liveCards;

  return [...liveCards, ...FALLBACK_AGENTS].slice(0, 3);
}

function buildThoughts(agent: Agent, tasks: Task[]) {
  const activeCount = tasks.filter((task) => !['done', 'archived'].includes(task.status)).length;
  const reviewCount = tasks.filter((task) => ['review', 'testing'].includes(task.status)).length;
  const latestTask = tasks[0];

  return [
    activeCount > 0
      ? `${activeCount} active task${activeCount === 1 ? '' : 's'} currently mapped to this agent.`
      : `${agent.name} is idle and ready for a fresh assignment.`,
    reviewCount > 0
      ? `${reviewCount} item${reviewCount === 1 ? '' : 's'} approaching review or testing.`
      : 'No review bottlenecks detected in the current slice.',
    latestTask
      ? `Last visible thread: ${latestTask.title}.`
      : 'No recent task context available for this role.',
  ];
}

function humanizeStatus(status: Task['status']) {
  return status.replaceAll('_', ' ');
}

function formatCompact(value: number) {
  if (value >= 1000) {
    return `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`;
  }

  return String(value);
}
