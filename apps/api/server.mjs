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
import { serial, subscribe, publish, clustered } from "../realtime/cluster.mjs";
async function reconcile(board) {
  if (!rooms.has(board)) return;
  await serial(board, () => rooms.get(board)?.catchUp()).catch(() =>
    console.warn("Board refresh failed"),
  );
}
function refreshAccess(board, uid) {
  for (const socket of rooms.get(board)?.clients || [])
    if (socket.uid === uid) socket.close(4001, "Membership changed");
}
await subscribe((board, payload) => {
  if (payload.membership) {
    refreshAccess(board, payload.membership);
    return;
  }

  if (payload.changed) void reconcile(board);
  else if (payload.logout) {
    for (const a of rooms.values())
      for (const c of a.clients)
        if (digest(c.token) === payload.logout) c.close();
  } else rooms.get(board)?.send(payload);
});
setInterval(() => {
  for (const [key, r] of rooms) {
    if (!r.clients.size && Date.now() - r.used > 600000)
      void serial(key, () => {
        if (
          !r.clients.size &&
          rooms.get(key) === r &&
          Date.now() - r.used > 600000
        ) {
          rooms.delete(key);
          r.doc.destroy();
        }
      });
    else if (clustered && r.clients.size) void reconcile(key);
  }
}, 10000).unref();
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
  check(typeof title === "string" && title.trim() && title.length <= 200);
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
    async function catchUp() {
      for (const row of await sql(
        "select u.seq,u.data,k.kind from updates u left join update_kinds k on k.board=u.board and k.seq=u.seq where u.board=? and u.seq>? order by u.seq",
        board,
        seq,
      )) {
        Y.applyUpdate(doc, decode(row.data));
        const kind =
          Number(row.seq) === seq + 1 ? row.kind || "remote" : "remote";
        seq = Number(row.seq);
        if (clients.size) send({ data: row.data, kind });
      }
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
        if (clustered && kind === "facilitator")
          await sql(
            "insert into update_kinds values(?,?,?) on conflict(board,seq) do update set kind=excluded.kind",
            board,
            seq,
            kind,
          );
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
      publish(board, { changed: true });
      if (compact && clustered)
        await sql(
          "delete from update_kinds where board=? and seq<?",
          board,
          seq,
        );
      if (compact)
        await sql("delete from updates where board=? and seq<?", board, seq);
    }
    await catchUp();
    rooms.set(board, { doc, send, clients, change, catchUp, used: Date.now() });
  } else if (clustered) await rooms.get(board).catchUp();
  rooms.get(board).used = Date.now();
  return rooms.get(board);
}
app.disable("x-powered-by");
app.use((q, r, next) => {
  r.set("X-Content-Type-Options", "nosniff");
  r.set("Referrer-Policy", "no-referrer");
  r.set("X-Frame-Options", "DENY");
  if (q.path.startsWith("/api/")) r.set("Cache-Control", "no-store");
  next();
});
const buckets = new Map();
function limit(key, max) {
  const now = Date.now();
  let entry = buckets.get(key);
  if (!entry || entry.until <= now) {
    entry = { count: 0, until: now + 60000 };
    buckets.set(key, entry);
  }
  check(++entry.count <= max, 429);
}
setInterval(() => {
  for (const [k, v] of buckets) if (Date.now() >= v.until) buckets.delete(k);
}, 60000).unref();
app.use(express.json({ limit: "2mb" }));
app.get("/api/health", (q, r) => r.json({ ok: true }));
app.post("/api/auth", async ({ body: b }, r) => {
  check(
    typeof b.name === "string" &&
      /^[a-zA-Z0-9_]{2,32}$/.test(b.name) &&
      typeof b.password === "string" &&
      b.password.length >= 8 &&
      b.password.length <= 256,
  );
  limit("auth:" + b.name, 30);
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
    limit("sessions", 60);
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
  publish("", { logout: digest(q.token) });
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
app.post("/api/alerts/:id/dismiss", async (q, r) => {
  await sql("delete from alerts where id=? and uid=?", q.params.id, q.user.id);
  r.json({});
});
app.post("/api/spaces", async ({ body: b, user: u }, r) => {
  check(typeof b.title === "string" && b.title.trim() && b.title.length <= 200);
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
  await serial(link.board, async () => {
    check(await one("select id from invites where id=?", b.id), 404);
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
  });
  r.json({ board: link.board });
});
function route(method, path, min, fn) {
  app[method]("/api/boards/:board/" + path, async (q, r) => {
    const { board, id: key } = q.params;
    const result = await serial(board, async () => {
      await access(board, q.user, min);
      return fn(await room(board), q.body || {}, board, q.user, key);
    });
    r.json(result || {});
  });
}
route("get", "access", 3, async (a, b, board) => ({
  members: await sql(
    "select users.id,users.name,members.role from members join users on users.id=members.uid where board=?",
    board,
  ),
  links: await sql("select id,role from invites where board=?", board),
}));
route("post", "revoke", 3, async (a, b, board) => {
  await sql("delete from invites where board=? and id=?", board, b.id);
});
route("post", "member", 3, async (a, b, board) => {
  check(b.role === null || roles.slice(0, 3).includes(b.role));
  const m = await one(
    "select role from members where board=? and uid=?",
    board,
    b.id,
  );
  check(m && m.role !== "owner", 403);
  if (b.role === null)
    await sql("delete from members where board=? and uid=?", board, b.id);
  else
    await sql(
      "update members set role=? where board=? and uid=?",
      b.role,
      board,
      b.id,
    );
  refreshAccess(board, b.id);
  publish(board, { membership: b.id });
});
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
      d.transact(() =>
        Object.entries(b).forEach(([k, v]) => {
          const current = obj.get(k);
          if (k === "text" && current instanceof Y.Text) {
            current.delete(0, current.length);
            current.insert(0, v);
          } else obj.set(k, v);
        }),
      ),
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
  publish(board, { refresh: true });
});

