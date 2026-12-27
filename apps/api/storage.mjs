import { DatabaseSync } from "node:sqlite";
import pg from "pg";
const postgres = process.env.DATABASE_URL;
const db = postgres
  ? new pg.Pool({ connectionString: postgres })
  : new DatabaseSync(process.env.DB_FILE || "mirro.sqlite");
import { AsyncLocalStorage } from "node:async_hooks";
const locks = new AsyncLocalStorage();
export async function withBoardLock(board, fn) {
  if (process.env.MULTI_INSTANCE !== "true") return fn();
  const client = await db.connect();
  const scope = { client };
  try {
    await client.query("select pg_advisory_lock(hashtextextended($1,0))", [
      board,
    ]);
    return await locks.run(scope, fn);
  } finally {
    scope.client = null;
    try {
      await client.query("select pg_advisory_unlock(hashtextextended($1,0))", [
        board,
      ]);
      client.release();
    } catch {
      client.release(true);
    }
  }
}
export async function sql(query, ...args) {
  if (postgres) {
    let i = 0;
    return (
      await (locks.getStore()?.client || db).query(
        query.replaceAll("?", () => "$" + ++i),
        args,
      )
    ).rows;
  }
  return db.prepare(query).all(...args);
}
for (const schema of [
  "users(id text primary key,name text unique,hash text)",
  "sessions(token text primary key,uid text,expires bigint)",
  "spaces(id text primary key,title text,owner text)",
  "boards(id text primary key,title text,space text)",
  "members(board text,uid text,role text,primary key(board,uid))",
  "invites(id text primary key,board text,role text)",
  "updates(board text,seq bigint,data text,primary key(board,seq))",
  "versions(id text primary key,board text,stamp bigint,data text)",
  "comments(id text primary key,board text,obj text,parent text,author text,body text,stamp bigint)",
  "alerts(id text primary key,uid text,board text,obj text,body text)",
  "tasks(id text primary key,board text,status text,stamp bigint)",
  "update_kinds(board text,seq bigint,kind text,primary key(board,seq))",
])
  await sql("create table if not exists " + schema);
export async function one(...args) {
  return (await sql(...args))[0];
}

if (postgres)
  await sql("alter table versions add column if not exists kind text");
else if (
  !(await sql("pragma table_info(versions)")).some((c) => c.name === "kind")
)
  await sql("alter table versions add column kind text");
