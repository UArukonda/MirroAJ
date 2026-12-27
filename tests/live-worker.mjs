// Run only on a test deployment. Creates a disposable evaluation session.
import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import assert from "node:assert/strict";
const origin = new URL(process.env.MIRRO_URL);
assert.equal(origin.protocol, "https:");
let token, socket, peer;
async function api(path, body) {
  const response = await fetch(new URL("/api/" + path, origin), {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, 200, path + " returned " + response.status);
  return response.json();
}
async function waitFor(check, attempts = 40) {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return;
    await pause(250);
  }
  throw Error("Timed out waiting for server");
}
try {
  const session = await api("eval/session", {});
  token = session.owner_token;
  const board = session.board_id;
  const base = "boards/" + board + "/";
  console.log("Disposable account and board ready");
  const doc = new Y.Doc(),
    objects = doc.getMap("objects");
  const undo = new Y.UndoManager(objects, {
    trackedOrigins: new Set(["facilitator"]),
    captureTimeout: 0,
  });
  socket = new WebSocket("wss://" + origin.host + "/sync");
  let connected = false,
    echo = 0;
  socket.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.data) {
      Y.applyUpdate(doc, Buffer.from(m.data, "base64"), m.kind || "remote");
      echo++;
    }
    if (m.vector) connected = true;
  };
  await once(socket, "open", { signal: AbortSignal.timeout(12000) });
  socket.send(JSON.stringify({ token, board }));
  await waitFor(() => connected);
  const vector = Y.encodeStateVector(doc);
  const ids = [
    "Cache short URL redirects",
    "Store short URL mappings",
    "Monitor database latency",
  ].map((text, i) => {
    const id = randomUUID();
    objects.set(
      id,
      new Y.Map(
        Object.entries({
          id,
          type: "sticky",
          text,
          x: i * 210,
          y: 50,
          w: 200,
          h: 150,
        }),
      ),
    );
    return id;
  });
  socket.send(
    JSON.stringify({
      data: Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString("base64"),
    }),
  );
  await waitFor(() => echo > 1);
  console.log("Live WebSocket confirmed three synthetic notes");
  if (process.argv.includes("--provider")) {
    const replica = new Y.Doc(),
      remote = replica.getMap("objects");
    peer = new WebSocket("wss://" + origin.host + "/sync");
    peer.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.data) Y.applyUpdate(replica, Buffer.from(m.data, "base64"));
    };
    await once(peer, "open", { signal: AbortSignal.timeout(12000) });
    peer.send(JSON.stringify({ token: session.editor_token, board }));
    await waitFor(() => remote.size === 3);
    async function syncUndo(action, expected) {
      const state = Y.encodeStateVector(doc);
      assert.ok(undo[action]());
      assert.deepEqual(objects.toJSON(), expected);
      socket.send(
        JSON.stringify({
          data: Buffer.from(Y.encodeStateAsUpdate(doc, state)).toString(
            "base64",
          ),
        }),
      );
      await waitFor(() => remote.size === objects.size);
      assert.deepEqual(remote.toJSON(), expected);
    }
    for (const mode of ["cluster", "diagram", "summary", "critique"]) {
      if (process.argv.includes("--core") && mode === "critique") continue;
      if (process.argv.includes("--skip-cluster") && mode === "cluster")
        continue;
      const before = objects.toJSON(),
        depth = undo.undoStack.length;
      const job = await api(base + "jobs", {
        mode,
        ids,
        prompt:
          mode === "diagram"
            ? "Draw a URL shortener with a cache and database"
            : "",
        x: 50,
        y: 500,
      }).catch((e) => {
        if (mode === "critique" && e.message.includes("returned 400")) {
          console.log("Critique rejected HTTP 400");
          return null;
        }
        throw e;
      });
      if (!job) break;
      let status = "";
      await waitFor(async () => {
        const next = (await api(base + "jobs/" + job.id)).status;
        if (next !== status) console.log(mode, next);
        status = next;
        if (status.startsWith("Failed")) return true;
        if (status === "Done") return true;
        await pause(1250);
        return false;
      }, 85);
      if (status.startsWith("Failed")) {
        process.exitCode = 1;
        continue;
      }
      if (mode === "critique") {
        const comments = await api(base + "comments");
        assert.ok(comments.length);
        console.log("Comments", comments.length);
        continue;
      }
      await waitFor(
        () => undo.undoStack.length > depth && remote.size === objects.size,
      );
      const after = objects.toJSON();
      assert.deepEqual(remote.toJSON(), after);
      const added = Object.values(after).filter((o) => !before[o.id]);
      console.log(
        mode,
        added.map((o) => [o.type, o.text.slice(0, 700)]),
      );
      assert.ok(
        added.some(
          (o) =>
            o.type ===
              { cluster: "text", diagram: "rect", summary: "sticky" }[mode] &&
            o.text,
        ),
      );
      if (mode === "diagram")
        assert.ok(added.some((o) => o.type === "connector"));
      await syncUndo("undo", before);
      await syncUndo("redo", after);
      console.log(mode, "peer sync, undo and redo passed");
    }
  }
} finally {
  peer?.close();
  socket?.close();
  if (token) await api("logout", {}).catch(() => {});
}
