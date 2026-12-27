# Railway verification

These instructions apply after publishing this revision. All commands run from the repository root. Keep credentials in service variables.

## Configure

1. Back up the database. Keep one web replica for the first rollout. Deploy the worker and web service from the same revision. Avoid mixed versions while updating the queue protocol.
2. Use the root Dockerfile for both services. The web process runs `pnpm start`. Set its `DATABASE_URL` to the private PostgreSQL connection, `REDIS_URL` to the private Redis connection, `HOST=0.0.0.0`, `MULTI_INSTANCE=false` and `ENABLE_EVAL=false`. The web process creates missing tables on startup. A missing database URL selects local SQLite, which is unsuitable for ephemeral containers.
3. Override the worker command with `pnpm worker`. Set the same `REDIS_URL`, the provider key `OPENAI_API_KEY` and optionally `OPENAI_MODEL`. Keep Redis private and use a dedicated queue instance with no eviction. Expose only the web service on its assigned port. Use HTTPS and support WebSocket upgrades at /sync.
4. Confirm that signing in, creating a board and opening it as a second user work. Restart the web service and confirm the board still loads.

## Check a deployment

Run the read-only health check first. Replace the URL with the web service's domain.

```sh
export MIRRO_URL=https://your-service.up.railway.app
node tests/deployment.mjs
```

Health verifies HTTP reachability only. Enable `ENABLE_EVAL=true` on a dedicated evaluation deployment with isolated storage. This exposes session provisioning without authentication. Leave it enabled during grading, then disable it. The following command provisions a board and accounts and writes a test object. It leaves those records in the evaluation database.

```sh
node tests/deployment.mjs --create-test-board
```

The following optional command also sends synthetic test content to the configured provider for four jobs, incurs usage costs and creates additional evaluation data. Only run it with approval for those costs.

```sh
node tests/deployment.mjs --create-test-board --provider
```

## Two web instances

Use a direct PostgreSQL connection that supports session advisory locks. Transaction-pooling proxies are incompatible. Configure every web replica with the same database and Redis instance. First set `MULTI_INSTANCE=true` on the single replica, deploy, then scale to two. Never overlap an unlocked writer with clustered writers. Use a dedicated Redis instance per environment.

Open a board on both instances using separate browser profiles. Confirm remote cursors, writes, comments and worker output. Undo a generated diagram and check both views. Stop one replica, reconnect and verify the board still matches. To roll back, first reduce to one replica, then disable cluster mode.

## Browser acceptance

From the repository root, install Chromium for Playwright once and run the local suite after building. The runner uses an isolated in-memory server on port 4391. It never uses Railway credentials.

```sh
pnpm exec playwright install chromium
pnpm build
pnpm test:browser
```

- The concurrency test uses six independent Chromium processes with different editor accounts. It checks offline isolation and reconnection.
- The timing test seeds 2,000 notes and checks elapsed navigation time after the count appears and two animation frames pass. This is a local rendering proxy. Repeat on the deployed host with browser performance tools and measure visible paint and frame times during panning.
- On a shared test board, drag both arrow endpoints onto shapes, move the shapes, resize a frame and move its contents. Check SVG and PDF downloads, inline text editing and simultaneous changes to one label.
- Select sticky notes and run clustering. Generate a diagram, check its connected nodes, request a summary, and verify undo in a second connected editor. Critique should leave comments on relevant objects.
- With consent, use the microphone tool in a speech-recognition-capable browser. Verify cancel and retry. Browser speech recognition may use an external service.
- Confirm viewer and commenter permissions, role changes, link revocation, mentions, notification dismissal, version restoration and the automatic backup.
