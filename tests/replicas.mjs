import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import * as Y from "yjs";
import { list } from "../apps/realtime/board.mjs";
for (const key of ["DATABASE_URL", "REDIS_URL"])
  assert.equal(new URL(process.env[key]).hostname, "127.0.0.1");
const children = [],
  sockets = [];
function launch(args) {
  const child = spawn(process.execPath, args, {
    env: {
      ...process.env,
      PORT: "0",
      HOST: "127.0.0.1",
      ENABLE_EVAL: "true",
      MULTI_INSTANCE: "true",
      OPENAI_API_KEY: "fixture",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  children.push(child);
  return child;
}
async function apiServer() {
  const child = launch(["apps/api/server.mjs"]);
  const [line] = await Promise.race([
    once(child.stdout, "data"),
    once(child, "exit").then(() => {
      throw Error("startup failed");
    }),
  ]);
  return "http://127.0.0.1:" + line.toString().trim().split(" ").at(-1);
}
async function call(url, token, body, method = body ? "POST" : "GET") {
  const res = await fetch(url, {
    method,
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + token,
    },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 200, url + " " + res.status);
  return res.json();
}
async function until(fn) {
  for (let i = 0; i < 150; i++) {
    if (await fn()) return;
    await pause(80);
  }
  throw Error("timed out: " + String(fn));
}
try {
  const a = await apiServer(),
    b = await apiServer();
  launch(["--import", "./tests/provider-fixture.mjs", "apps/worker/jobs.mjs"]);
  const {
    board_id: board,
    owner_token: owner,
    editor_token: editor,
  } = await call(a + "/api/eval/session", "", {});
  const path = "/api/boards/" + board + "/";
  const docs = [];
  for (const url of [a, b]) {
    const socket = new WebSocket(url.replace("http", "ws") + "/sync"),
      doc = new Y.Doc();
    sockets.push(socket);
    docs.push(doc);
    const undo = new Y.UndoManager(doc.getMap("objects"), {
      trackedOrigins: new Set(["facilitator"]),
      captureTimeout: 0,
    });
    doc.undo = undo;
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.data)
        Y.applyUpdate(doc, Buffer.from(m.data, "base64"), m.kind || "remote");
    };
    await once(socket, "open");
    const ack = once(socket, "message");
    socket.send(JSON.stringify({ token: editor, board }));
    await ack;
  }
  const obj = { type: "sticky", text: "test", x: 1, y: 1, w: 100, h: 100 };
  const rows = await Promise.all(
    Array.from({ length: 105 }, (_, i) =>
      call((i % 2 ? a : b) + path + "objects", i % 2 ? owner : editor, {
        ...obj,
        text: String(i),
      }),
    ),
  );
  await until(() => docs.every((d) => list(d).length === 105));
  for (const d of docs)
    assert.deepEqual(
      list(d)
        .map((o) => o.id)
        .sort(),
      rows.map((r) => r.id).sort(),
    );
  await call(
    a + path + "objects/" + rows[0].id,
    owner,
    { text: "renamed" },
    "PATCH",
  );
  await until(() =>
    docs.every(
      (d) =>
        d.getMap("objects").get(rows[0].id).get("text").toString() ===
        "renamed",
    ),
  );
  for (const mode of ["cluster", "summary", "diagram", "critique"]) {
    const { id } = await call(a + path + "jobs", editor, {
      mode,
      ids: [rows[0].id],
      prompt: "demo",
    });
    await until(async () => {
      const j = await call(b + path + "jobs/" + id, editor);
      assert.ok(!j.status.startsWith("Failed"), j.status);
      return j.status === "Done";
    });
  }
  await until(() => docs.every((d) => list(d).length === 110));
  assert.equal(
    (await call(b + path + "comments", editor))[0].body,
    "Add redundancy",
  );
  const doc = docs[1],
    v = Y.encodeStateVector(doc);
  assert.ok(doc.undo.canUndo());
  doc.undo.undo();
  sockets[1].send(
    JSON.stringify({
      data: Buffer.from(Y.encodeStateAsUpdate(doc, v)).toString("base64"),
    }),
  );
  await until(() => docs.every((d) => list(d).length === 107));
  const cold = await apiServer();
  assert.equal(
    (await call(cold + path + "objects", owner)).objects.length,
    107,
  );
  console.log(
    "Two replicas, 105 concurrent writes, compaction, PATCH, four fixture jobs, cross-instance undo and cold reload passed",
  );
} finally {
  for (const s of sockets) s.close();
  for (const c of children) c.kill();
}
