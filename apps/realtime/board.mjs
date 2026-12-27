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
      o.w > 0 &&
      o.h > 0,
  );
}
export function put(doc, o, key = id()) {
  validate(o);
  doc.getMap("objects").set(key, new Y.Map(Object.entries({ ...o, id: key })));
  return key;
}
export function list(doc) {
  return Object.values(doc.getMap("objects").toJSON());
}
export function apply(doc, data) {
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
  Y.applyUpdate(copy, data);
  check(!copy.store.pendingStructs && !copy.store.pendingDs);
  for (const [key, v] of copy.getMap("objects")) {
    check(v instanceof Y.Map && key === v.get("id"));
    validate(v.toJSON());
  }
  Y.applyUpdate(doc, data);
}
