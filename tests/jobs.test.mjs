import test from "node:test";
import assert from "node:assert/strict";
import { validate } from "../apps/realtime/board.mjs";
test("worker converts structured provider fixtures into editable board changes", async (t) => {
  process.env.REDIS_URL = "";
  process.env.OPENAI_API_KEY = "test";
  const { run } = await import("../apps/worker/jobs.mjs");
  const objects = [
    { id: "one", text: "start", type: "sticky", x: 0, y: 0, w: 200, h: 150 },
  ];
  const fixtures = [
    { groups: [{ label: "Planning", ids: ["one"] }] },
    { nodes: ["Start", "Finish"], edges: [[0, 1]] },
    { summary: "Next steps" },
  ];
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      choices: [{ message: { content: JSON.stringify(fixtures.shift()) } }],
    }),
  );
  for (const [mode, types] of [
    ["cluster", ["sticky", "text"]],
    ["diagram", ["connector", "rect", "rect"]],
    ["summary", ["sticky"]],
  ]) {
    const changes = await run({ objects, mode }, () => {});
    changes.forEach(validate);
    assert.deepEqual(
      changes.map((o) => o.type),
      types,
    );
  }
});
