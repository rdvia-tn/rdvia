# @rdvia/shared

Domain types, zod schemas and constants (business types, roles, statuses) shared by the dashboard, Cloud Functions and the agent. Pure TypeScript, no Firebase imports.

Empty in Phase 0; the first schemas land in Phase 1 (see [docs/architecture.md](../../docs/architecture.md)).

```bash
pnpm --filter @rdvia/shared build      # tsc -> dist/
pnpm --filter @rdvia/shared test       # vitest
```
