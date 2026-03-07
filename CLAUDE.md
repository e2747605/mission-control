# Mission Control – Developer Guide

## Quick Start

```bash
npm install
npm run dev          # starts on port 4000
```

## Tech Stack

- **Framework**: Next.js 14 (App Router)
- **Database**: SQLite via `better-sqlite3` (file: `mission-control.db`)
- **State**: Zustand (client), SSE for real-time updates
- **Styling**: Tailwind CSS with `mc-*` design tokens
- **Validation**: Zod schemas in `src/lib/validation.ts`

## Project Structure

```
src/
├── app/api/          # API routes (Next.js Route Handlers)
├── components/       # React components
├── hooks/            # Custom hooks (useSSE, etc.)
├── lib/
│   ├── db/           # Database: schema.ts, migrations.ts, index.ts
│   ├── openclaw/     # OpenClaw gateway client
│   ├── config.ts     # Runtime configuration
│   ├── events.ts     # SSE broadcast
│   ├── fetch-retry.ts # Retry wrapper for internal API calls
│   ├── store.ts      # Zustand store
│   ├── types.ts      # Shared TypeScript types
│   └── validation.ts # Zod schemas + status transitions
```

## Conventions

### Database Access
- Use `queryAll`, `queryOne`, `run` from `@/lib/db` — never call `getDb().prepare()` directly
- Use `new Date().toISOString()` for timestamps, not `datetime('now')`
- Use parameterized queries — never interpolate values into SQL strings

### API Routes
- Validate request bodies with Zod schemas from `validation.ts`
- Return errors via `apiError()` helper from `@/lib/db`
- Use `fetchWithRetry()` for background fire-and-forget API calls
- Status transitions must go through `validateStatusTransition()`
- Use optimistic locking (`WHERE updated_at = ?`) for PATCH endpoints

### React Components
- Wrap expensive derived state in `useMemo`
- Use `React.memo` for list-item components (TaskCard, EventItem, etc.)
- Include `aria-label` on icon-only buttons
- Include `aria-expanded` on toggle/expand buttons

### Tailwind
- Use `mc-*` design tokens (defined in `tailwind.config.ts`)
- Canonical colors: `mc-accent`, `mc-success`, `mc-warning`, `mc-danger`
- Text hierarchy: `mc-text` > `mc-text-secondary` > `mc-text-muted` > `mc-text-disabled`

### Types
- `SSEEvent` is a discriminated union — switch on `event.type` for proper narrowing
- Keep `as any` casts to an absolute minimum

## Environment Variables

| Variable | Required | Default | Purpose |
|----------|----------|---------|---------|
| `MISSION_CONTROL_URL` | No | `http://localhost:4000` | Server-side API base URL |
| `WORKSPACE_BASE_PATH` | No | `~/Documents/Shared` | Workspace root path |
| `PROJECTS_PATH` | No | `~/Documents/Shared/projects` | Projects directory |
| `WEBHOOK_SECRET` | Prod | — | Webhook signature verification |
| `OPENCLAW_API_KEY` | No | — | OpenClaw gateway key |
| `OPENCLAW_API_URL` | No | — | OpenClaw gateway URL |

## Commands

```bash
npm run dev          # Development server (port 4000)
npm run build        # Production build
npx tsc --noEmit     # Type check without emitting
```
