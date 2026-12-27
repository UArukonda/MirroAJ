# Mirro architecture

Mirro runs a web service that serves the React client, handles HTTP requests and hosts WebSocket connections. Each web instance maintains a local Yjs document for each active board. Browser edits, evaluation requests and facilitator results all change that document.

```mermaid
flowchart LR
  UI[React and Konva] <--> Local[Browser Yjs document]
  Local <--> Cache[(IndexedDB)]
  Local <-->|WebSocket /sync| Server[Express and WebSocket service]
  UI <-->|HTTP /api| Server
  Eval[Evaluation client] -->|HTTP| Server
  Server <--> Room[Board Yjs document]
  Room <-->|Updates and snapshots| DB[(PostgreSQL or SQLite)]
  Server <-->|Accounts and comments| DB
  Server <-->|Jobs and results| Queue[(Redis and BullMQ)]
  Queue <--> Worker[Worker]
  Worker <--> Provider[Model provider]
```

## Data model

The diagram shows logical relationships in [the SQL schema](apps/api/storage.mjs). The application manages these associations. Canvas objects live inside the board document and are addressed by stable IDs.

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : authenticates
    USERS ||--o{ SPACES : owns
    SPACES ||--o{ BOARDS : contains
    USERS ||--o{ MEMBERS : joins
    BOARDS ||--o{ MEMBERS : authorizes
    BOARDS ||--o{ INVITES : issues
    BOARDS ||--o{ UPDATES : persists
    UPDATES ||--o| UPDATE_KINDS : tags
    BOARDS ||--o{ VERSIONS : snapshots
    BOARDS ||--o{ TASKS : tracks
    BOARDS ||--o{ COMMENTS : contains
    COMMENTS o|--o{ COMMENTS : replies
    USERS ||--o{ ALERTS : receives
    BOARDS ||--o{ ALERTS : generates
```

| Identity | Meaning |
| --- | --- |
| `members(board, uid)` | One role per user and board. Workspace ownership controls who can create boards in a space. |
| `updates(board, seq)` | Ordered binary Yjs updates encoded as base64. Optional `update_kinds` rows preserve facilitator origin during replica replay. |
| `versions.id` | A complete board snapshot with a timestamp and a manual or automatic label. Older versions may have no label. |
| `comments.obj`, `alerts.obj` | Object references scoped to a board. A reply also stores its parent comment ID. Restoring the canvas leaves discussions intact. |
| `tasks.id` | Job status visible to any web instance. BullMQ carries the work payload and result. |

For example, a sticky note appears in the evaluation API as follows.

```json
{"id":"note-1","type":"sticky","x":100,"y":80,"w":200,"h":150,"text":"Review cache policy"}
```

The same fields describe rectangles, ellipses, text, frames and connectors. Connectors may also store endpoint object IDs in `from` and `to` and axis directions in `sx` and `sy`. The renderer computes attachment points from current shape bounds.

## Following one edit

1. A user drags a sticky note. [Canvas.tsx](apps/web/src/components/Canvas.tsx) records the final board coordinates when dragging ends. Viewport pan and zoom remain local.
2. [sync.ts](apps/web/src/sync.ts) changes the note's x and y fields in a Yjs transaction. React observes the document and redraws the board. IndexedDB stores local updates under a user and board specific key.
3. The browser sends the update over the authenticated socket. The [server](apps/api/server.mjs) checks write access. [Board validation](apps/realtime/board.mjs) applies updates to a reusable mirror, validates changed objects and discards the mirror if validation fails.
4. The server persists the change and broadcasts it to connected clients. Applying the same Yjs update twice has no additional effect, so the originating client can safely receive its own update.

Cursor coordinates and names travel over the same socket as transient messages. They do not enter version history.

## Concurrent edits and offline recovery

The document contains an `objects` map keyed by stable object IDs. Each value is another Yjs map containing fields such as `type`, `x`, `y`, `w`, `h` and `text`. Yjs is a conflict-free replicated data type (CRDT) library. Replicas converge once they receive the same set of updates.

If Alice moves a note while Bob edits its label offline, the position and text survive because they occupy different keys. New labels are Y.Text sequences. The [draft editor](apps/web/src/text.ts) records a fork at edit start and applies a single changed span at commit. Unchanged prefixes and suffixes keep their character IDs. Concurrent insertions survive and Yjs orders them deterministically. Overlapping replacements may retain both insertions. Older string labels convert on first edit. The API returns strings throughout.

The browser loads IndexedDB before opening the socket. On reconnect, the server sends its full document and a state vector describing the updates it knows about. An editor merges that state and sends the updates missing from the server. A browser offline event closes the socket and stops retries until connectivity returns.

## Persistence and restore

[Storage](apps/api/storage.mjs) uses PostgreSQL when `DATABASE_URL` is set and SQLite otherwise.

| Record | Purpose |
| --- | --- |
| `updates` | Rebuild the current document in sequence order when a board first opens. |
| `versions` | Retain user-visible snapshots independently of update compaction. |
| `comments` and `alerts` | Store threads, mentions and reply notifications outside the canvas document. |

Every hundredth persisted change stores the full Yjs state. The server writes that checkpoint before deleting earlier updates. Subsequent changes append incremental updates.

Owners can restore a version. The server first saves an automatic safety snapshot, then replaces the visible objects in a new transaction. Connected clients receive the restore through normal synchronization. Comments remain separate and continue to reference object IDs.

## Access control

Passwords are hashed with scrypt. The database stores digests of expiring bearer tokens. Share links grant board membership. The server checks membership on board requests and assigns the socket its role during the handshake.

| Role | Additional capabilities |
| --- | --- |
| Viewer | Read the board, comments and versions |
| Commenter | Post comments and replies |
| Editor | Change objects, save versions and run facilitator jobs |
| Owner | Issue invitations and restore versions |

Each role includes the capabilities above it. The [evaluation routes](README.md#evaluation) are enabled with `ENABLE_EVAL=true`. The session creation endpoint provisions accounts without authentication, so use it only in an isolated evaluation environment.

## Facilitator jobs and undo

The server queues a clustering, diagram or summary request. The browser polls for progress. With `REDIS_URL` configured, [the worker](apps/worker/jobs.mjs) consumes BullMQ jobs and converts structured provider responses into object changes. Without Redis the web process runs generation asynchronously.

The server rechecks the requester's permission, validates the result and applies it in one transaction. Each connected editor's undo manager tracks local edits and updates tagged `facilitator`. Manual edits from other people are excluded. Undo produces another synchronized change, so everyone sees the result. Undo stacks belong to each browser session. An editor who opens the board after a job finishes cannot undo that job from a fresh stack.

Three modes create undoable board edits. Design critique writes object comments and alerts instead. The API stores job status in SQL and polls can reach either web instance. A web process waiting for worker results must survive until they are applied. A restart during that interval can leave a timed-out request requiring resubmission.

## Design trade-offs

| Decision | Benefit | Cost or limit |
| --- | --- | --- |
| Yjs maps and shared text | Independent changes to position and content can merge offline. The same update format works for sync and recovery. | Reconnect transfers a full document to the client. Inline text changes are sent on commit, so peers do not see individual keystrokes. |
| API and WebSockets in one process | HTTP and socket edits share validation, authorization and a board document. | Busy boards compete for process resources. Multiple replicas need coordination. |
| PostgreSQL update log and periodic checkpoints | A cold load replays a bounded tail after successful compaction. Version history survives trimming. | Each checkpoint encodes the full document. Writes to a single board are serialized. |
| Redis pub/sub and BullMQ | Presence travels quickly and slow generation runs outside the request cycle. | Pub/sub messages can be missed. SQL replay repairs board state, while transient presence waits for a fresh event. |
| Session-local undo | Editors can undo their own changes without reversing unrelated manual edits from peers. | Reloading clears the undo stack. Restoring a saved version is a separate board-wide operation. |
| Viewport filtering | Fewer off-screen shapes consume drawing time. | Zooming far out can bring most objects back into view. |

## Deployment and scaling limits

Only the web service needs a public domain. See the [deployment runbook](DEPLOYMENT.md).

The [cluster coordinator](apps/realtime/cluster.mjs) maintains a queue per board. With MULTI_INSTANCE enabled, each writer also obtains a PostgreSQL session advisory lock for that board and replays missing rows before assigning the next sequence. Redis pub/sub distributes update notifications, comments and presence. Durable updates come from SQL. Every ten seconds an active room checks for missed writes. A lagging replica can recover from the latest compacted state, although a missed facilitator transaction folded into a checkpoint may no longer be individually undoable there.

The renderer filters objects outside a padded viewport, keeps selected objects mounted and reuses the object layer during cursor updates. Attached connectors calculate endpoints from shape boundaries. Frames move fully enclosed objects on drag completion. The export module builds vector SVG from the full collection and renders it into a single raster PDF page. Large exports are scaled to a maximum side of 5,000 pixels.

[Regression tests](tests/board.test.mjs) exercise ten accounts and local restart recovery. [Replica tests](tests/replicas.mjs) exercise shared persistence, queue delivery and undo with provider fixtures. [Browser checks](tests/browser/board.spec.ts) cover six browser processes and a separate 2,000-object board.