route("get", "jobs/:id", 0, async (a, b, board, u, key) => {
  const task = await one(
    "select status,stamp from tasks where id=? and board=?",
    key,
    board,
  );
  check(task, 404);
  if (
    !/^(Done|Failed)/.test(task.status) &&
    Date.now() - Number(task.stamp) > 240000
  )
    return { status: "Failed — timed out, retry" };
  return task;
});
route("post", "jobs", 2, async (a, b, board, u) => {
  limit("job:" + u.id, 10);
  check(b.mode !== "cluster" || Array.isArray(b.ids));
  check(
    b.mode !== "diagram" ||
      (typeof b.prompt === "string" &&
        b.prompt.trim() &&
        b.prompt.length < 5000),
  );
  const key = id();
  const objects = list(a.doc).filter(
    (o) =>
      b.mode !== "cluster" || (o.type === "sticky" && b.ids.includes(o.id)),
  );
  check(
    ["cluster", "diagram", "summary", "critique"].includes(b.mode) &&
      (b.mode === "diagram" || objects.length),
  );
  await sql(
    "insert into tasks values(?,?,?,?)",
    key,
    board,
    "Queued",
    Date.now(),
  );
  const update = (status) =>
    sql(
      "update tasks set status=? where id=? and status not like 'Failed%' and status<>'Done'",
      status,
      key,
    );
  run({ ...b, objects }, update)
    .then((result) =>
      serial(board, async () => {
        await access(board, u, 2);
        const active = await room(board);
        await update("Applying");
        if (b.mode === "critique") {
          for (const comment of result) {
            if (!active.doc.getMap("objects").has(comment.id)) continue;
            await sql(
              "insert into comments values(?,?,?,?,?,?,?)",
              id(),
              board,
              comment.id,
              null,
              "Design review",
              comment.body,
              Date.now(),
            );
            await sql(
              "insert into alerts values(?,?,?,?,?)",
              id(),
              u.id,
              board,
              comment.id,
              "Design review: " + comment.body,
            );
          }
          active.send({ refresh: true });
          publish(board, { refresh: true });
          await update("Done");
          return;
        }
        if (b.mode === "diagram") {
          const keys = result.filter((o) => o.type === "rect").map(() => id());
          for (const o of result)
            if (o.type === "connector") {
              o.from = keys[o.sourceIndex];
              o.to = keys[o.targetIndex];
              check(o.from && o.to);
              delete o.sourceIndex;
              delete o.targetIndex;
            }
          let i = 0;
          for (const o of result) if (o.type === "rect") o.id = keys[i++];
        }
        result.forEach(validate);
        await active.change(
          (d) =>
            d.transact(() => {
              for (const o of result) {
                const existing = o.id && d.getMap("objects").get(o.id);
                if (existing) {
                  existing.set("x", o.x);
                  existing.set("y", o.y);
                } else if (!o.id || b.mode === "diagram") put(d, o, o.id);
              }
            }),
          "facilitator",
        );
        await update("Done");
      }),
    )
    .catch(() =>
      update("Failed — check the worker and provider settings, then retry"),
    )
    .catch(() => console.warn("Could not save task status"));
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
        429: "Please wait a minute before retrying",
      }[e.status] || "Request failed",
  });
});
const sockets = new WebSocketServer({ server, path: "/sync", maxPayload: 8e6 });
sockets.on("connection", (c) => {
  const client = id();
  let current;
  const timeout = setTimeout(() => c.close(), 10000);
  c.on("error", () => {});
  c.on("message", (raw) => dispatch(raw));
  async function dispatch(raw) {
    try {
      const msg = JSON.parse(raw.toString());
      if (current && msg.cursor) {
        const { x, y } = msg.cursor;
        if (Number.isFinite(x) && Number.isFinite(y)) {
          const presence = { client, name: current.u.name, cursor: { x, y } };
          current.a.send(presence, c);
          publish(current.board, presence);
        }
        return;
      }
      const key = current?.board || msg.board;
      check(typeof key === "string" && key.length <= 80);
      await serial(key, async () => {
        if (c.readyState !== 1) return;
        if (!current) {
          const { board, token } = msg,
            u = await auth(token),
            role = await access(board, u);
          clearTimeout(timeout);
          const a = await room(board);
          if (c.readyState !== 1) return;
          current = { a, u, board, role };
          c.uid = u.id;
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
        check(current.board === key);
        if (msg.data) {
          await access(key, u, 2);
          if (clustered) await a.catchUp();
          check(roles.indexOf(role) >= 2, 403);
          await a.change((d) => apply(d, decode(msg.data)));
        }
      });
    } catch (e) {
      c.close(e.status ? 1008 : 1011);
    }
  }
  const interval = setInterval(() => {
    if (current)
      auth(c.token)
        .then((u) => access(current.board, u))
        .then((role) => {
          if (role !== current.role) c.close(4001);
        })
        .catch(() => c.close(4001));
  }, 60000);
  c.on("close", () => {
    clearTimeout(timeout);
    clearInterval(interval);
    current?.a.clients.delete(c);
    current?.a.send({ client, leave: true });
    if (current) publish(current.board, { client, leave: true });
  });
});
server.listen(
  Number(process.env.PORT || 3000),
  process.env.HOST || "127.0.0.1",
  () => console.log("Mirro listening", server.address().port),
);
