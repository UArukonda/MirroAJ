# Mirro

A shared canvas for brainstorming, retrospectives and diagrams.

See [Architecture](ARCHITECTURE.md) for the system diagram, synchronization protocol, persistence and undo behavior.

## Local setup

From the repository root with Node 26 and pnpm 12.30.1, run

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open http://127.0.0.1:3000 and create an account. The first board is created automatically. Local storage uses mirro.sqlite. For frontend development run `pnpm --filter @mirro/web dev` in another terminal while the API runs. Use `pnpm test` for the automated checks.

Choose a tool to add a shape at the viewport center. Drag blank space to pan and scroll to zoom. Double-click to edit text. Shift-click to select multiple objects. Delete or Backspace removes selected items. Use Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z for undo and redo. History saves explicit versions. Restoring creates a safety version first. Comments support @username mentions. Owners can copy invitation links. Recipients sign in or register before joining.

## Deployment

Copy .env.example to .env. Supply a random URL-safe POSTGRES_PASSWORD and the provider key. Run `docker compose up --build -d` on a host with Docker Compose. Place a TLS reverse proxy in front of 127.0.0.1:3000 with WebSocket upgrades enabled for /sync. Check /api/health. Keep the database and queue volumes. Start with one web replica. Follow the [deployment runbook](DEPLOYMENT.md) before enabling multiple writers.

Alternatively set DATABASE_URL and REDIS_URL in the process environment and run `pnpm start` and `pnpm worker` from the root. Without Redis the generator runs asynchronously in the web process. Without the provider key, generation jobs fail. The facilitator sends board text and IDs to the configured provider. Use test content for evaluation.

## Evaluation

Set ENABLE_EVAL=true and restart the server in an isolated evaluation environment. Disable this flag afterwards because session provisioning is public. POST /api/eval/session returns board_id and owner_token, editor_token, commenter_token and viewer_token. Use Authorization: Bearer <token> for object requests.

- GET /api/boards/{board_id}/objects returns an objects array.
- POST /api/boards/{board_id}/objects accepts type, x, y, w, h and text and returns an id.
- PATCH /api/boards/{board_id}/objects/{id} changes supplied fields.

For disposable evaluation sessions open /boards/{board_id}#token={token} in separate profiles. The client removes the fragment after reading it. Keep tokens private. Test six browsers editing different objects concurrently, disconnect one, reconnect and compare final states. Measure from navigation to a painted board with 2,000 objects. The automated hydration timing excludes network and drawing.

## Technical walkthrough

Each board has one Yjs document. Its objects map holds a nested map per object. Concurrent writes to different keys survive. Concurrent writes to the same field resolve deterministically using Yjs ordering. New labels use Y.Text. Inline edits merge on commit. IndexedDB stores local updates. Reconnecting clients apply the server state and return differences against its state vector. Presence is transient.

HTTP and socket handlers check membership and serialize changes before broadcasting. Every hundredth persisted update contains the complete state. Earlier rows are deleted after that write succeeds. Startup replays retained rows in sequence. Restoring a version replaces visible objects in a new transaction, preserving document identity.

The worker returns proposed edits. The server validates them, checks the requester’s role again and applies them together. Each connected editor tracks local changes and the facilitator origin in a Yjs UndoManager. Other users’ manual updates are excluded. Undo produces a synchronized change. Undo stacks are session-local and cannot recover actions from before reconnecting to a fresh page.

Before a public production rollout, review shared rate limits, operational monitoring and interrupted job recovery. Validate hosted persistence, worker recovery and browser performance under realistic load.


## Board tools

- Drag a connector endpoint onto a shape to attach it. Drag the connector body to detach it. Move a frame to carry enclosed objects.
- Export a viewport PNG, full-board SVG or single-page PDF. Choose the retro or journey template for starter prompts.
- Use the microphone in a compatible browser to dictate a sticky note. Grant microphone permission only when ready. Speech processing may use the browser vendor’s service.
- Use Share to create or revoke links and manage member roles. Revoking a link leaves existing members in place.
- Use Facilitate for selected-note clustering, diagrams, summaries or object-level design critique. Generation sends object text and layout data to the configured provider.

## Verification

Run `pnpm test` for the non-browser suite. Run `pnpm test:cluster` with PostgreSQL utilities and Redis installed locally for temporary loopback instances. It uses synthetic provider responses and stops the processes on exit. See [DEPLOYMENT.md](DEPLOYMENT.md) for browser and Railway checks. The checks workflow is defined in [GitHub Actions](.github/workflows/checks.yml).
