# Autonomous Task Flow

## Overview

This document defines the autonomous delegation flow implemented in Mission Control.

The goal is:

- A user can delegate a task to `main`.
- `main` can split complex tasks into subtasks.
- Each subtask is assigned automatically to the right specialist.
- Specialists execute tasks automatically.
- Specialists must produce evidence and deliverables.
- Completed work moves to `review`.
- `main` reviews the result.
- Approved work moves to `done`.
- Rejected work returns to the specialist with feedback.
- Review and dispatch loops are capped to avoid infinite cycles.

## Flow

```mermaid
flowchart TD
    A["User creates task"] --> B["Main classifies: simple or complex"]

    B -->|Simple| C["Assign specialist"]
    B -->|Complex| D["Main creates workflow and subtasks"]

    D --> E["Persist subtasks with dependencies"]
    E --> F["Assign specialist per subtask"]

    C --> G["Automatic dispatch"]
    F --> G

    G --> H["Agent executes task"]
    H --> I["Agent produces evidence and deliverables"]

    I --> J["Execution monitor validates output"]
    J -->|Valid output| K["Move task to review"]
    J -->|Provider error or terminal failure| L["Move task to blocked"]

    K --> M["Main reviews result"]

    M -->|Approved| N["Move task to done"]
    M -->|Needs changes| O["Increase review_round and return to agent"]

    O --> P{"review_round > max_review_rounds?"}
    P -->|No| G
    P -->|Yes| L

    N --> Q["If subtask: unlock next dependency or consolidate parent"]
    L --> R["If subtask: escalate parent to blocked"]
```

## Task States

- `inbox`
- `planning`
- `assigned`
- `in_progress`
- `review`
- `blocked`
- `done`
- `archived`

## Operational Rules

- `main` decides whether a task is simple or complex.
- Complex tasks are persisted as a parent task plus child subtasks.
- Each subtask stores:
  - `workflow_step_id`
  - `workflow_step_order`
  - `workflow_dependency_ids`
  - `assigned_agent_id`
  - `review_round`
  - `max_review_rounds`
  - `dispatch_attempts`
  - `max_dispatch_attempts`
- Agents must return structured evidence, not only free-form text.
- A task cannot be approved from `review` to `done` without concrete deliverables.
- Provider or OpenClaw terminal errors move the task to `blocked`.
- If `main` rejects a result, the task returns to the same specialist with `review_feedback`.
- If review or dispatch limits are exceeded, the task moves to `blocked`.

## Agent Completion Contract

Agents are expected to finish with a structured payload like this:

```json
{
  "status": "completed",
  "summary": "brief summary",
  "activity_message": "what was done",
  "deliverables": [
    {
      "type": "file | url | artifact",
      "title": "name",
      "path": "path or url",
      "description": "evidence"
    }
  ],
  "tests": [
    {
      "name": "test or validation",
      "status": "passed | failed",
      "details": "details"
    }
  ],
  "blockers": []
}
```

## Main Review Contract

Approved review:

```json
{
  "status": "approved",
  "summary": "brief decision",
  "feedback": "reason for approval",
  "missing_deliverables": []
}
```

Revision requested:

```json
{
  "status": "needs_revision",
  "summary": "what is missing",
  "feedback": "specific corrections required",
  "missing_deliverables": ["missing item 1"]
}
```

## Anti-Loop Limits

- `max_review_rounds = 2`
- `max_dispatch_attempts = 3`

If either limit is exceeded, the task moves to `blocked`.

## Completion Criteria

- `done`: concrete deliverables exist and `main` approves the result.
- `blocked`: terminal provider error, no valid specialist, failed dependency, or interaction limit exceeded.

## Current Implementation

- `/Users/patriciodussel/mission-control/src/lib/task-workflow.ts`
- `/Users/patriciodussel/mission-control/src/lib/task-execution-monitor.ts`
- `/Users/patriciodussel/mission-control/src/lib/complex-task-orchestrator.ts`
- `/Users/patriciodussel/mission-control/src/lib/db/schema.ts`
- `/Users/patriciodussel/mission-control/src/components/WorkflowPanel.tsx`
- `/Users/patriciodussel/mission-control/src/components/MissionQueue.tsx`
