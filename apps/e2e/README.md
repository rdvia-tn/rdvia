# @rdvia/e2e

Playwright smoke suite for the owner dashboard, run against the local emulators. It catches UI regressions on every PR
(CI job `dashboard e2e (Playwright)` in `.github/workflows/ci.yml`, asked for by the PR workflow only).

## Flows (`tests/smoke.spec.ts`, in order, one business per run)

1. Sign up, approval by an operator (written into the emulator, ADR-0019), then the four onboarding steps: ends on the agenda.
2. Create a booking from the agenda and find it in the week view.
3. Inbox hand-off: a signed WhatsApp message "Je veux parler à quelqu'un" is sent to the emulated webhook; the thread is
   flagged "Needs attention", the team replies, hands back to the assistant and takes over again.
4. Client export and delete from the Clients page (JSON file checked, then the confirm dialog).
5. Arabic: `dir="rtl"`, Arabic heading, mirrored navigation.

All data is throw-away (e-mail `e2e-<id>@rdvia.test`, fake phone numbers, `demo-rdvia` project): nothing real is
touched. The inbox flow needs no model key: the dev placeholder `ANTHROPIC_API_KEY=dev-no-key` sends every conversation
to the team.

## Run it

```bash
pnpm --filter @rdvia/e2e exec playwright install chromium   # once
pnpm --filter @rdvia/e2e e2e                                 # starts `pnpm dev` unless it already runs
```

- Needs Java 21 on the `PATH` (Firestore emulator), like `pnpm dev`.
- `E2E_CHANNEL=chrome` uses the installed Chrome instead of the Playwright Chromium.
- Traces are off. To debug a failure: `pnpm --filter @rdvia/e2e e2e --trace on`, then
  `pnpm --filter @rdvia/e2e exec playwright show-trace <trace.zip>`; `--headed` shows the browser.
- `E2E_BASE_URL` (default `http://127.0.0.1:5173/app/`) and `E2E_HEALTH_URL` only change where the dashboard and the
  health check are looked for. The Firestore emulator (`127.0.0.1:8080`) and the project `demo-rdvia` are fixed: the
  suite always needs a local stack.
- Do not keep a real model key in `services/functions/.secret.local`: it replaces the dev placeholder, so the inbox flow
  would call the real model (costs money, and the thread may not be handed to the team).
