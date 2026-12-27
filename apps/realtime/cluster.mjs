import Redis from "ioredis";
import { withBoardLock } from "../api/storage.mjs";
import { randomUUID } from "node:crypto";
const source = randomUUID();
const queues = new Map();
export function serial(board, fn) {
  const prev = queues.get(board) || Promise.resolve();
  const result = prev.then(() => withBoardLock(board, fn));
  const next = result.then(clean, clean);
  function clean() {
    if (queues.get(board) === next) queues.delete(board);
  }
  queues.set(board, next);
  return result;
}
export const clustered = process.env.MULTI_INSTANCE === "true";
let pub;
const channel = "mirro:boards:v1";
export async function subscribe(receive) {
  if (!clustered) return;
  if (!process.env.DATABASE_URL || !process.env.REDIS_URL)
    throw Error("MULTI_INSTANCE requires PostgreSQL and Redis");
  pub = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1 });
  const sub = pub.duplicate();
  sub.on("message", (_, raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.source !== source) receive(msg.board, msg.payload);
    } catch {
      console.warn("Invalid cluster notification");
    }
  });
  await sub.subscribe(channel);
}
export function publish(board, payload) {
  if (pub?.status === "ready")
    void pub
      .publish(channel, JSON.stringify({ source, board, payload }))
      .catch(() => console.warn("Delivery delayed"));
}
