import { draft } from "./text";
import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
export const token = () => localStorage.getItem("token") || "";
export async function api(path: string, body?: unknown) {
  const res = await fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token(),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
function encode(b: Uint8Array) {
  let s = "";
  for (let i = 0; i < b.length; i += 8192)
    s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export type BoardObject = {
  id: string;
  type: "sticky" | "rect" | "ellipse" | "text" | "frame" | "connector";
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  from?: string | null;
  to?: string | null;
  sx?: number;
  sy?: number;
};
export function connect(
  board: string,
  user: string,
  render: (items: BoardObject[]) => void,
  status: (s: string) => void,
  notify: (m: any) => void,
) {
  const doc = new Y.Doc(),
    objects = doc.getMap<Y.Map<any>>("objects");
  const cache = new IndexeddbPersistence("mirro:" + user + ":" + board, doc);
  const undo = new Y.UndoManager(objects, {
    trackedOrigins: new Set([null, "facilitator"]),
    captureTimeout: 0,
  });
  let socket: WebSocket | undefined,
    hydrated = false,
    closed = false,
    ready = false,
    timer = 0;
  const asMap = (o: BoardObject) =>
    new Y.Map<unknown>(Object.entries({ ...o, text: new Y.Text(o.text) }));
  const records = new Map<string, BoardObject>();
  objects.observeDeep((events) => {
    const keys = new Set<string>();
    events.forEach((e) => {
      if (e.path.length) keys.add(String(e.path[0]));
      else e.changes.keys.forEach((_, k) => keys.add(k));
    });
    for (const key of keys) {
      const m = objects.get(key);
      if (m) records.set(key, m.toJSON() as BoardObject);
      else records.delete(key);
    }
    render([...records.values()]);
  });
  function send(msg: unknown) {
    if (socket?.readyState === 1) socket.send(JSON.stringify(msg));
  }
  doc.on("update", (b, origin) => {
    if (ready && (origin === null || origin === undo))
      send({ data: encode(b) });
  });
  function disconnect() {
    clearTimeout(timer);
    ready = false;
    const previous = socket;
    socket = undefined;
    previous?.close();
  }
  function offline() {
    disconnect();
    notify({ reset: true });
    status("Offline");
  }
  function open() {
    if (closed || !hydrated || socket) return;
    if (!navigator.onLine) return offline();
    clearTimeout(timer);
    status("Connecting");
    const current = new WebSocket(
      (location.protocol === "https:" ? "wss://" : "ws://") +
        location.host +
        "/sync",
    );
    socket = current;
    current.onopen = () => {
      if (socket === current) send({ token: token(), board });
    };
    current.onmessage = (e) => {
      if (socket !== current) return;
      const m = JSON.parse(e.data);
      if (m.data) Y.applyUpdate(doc, bytes(m.data), m.kind || "remote");
      if (m.vector) {
        if (["owner", "editor"].includes(m.role))
          send({ data: encode(Y.encodeStateAsUpdate(doc, bytes(m.vector))) });
        ready = true;
        status("Live");
      }
      notify(m);
    };
    current.onclose = (e) => {
      if (socket !== current) return;
      socket = undefined;
      ready = false;
      if (!closed) {
        if (e.code === 4001) {
          location.reload();
          return;
        }
        notify({ reset: true });
        status(e.code === 1008 ? "Access denied" : "Offline");
        if (e.code !== 1008) timer = window.setTimeout(open, 1500);
      }
    };
  }
  window.addEventListener("offline", offline);
  window.addEventListener("online", open);
  cache.whenSynced.then(() => {
    hydrated = true;
    open();
  });
  return {
    startText: (id: string) => draft(doc, id),
    move: (entries: { id: string; x: number; y: number }[]) =>
      doc.transact(() => {
        for (const { id, x, y } of entries) {
          const m = objects.get(id);
          m?.set("x", x);
          m?.set("y", y);
        }
      }),
    undo,
    send: (msg: unknown) => {
      if (ready) send(msg);
    },
    batch: (entries: BoardObject[]) =>
      doc.transact(() => entries.forEach((o) => objects.set(o.id, asMap(o)))),
    add: (o: BoardObject) => objects.set(o.id, asMap(o)),
    patch: (id: string, p: Partial<BoardObject>) =>
      doc.transact(() => {
        for (const [key, v] of Object.entries(p)) objects.get(id)?.set(key, v);
      }),
    remove: (ids: string[]) =>
      doc.transact(() => ids.forEach((id) => objects.delete(id))),
    close() {
      closed = true;
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", open);
      disconnect();
      void cache.destroy();
      doc.destroy();
    },
  };
}
