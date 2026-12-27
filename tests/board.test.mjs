import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import * as Y from "yjs";
import { put, apply, list } from "../apps/realtime/board.mjs";
const obj = { type: "sticky", text: "hello", x: 1, y: 2, w: 100, h: 100 };
test("offline field edits converge and undo preserves peer changes", () => {
  const a = new Y.Doc(),
    b = new Y.Doc(),
    key = put(a, obj);
  apply(b, Y.encodeStateAsUpdate(a));
  const undo = new Y.UndoManager(a.getMap("objects"));
  a.getMap("objects").get(key).set("text", "new");
  b.getMap("objects").get(key).set("x", 12);
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b), "peer");
  apply(b, Y.encodeStateAsUpdate(a));
  assert.deepEqual(list(a), list(b));
  undo.undo();
  assert.deepEqual(list(a), [{ ...obj, id: key, x: 12 }]);
});
test("2000 objects encode and hydrate", () => {
  const a = new Y.Doc(),
    b = new Y.Doc();
  a.transact(() => {
    for (let i = 0; i < 2000; i++) put(a, obj);
  });
  const start = performance.now();
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  assert.equal(list(b).length, 2000);
  console.log(
    "local encode + decode + materialize ms",
    performance.now() - start,
  );
});
test(
  "HTTP, sockets, roles, history and restart",
  { timeout: 30000 },
  async (t) => {
    let server, url;
    const file = mkdtempSync(tmpdir() + "/mirro-") + "/test.sqlite";
    async function start() {
      server = spawn(process.execPath, ["apps/api/server.mjs"], {
        env: {
          ...process.env,
          OPENAI_API_KEY: "",
          DATABASE_URL: "",
          REDIS_URL: "",
          MULTI_INSTANCE: "false",
          HOST: "127.0.0.1",
          ENABLE_EVAL: "true",
          PORT: "0",
          DB_FILE: file,
        },
        stdio: ["ignore", "pipe", "inherit"],
      });
      const [data] = await Promise.race([
        once(server.stdout, "data"),
        once(server, "exit").then(() => {
          throw Error("server stopped");
        }),
      ]);
      url = "http://127.0.0.1:" + String(data).trim().split(" ").pop();
    }
    t.after(() => server.kill());
    await start();
    async function req(
      path,
      token,
      body,
      code = 200,
      method = body ? "POST" : "GET",
    ) {
      const r = await fetch(url + "/api/" + path, {
        method,
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      assert.equal(r.status, code, path);
      return r.json();
    }
    const credentials = { name: "TestUser", password: crypto.randomUUID() };
    const registered = await req("auth", "", {
      ...credentials,
      register: true,
    });
    assert.equal((await req("me", registered.token)).boards.length, 1);
    await req("logout", registered.token, {});
    await req("me", registered.token, undefined, 401);
    const login = await req("auth", "", credentials);
    assert.equal((await req("me", login.token)).name, credentials.name);
    const {
      board_id,
      owner_token: o,
      viewer_token: v,
      editor_token: e,
      commenter_token: c,
    } = await req("eval/session", "", {});
    const base = "boards/" + board_id + "/",
      p = base + "objects";
    for (const token of [c, v]) await req(p, token, obj, 403);
    const { id } = await req(p, o, obj);
    await req(base + "comments", v, { obj: id, body: "test" }, 403);
    await req(base + "comments", c, { obj: id, body: "test" });
    const owner = (await req("me", o)).name;
    await req(base + "comments", c, { obj: id, body: "@" + owner + " review" });
    const [alert] = (await req("me", o)).alerts;
    await req("alerts/" + alert.id + "/dismiss", o, {});
    assert.equal((await req("me", o)).alerts.length, 0);
    await req(base + "share", e, { role: "editor" }, 403);
    await req(p + "/" + id, c, { x: 5 }, 403, "PATCH");
    await req(base + "versions", e, {});
    const [version] = await req(base + "versions", v);
    await req(p + "/" + id, e, { x: 35 }, 200, "PATCH");
    await req(base + "restore", o, { id: version.id });
    assert.equal(version.kind, "manual");
    const history = await req(base + "versions", v);
    assert.ok(history.some((entry) => entry.kind === "automatic"));
    assert.equal((await req(p, v)).objects[0].x, 1);
    const { code } = await req(base + "share", o, { role: "editor" });
    const editors = await Promise.all(
      Array.from({ length: 10 }, async (_, i) => {
        const { token } = await req("auth", "", {
          name: "member" + i,
          password: crypto.randomUUID(),
          register: true,
        });
        await req("join", token, { id: code });
        return token;
      }),
    );
    const membership = await req(base + "access", o);
    assert.equal(membership.members.length, 14);
    await req(base + "access", e, undefined, 403);
    await req(base + "revoke", o, { id: code });
    await req("join", login.token, { id: code }, 404);
    const member = membership.members.find((m) => m.name === "member0");
    await req(base + "member", o, { id: member.id, role: "viewer" });
    await req(p, editors[0], obj, 403);
    await req(base + "member", o, { id: member.id, role: "editor" });
    const clients = await Promise.all(
      Array.from({ length: 10 }, async (_, i) => {
        const socket = new WebSocket(url.replace("http", "ws") + "/sync");
        const doc = new Y.Doc();
        const received = once(socket, "message");
        socket.onmessage = ({ data }) => {
          const m = JSON.parse(data);
          if (m.data) Y.applyUpdate(doc, Buffer.from(m.data, "base64"));
        };
        await once(socket, "open");
        socket.send(JSON.stringify({ token: editors[i], board: board_id }));
        await received;
        return { socket, doc };
      }),
    );
    for (const { doc, socket } of clients) {
      const vector = Y.encodeStateVector(doc);
      put(doc, obj);
      socket.send(
        JSON.stringify({
          data: Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString(
            "base64",
          ),
        }),
      );
    }
    await Promise.all(
      Array.from({ length: 100 }, (_, i) => req(p, editors[i % 10], obj)),
    );
    for (
      let i = 0;
      i < 100 && clients.some((c) => list(c.doc).length !== 111);
      i++
    )
      await new Promise((resolve) => setTimeout(resolve, 20));
    const expected = (await req(p, v)).objects.map((o) => o.id).sort();
    for (const { socket, doc } of clients) {
      socket.close();
      assert.equal(list(doc).length, 111);
      assert.deepEqual(
        list(doc)
          .map((o) => o.id)
          .sort(),
        expected,
      );
    }
    server.kill();
    await once(server, "exit");
    await start();
    assert.equal((await req(p, v)).objects.length, 111);
    const large = await req("eval/session", "", {});
    const objects = "boards/" + large.board_id + "/objects";
    for (let i = 0; i < 2000; i += 25)
      await Promise.all(
        Array.from({ length: 25 }, (_, j) =>
          req(objects, large.editor_token, { ...obj, x: i + j }),
        ),
      );
    server.kill();
    await once(server, "exit");
    await start();
    const started = performance.now();
    const result = await req(objects, large.viewer_token);
    assert.equal(result.objects.length, 2000);
    console.log("Cold local SQLite API load ms", performance.now() - started);
  },
);
