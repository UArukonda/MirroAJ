import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { apply, put, list } from "../apps/realtime/board.mjs";
import { draft } from "../apps/web/src/text.ts";
import { resolveLine, targetAt } from "../apps/web/src/components/connector.ts";
const obj = { type: "sticky", x: 0, y: 0, w: 100, h: 100, text: "hello" };
test("two concurrent edits preserve inserted characters and each local undo", () => {
  const a = new Y.Doc(),
    b = new Y.Doc(),
    id = put(a, obj);
  apply(b, Y.encodeStateAsUpdate(a));
  const undo = new Y.UndoManager(a.getMap("objects"));
  const first = draft(a, id),
    second = draft(b, id);
  first("hello!");
  second("Hi hello");
  apply(a, Y.encodeStateAsUpdate(b));
  apply(b, Y.encodeStateAsUpdate(a));
  assert.equal(list(a)[0].text, "Hi hello!");
  assert.deepEqual(list(a), list(b));
  undo.undo();
  assert.equal(list(a)[0].text, "Hi hello");
});
test("invalid updates are discarded before live changes and valid peers still work", () => {
  const a = new Y.Doc(),
    bad = new Y.Doc(),
    good = new Y.Doc(),
    id = put(a, obj);
  for (const d of [bad, good]) apply(d, Y.encodeStateAsUpdate(a));
  bad.getMap("objects").get(id).set("w", -1);
  assert.throws(() => apply(a, Y.encodeStateAsUpdate(bad)));
  assert.equal(list(a)[0].w, 100);
  good.getMap("objects").get(id).set("w", 51);
  apply(a, Y.encodeStateAsUpdate(good));
  assert.equal(list(a)[0].w, 51);
});
test("attached arrow follows shape boundaries", () => {
  const a = { ...obj, id: "a" },
    b = { ...obj, id: "b", x: 200 };
  const map = new Map([
    [a.id, a],
    [b.id, b],
  ]);
  const arrow = {
    ...obj,
    type: "connector",
    from: "a",
    to: targetAt([b], { x: 240, y: 40 }),
  };
  assert.equal(resolveLine(arrow, map).w, 100);
  b.x = 350;
  assert.equal(resolveLine(arrow, map).w, 250);
});
