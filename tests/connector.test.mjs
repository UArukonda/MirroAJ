import test from "node:test";
import assert from "node:assert/strict";
import {
  endpoints,
  moveEndpoint,
} from "../apps/web/src/components/connector.ts";

const line = { x: 0, y: 0, w: 100, h: 50 };
test("arrowhead moves through all eight directions", () => {
  for (const x of [-80, 0, 80])
    for (const y of [-80, 0, 80]) {
      if (!x && !y) continue;
      const next = moveEndpoint(line, 1, { x, y }, 1);
      assert.deepEqual(endpoints(next), [
        { x: 0, y: 0 },
        { x, y },
      ]);
      assert.ok(next.w > 0 && next.h > 0);
    }
});
test("tail snaps at zoom without moving the head", () => {
  const next = moveEndpoint(line, 0, { x: 102, y: 120 }, 2);
  assert.deepEqual(endpoints(next), [
    { x: 100, y: 120 },
    { x: 100, y: 50 },
  ]);
});
