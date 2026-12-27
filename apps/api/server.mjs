import express from "express";
import { createServer } from "node:http";
import { scrypt, randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import * as Y from "yjs";
import { WebSocketServer } from "ws";
import { sql, one } from "./storage.mjs";
import { check, id, put, validate, list, apply } from "../realtime/board.mjs";
import { run } from "../worker/jobs.mjs";
const app = express(),
  server = createServer(app),
  rooms = new Map();
const digest = (s) => createHash("sha256").update(s).digest("hex");
const encode = (b) => Buffer.from(b).toString("base64"),
  decode = (s) => new Uint8Array(Buffer.from(s, "base64"));
const secret = () => randomBytes(32).toString("hex");
const roles = ["viewer", "commenter", "editor", "owner"];
let tail = Promise.resolve();
function serial(fn) {
  const result = tail.then(fn);
  tail = result.catch(() => {});
  return result;
}
async function session(uid) {
  const token = secret();
  await sql(
    "insert into sessions values(?,?,?)",
    digest(token),
    uid,
    Date.now() + 604800000,
  );
  return token;
}
async function auth(token) {
  const u = await one(
    "select users.id,name from users join sessions on users.id=uid where token=? and expires>?",
    digest(token || ""),
    Date.now(),
  );
  check(u, 401);
  return u;
}
async function create(owner, title, space) {
  if (!space) {
    space = id();
    await sql("insert into spaces values(?,?,?)", space, "My workspace", owner);
  }
  check(
    await one("select 1 from spaces where id=? and owner=?", space, owner),
    403,
  );
  const board = id();
  await sql("insert into boards values(?,?,?)", board, title, space);
  await sql("insert into members values(?,?,?)", board, owner, "owner");
  return board;
}
async function access(board, u, min = 0) {
  const m = await one(
    "select role from members where board=? and uid=?",
    board,
    u.id,
  );
  check(m && roles.indexOf(m.role) >= min, 403);
  return m.role;
}
async function room(board) {
  if (!rooms.has(board)) {
    const doc = new Y.Doc(),
      clients = new Set();
    let seq = 0;
    for (const row of await sql(
      "select * from updates where board=? order by seq",
      board,
    )) {
      Y.applyUpdate(doc, decode(row.data));
      seq = Number(row.seq);
    }
    const send = (msg, except) => {
      for (const c of clients)
        if (c !== except && c.readyState === 1) c.send(JSON.stringify(msg));
    };
    async function change(fn, kind = "remote") {
      const parts = [];
      const capture = (d) => parts.push(d);
      doc.on("update", capture);
      try {
        fn(doc);
      } finally {
        doc.off("update", capture);
      }
      if (!parts.length) return;
      const data = encode(Y.mergeUpdates(parts));
      const compact = ++seq % 100 === 0;
      try {
        await sql(
          "insert into updates values(?,?,?)",
          board,
          seq,
          compact ? encode(Y.encodeStateAsUpdate(doc)) : data,
        );
      } catch (e) {
        rooms.delete(board);
        for (const c of clients) c.close();
        throw e;
      }
      send({ data, kind });
      if (compact)
        await sql("delete from updates where board=? and seq<?", board, seq);
    }
    rooms.set(board, { doc, send, clients, change });
  }
  return rooms.get(board);
}
app.use(express.json({ limit: "2mb" }));
app.get("/api/health", (q, r) => r.json({ ok: true }));
app.post("/api/auth", async ({ body: b }, r) => {
  check(
    /^[a-zA-Z0-9_]{2,32}$/.test(b.name) &&
      typeof b.password === "string" &&
      b.password.length >= 8 &&
      b.password.length <= 256,
  );
  const user = await one("select * from users where name=?", b.name);
  const uid = user?.id || id(),
    hash = await promisify(scrypt)(b.password, uid, 64);
  if (b.register) {
    check(!user, 409);
    await sql("insert into users values(?,?,?)", uid, b.name, encode(hash));
    await create(uid, "Untitled board");
  } else check(user?.hash && timingSafeEqual(hash, decode(user.hash)), 401);
  r.json({ token: await session(uid) });
});
if (process.env.ENABLE_EVAL === "true")
  app.post("/api/eval/session", async (q, r) => {
    const out = {};
    for (const role of [...roles].reverse()) {
      const uid = id();
      await sql(
        "insert into users values(?,?,?)",
        uid,
        role + "_" + uid.slice(0, 8),
        null,
      );
      if (role === "owner") out.board_id = await create(uid, "Evaluation");
      else
        await sql("insert into members values(?,?,?)", out.board_id, uid, role);
      out[role + "_token"] = await session(uid);
    }
    r.json(out);
  });
app.use("/api", async (q, r, next) => {
  q.token = q.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  q.user = await auth(q.token);
  next();
});
app.post("/api/logout", async (q, r) => {
  await sql("delete from sessions where token=?", digest(q.token));
  for (const a of rooms.values())
    for (const c of a.clients) if (c.token === q.token) c.close();
  r.json({});
});
app.get("/api/me", async ({ user: u }, r) =>
  r.json({
    ...u,
    boards: await sql(
      "select b.*,m.role,s.title as workspace from boards b join members m on m.board=b.id join spaces s on s.id=b.space where uid=? order by b.title",
      u.id,
    ),
    spaces: await sql("select * from spaces where owner=?", u.id),
    alerts: await sql("select * from alerts where uid=?", u.id),
  }),
);
app.post("/api/spaces", async ({ body: b, user: u }, r) => {
  const space = id();
  await sql("insert into spaces values(?,?,?)", space, b.title, u.id);
  r.json({ space });
});
app.post("/api/boards", async ({ body: b, user: u }, r) =>
  r.json({ board: await create(u.id, b.title, b.space) }),
);
app.post("/api/join", async ({ body: b, user: u }, r) => {
  const link = await one("select * from invites where id=?", b.id);
  check(link, 404);
  const m = await one(
    "select role from members where uid=? and board=?",
    u.id,
    link.board,
  );
  if (!m || roles.indexOf(m.role) < roles.indexOf(link.role))
    await sql(
      "insert into members values(?,?,?) on conflict(board,uid) do update set role=excluded.role",
      link.board,
      u.id,
      link.role,
    );
  r.json({ board: link.board });
});
function route(method, path, min, fn) {
  app[method]("/api/boards/:board/" + path, async (q, r) => {
    const { board, id: key } = q.params;
    const result = await serial(async () => {
      await access(board, q.user, min);
      return fn(await room(board), q.body || {}, board, q.user, key);
    });
    r.json(result || {});
  });
}
route("post", "share", 3, async (a, b, board) => {
  check(roles.slice(0, 3).includes(b.role));
  const code = secret();
  await sql("insert into invites values(?,?,?)", code, board, b.role);
  return { code };
});
if (process.env.ENABLE_EVAL === "true") {
  route("get", "objects", 0, (a) => ({ objects: list(a.doc) }));
  route("post", "objects", 2, async (a, b) => {
    const key = id();
    await a.change((d) => put(d, b, key));
    return { id: key };
  });
  route("patch", "objects/:id", 2, async (a, b, board, u, key) => {
    const obj = a.doc.getMap("objects").get(key);
    check(obj, 404);
    check(!("id" in b));
    validate({ ...obj.toJSON(), ...b });
    await a.change((d) =>
      d.transact(() => Object.entries(b).forEach(([k, v]) => obj.set(k, v))),
    );
  });
}
route("get", "versions", 0, (a, b, board) =>
  sql(
    "select id,stamp,kind from versions where board=? order by stamp desc",
    board,
  ),
);
async function snapshot(a, board, kind) {
  await sql(
    "insert into versions(id,board,stamp,data,kind) values(?,?,?,?,?)",
    id(),
    board,
    Date.now(),
    encode(Y.encodeStateAsUpdate(a.doc)),
    kind,
  );
}
route("post", "versions", 2, (a, b, board) => snapshot(a, board, "manual"));
route("post", "restore", 3, async (a, b, board) => {
  const row = await one(
    "select data from versions where board=? and id=?",
    board,
    b.id,
  );
  check(row, 404);
  await snapshot(a, board, "automatic");
  const old = new Y.Doc();
  Y.applyUpdate(old, decode(row.data));
  await a.change((d) =>
    d.transact(() => {
      d.getMap("objects").clear();
      for (const o of list(old)) put(d, o, o.id);
    }),
  );
});
route("get", "comments", 0, (a, b, board) =>
  sql("select * from comments where board=? order by stamp", board),
);
route("post", "comments", 1, async (a, b, board, u) => {
  check(
    a.doc.getMap("objects").has(b.obj) &&
      b.body?.trim() &&
      b.body.length < 5000,
  );
  const parent =
    b.parent &&
    (await one(
      "select author from comments where board=? and obj=? and id=?",
      board,
      b.obj,
      b.parent,
    ));
  check(!b.parent || parent);
  await sql(
    "insert into comments values(?,?,?,?,?,?,?)",
    id(),
    board,
    b.obj,
    b.parent || null,
    u.name,
    b.body,
    Date.now(),
  );
  const names = new Set([...b.body.matchAll(/@(\w+)/g)].map((m) => m[1]));
  if (parent) names.add(parent.author);
  for (const name of names) {
    const user = await one(
      "select uid from members join users on users.id=uid where board=? and name=?",
      board,
      name,
    );
    if (user)
      await sql(
        "insert into alerts values(?,?,?,?,?)",
        id(),
        user.uid,
        board,
        b.obj,
        u.name + ": " + b.body,
      );
  }
  a.send({ refresh: true });
});
const jobs = new Map();
route("get", "jobs/:id", 0, (a, b, board, u, key) => {
  const job = jobs.get(key);
  check(job?.board === board, 404);
  return job;
});
route("post", "jobs", 2, (a, b, board, u) => {
  const key = id(),
    job = { board, status: "Queued" };
  jobs.set(key, job);
  const objects = list(a.doc).filter(
    (o) =>
      b.mode !== "cluster" || (o.type === "sticky" && b.ids.includes(o.id)),
  );
  check(
    ["cluster", "diagram", "summary"].includes(b.mode) &&
      (b.mode !== "cluster" || objects.length),
  );
  run({ ...b, objects }, (status) => (job.status = status))
    .then((result) =>
      serial(async () => {
        await access(board, u, 2);
        const active = await room(board);
        job.status = "Applying";
        result.forEach(validate);
        await active.change(
          (d) =>
            d.transact(() => {
              for (const o of result) {
                const existing = o.id && d.getMap("objects").get(o.id);
                if (existing) {
                  existing.set("x", o.x);
                  existing.set("y", o.y);
                } else if (!o.id) put(d, o);
              }
            }),
          "facilitator",
        );
        job.status = "Done";
      }),
    )
    .catch(() => (job.status = "Failed — check worker configuration or retry"));
  return { id: key };
});
app.use(express.static("apps/web/dist"));
app.get("/boards/:id", (q, r) =>
  r.sendFile("apps/web/dist/index.html", { root: process.cwd() }),
);
app.use((e, q, r, next) => {
  if (!e.status) console.error(e.message);
  r.status(e.status || 500).json({
    error:
      {
        401: "Sign in again or check credentials",
        403: "Permission denied",
        409: "Name already taken",
      }[e.status] || "Request failed",
  });
});
const sockets = new WebSocketServer({ server, path: "/sync", maxPayload: 8e6 });
sockets.on("connection", (c) => {
  const client = id();
  let current;
  const timeout = setTimeout(() => c.close(), 10000);
  c.on("error", () => {});
  c.on("message", (raw) =>
    serial(async () => {
      const msg = JSON.parse(raw.toString());
      if (!current) {
        const { board, token } = msg,
          u = await auth(token),
          role = await access(board, u);
        clearTimeout(timeout);
        const a = await room(board);
        if (c.readyState !== 1) return;
        current = { a, u, board, role };
        c.token = token;
        a.clients.add(c);
        c.send(
          JSON.stringify({
            data: encode(Y.encodeStateAsUpdate(a.doc)),
            vector: encode(Y.encodeStateVector(a.doc)),
            role,
          }),
        );
        return;
      }
      const { a, u, role } = current;
      if (msg.cursor) {
        const { x, y } = msg.cursor;
        if (Number.isFinite(x) && Number.isFinite(y))
          a.send({ client, name: u.name, cursor: { x, y } }, c);
      }
      if (msg.data) {
        check(roles.indexOf(role) >= 2, 403);
        await a.change((d) => apply(d, decode(msg.data)));
      }
    }).catch(() => c.close(1008)),
  );
  const interval = setInterval(() => {
    if (c.token) auth(c.token).catch(() => c.close());
  }, 60000);
  c.on("close", () => {
    clearTimeout(timeout);
    clearInterval(interval);
    current?.a.clients.delete(c);
    current?.a.send({ client, leave: true });
  });
});
server.listen(
  Number(process.env.PORT || 3000),
  process.env.HOST || "127.0.0.1",
  () => console.log("Mirro listening", server.address().port),
);
