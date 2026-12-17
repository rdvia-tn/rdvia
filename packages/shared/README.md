# @rdvia/shared

Domain types, zod schemas and constants shared by the dashboard, the mobile app, Cloud Functions and the agent: the `api` commands (`commands.ts`), record shapes (`records.ts`, `schemas.ts`), billing plans and limits, messaging, payments, reminders, push, voice and phone-number helpers. Pure TypeScript, no Firebase imports (see [docs/architecture.md](../../docs/architecture.md)).

```bash
pnpm --filter @rdvia/shared build      # tsc -> dist/
pnpm --filter @rdvia/shared test       # vitest
```
