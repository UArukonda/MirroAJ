import * as Y from "yjs";
export const id = () => crypto.randomUUID();
export function check(ok, status = 400) {
  if (!ok) throw Object.assign(new Error("Invalid request"), { status });
}
export function validate(o) {
  check(
    ["sticky", "rect", "ellipse", "text", "connector", "frame"].includes(
      o.type,
    ) &&
      typeof o.text === "string" &&
      o.text.length <= 20000 &&
      [o.x, o.y, o.w, o.h].every(
        (n) => Number.isFinite(n) && Math.abs(n) < 1e8,
      ) &&
      [o.sx, o.sy].every((v) => v === undefined || [-1, 0, 1].includes(v)) &&
      [o.from, o.to].every(
        (v) => v == null || (typeof v === "string" && v.length <= 128),
      ) &&
      o.w > 0 &&
      o.h > 0,
  );
}
export function put(doc, o, key = id()) {
  validate(o);
  doc
    .getMap("objects")
    .set(
      key,
      new Y.Map(Object.entries({ ...o, text: new Y.Text(o.text), id: key })),
    );
  return key;
}
export function list(doc) {
  return Object.values(doc.getMap("objects").toJSON());
}

// Mirror accepted changes, discarding the mirror on failure. Never trial untrusted edits on the live document.
const mirrors = new WeakMap();
export function apply(doc, data) {
  let mirror = mirrors.get(doc);
  if (!mirror) {
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    const follow = (update, origin) => {
      if (origin !== copy) Y.applyUpdate(copy, update);
    };
    doc.on("update", follow);
    mirror = { copy, follow };
    mirrors.set(doc, mirror);
  }
  const { copy, follow } = mirror;
  const objects = copy.getMap("objects"),
    changed = new Set();
  function collect(events) {
    for (const event of events) {
      if (event.path.length) changed.add(event.path[0]);
      else for (const key of event.changes.keys.keys()) changed.add(key);
    }
  }
  objects.observeDeep(collect);
  try {
    Y.applyUpdate(copy, data);
    check(!copy.store.pendingStructs && !copy.store.pendingDs);
    check([...copy.share.keys()].every((k) => k === "objects"));
    for (const key of changed) {
      const m = objects.get(key);
      if (!objects.has(key)) continue;
      check(m instanceof Y.Map && key === m.get("id"));
      validate(m.toJSON());
    }
    Y.applyUpdate(doc, data, copy);
  } catch (e) {
    doc.off("update", follow);
    mirrors.delete(doc);
    copy.destroy();
    throw e;
  } finally {
    objects.unobserveDeep(collect);
  }
}
