# Mirro

[Open Mirro](https://mirroaj-production.up.railway.app) · [Test logins](#test-logins) · [Feature status](#feature-status) · [AI usage log](#ai-usage-log)

Mirro is a shared whiteboard for brainstorming, retrospectives and system design. Teams can edit offline, reconnect and turn a collection of notes into labelled themes, diagrams and action items.

See [Architecture](ARCHITECTURE.md) for the system diagram, synchronization protocol, persistence and undo behavior.

## Test logins

For a quick tour, open [Create account](https://mirroaj-production.up.railway.app/?auth=signup). Choose a unique username and a password of at least eight characters. Registration creates a workspace and a board you own. Use **Share** to invite other accounts.

For a role-by-role test, run the following from any terminal with Node 26. It creates a fresh evaluation board and prints four private sign-in links. No shared passwords are required. For local testing, replace the origin with `http://127.0.0.1:3000` and enable the evaluation flag first.

```sh
node --input-type=module <<'JS'
const origin = "https://mirroaj-production.up.railway.app"
const response = await fetch(origin + "/api/eval/session", { method: "POST" })
if (!response.ok) throw new Error("Session creation failed with HTTP " + response.status)
const session = await response.json()
for (const role of ["owner", "editor", "commenter", "viewer"]) {
  const token = session[role + "_token"]
  console.log(role, origin + "/boards/" + session.board_id + "#token=" + token)
}
JS
```

Open each link in a separate browser profile. Tabs in one profile share login storage. Treat the links as credentials and keep them out of screenshots and commits. Sessions expire after seven days or on logout.

| Login | Check on the same board |
| --- | --- |
| Owner | Invite a collaborator, manage access and restore a version. |
| Editor | Create a sticky note, edit it and undo the change. |
| Commenter | Reply to a note's thread. Object editing should be unavailable. |
| Viewer | Watch the editor's changes. Posting and editing should be unavailable. |

## Local setup

From the repository root with Node 26 and pnpm 12.30.1, run

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open http://127.0.0.1:3000 and create an account. The first board is created automatically. Local storage uses mirro.sqlite. For frontend development run `pnpm --filter @mirro/web dev` in another terminal while the API runs. Use `pnpm test` for the automated checks.

Choose a tool to add a shape at the viewport center. Drag blank space to pan and scroll to zoom. Double-click to edit text. Shift-click to select multiple objects. Delete or Backspace removes selected items. Use Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z for undo and redo. History saves explicit versions. Restoring creates a safety version first. Comments support @username mentions. Owners can copy invitation links. Recipients sign in or register before joining.

### Environment variables

Start with [`.env.example`](.env.example). The default local canvas works without external services. If needed, copy the template to an untracked `.env` at the repository root and restart the affected services.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection for the web service. Omit for local SQLite. |
| `POSTGRES_PASSWORD` | Password for the PostgreSQL container in Docker Compose. |
| `REDIS_URL` | Shared Redis connection for the web service and worker. Start the worker with `pnpm worker` when set. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Set on the worker, or the web service when running without Redis. The default model is `gpt-4o-mini`. |
| `ENABLE_EVAL` | Set to `true` on the evaluation web service to expose the four test hooks. |
| `MULTI_INSTANCE` | Set to `true` on every web replica before scaling. Requires PostgreSQL and Redis. |
| `HOST`, `PORT` | Local defaults are `127.0.0.1` and `3000`. The Docker image binds to `0.0.0.0`. |

## Deployment

Copy .env.example to .env. Supply a random URL-safe POSTGRES_PASSWORD and the provider key. Run `docker compose up --build -d` on a host with Docker Compose. Place a TLS reverse proxy in front of 127.0.0.1:3000 with WebSocket upgrades enabled for /sync. Check /api/health. Keep the database and queue volumes. Start with one web replica. Follow the [deployment runbook](DEPLOYMENT.md) before enabling multiple writers.

Alternatively set DATABASE_URL and REDIS_URL in the process environment and run `pnpm start` and `pnpm worker` from the root. Without Redis the generator runs asynchronously in the web process. Without the provider key, generation jobs fail. The facilitator sends board text and IDs to the configured provider. Use test content for evaluation.

## Evaluation

Set ENABLE_EVAL=true and restart the server in an isolated evaluation environment. Disable this flag afterwards because session provisioning is public. POST /api/eval/session returns board_id and owner_token, editor_token, commenter_token and viewer_token. Use Authorization: Bearer <token> for object requests.

- GET /api/boards/{board_id}/objects returns an objects array.
- POST /api/boards/{board_id}/objects accepts type, x, y, w, h and text and returns an id.
- PATCH /api/boards/{board_id}/objects/{id} changes supplied fields.

For disposable evaluation sessions open /boards/{board_id}#token={token} in separate profiles. The client removes the fragment after reading it. Keep tokens private. Test six browsers editing different objects concurrently, disconnect one, reconnect and compare final states. Measure from navigation to a painted board with 2,000 objects. The automated hydration timing excludes network and drawing.

## Feature status

| Area | Implementation and evidence |
| --- | --- |
| M1 · Access | Accounts, workspaces, boards, role checks, invitation revocation and member management. Automated role checks passed. |
| M2 · Canvas | Pan, zoom, six object types, inline text, selection, transforms and per-session undo/redo. Attached connectors follow shapes. |
| M3 · Collaboration | Yjs, WebSockets, live cursors and IndexedDB. Six local Chrome processes converged on 11 unique additions after an offline interval. A separate socket test used ten editor accounts. |
| M4 · History and performance | Incremental updates, compaction, manual versions and restore with an automatic backup. Local restart and restore tests passed. See measurements below. |
| M5 · Comments | Object threads, replies, mentions and dismissible notifications. The dashboard refreshes notifications every 15 seconds while visible. |
| M6 · Facilitation | Clustering, diagrams and summaries completed on Railway with two-client sync, undo and redo on the tested release. Diagram relevance and action-item specificity varied. |
| Exports and templates | Local Chrome tests downloaded PNG, SVG and PDF. Retro and journey templates include starter prompts. |
| Voice input | Consent and note creation tested with synthetic audio and a simulated transcript. Real microphone recognition still needs a compatible browser check. |
| Design critique | Object comments verified with a provider fixture. Live provider verification pending. |
| Multi-instance sync | Two local web instances shared PostgreSQL and Redis across 105 concurrent writes. Hosted two-replica verification pending. |

### Performance measurements

The local [browser test](tests/browser/board.spec.ts) seeded 2,000 notes and opened the board in headless Chrome at 1280 × 800. One run measured **247 ms** from navigation through two animation frames after the object count appeared. Panning averaged **60 fps** over 50 frame intervals, with a 95th percentile interval of 16.7 ms. These figures exclude board seeding. Hosted latency and device performance may differ.

## AI usage log

| Stage | How AI was used | How the result was checked |
| --- | --- | --- |
| Learning and prototyping | A coding assistant explained React state, Konva coordinates, selection and resizing. The developer implemented and tried the early canvas interactions. | Manual checks covered independent notes, pan, zoom, editing and resizing. |
| Implementation | The assistant generated and edited substantial portions of the client, API, sync layer, worker, tests, deployment configuration and documentation. | TypeScript builds, regression tests, browser tests and isolated PostgreSQL and Redis runs checked the main workflows. |
| Debugging and evaluation | The assistant helped diagnose worker timeouts, test role restrictions and measure collaboration and rendering. | Live tests used disposable boards and synthetic notes. The feature table distinguishes live results from fixtures. |
| Product runtime | The facilitator sends prompts and relevant board data to OpenAI for clustering, diagram generation, summaries and critique. | The server validates generated board edits. Review generated content before relying on it. Provider requests may incur charges. |

## Board tools

- Drag a connector endpoint onto a shape to attach it. Drag the connector body to detach it. Move a frame to carry enclosed objects.
- Export a viewport PNG, full-board SVG or single-page PDF. Choose the retro or journey template for starter prompts.
- Use the microphone in a compatible browser to dictate a sticky note. Grant microphone permission only when ready. Speech processing may use the browser vendor’s service.
- Use Share to create or revoke links and manage member roles. Revoking a link leaves existing members in place.
- Use Facilitate for selected-note clustering, diagrams, summaries or object-level design critique. Generation sends object text and layout data to the configured provider.

## Verification

Run `pnpm test` for the non-browser suite. Run `pnpm test:cluster` with PostgreSQL utilities and Redis installed locally for temporary loopback instances. It uses synthetic provider responses and stops the processes on exit. See [DEPLOYMENT.md](DEPLOYMENT.md) for browser and Railway checks. The checks workflow is defined in [GitHub Actions](.github/workflows/checks.yml).
