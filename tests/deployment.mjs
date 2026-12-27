import assert from "node:assert/strict";
const origin = new URL(process.env.MIRRO_URL);
assert.equal(origin.protocol, "https:");
async function call(path, method = "GET", token, body, expected = 200) {
  const res = await fetch(new URL(path, origin), {
    redirect: "error",
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(res.status, expected, method + " " + path);
  return res.json();
}
assert.equal((await call("/api/health")).ok, true);
console.log("Health endpoint passed");
if (process.argv.includes("--create-test-board")) {
  const s = await call("/api/eval/session", "POST", null, {});
  for (const key of [
    "board_id",
    "owner_token",
    "editor_token",
    "viewer_token",
    "commenter_token",
  ])
    assert.ok(s[key], key);
  const path = "/api/boards/" + s.board_id + "/objects";
  const o = {
    type: "sticky",
    text: "Deployment smoke test",
    x: 1,
    y: 2,
    w: 120,
    h: 80,
  };
  for (const t of [s.viewer_token, s.commenter_token])
    await call(path, "POST", t, o, 403);
  const { id } = await call(path, "POST", s.owner_token, o);
  await call(path + "/" + id, "PATCH", s.editor_token, { x: 66 });
  const { objects } = await call(path, "GET", s.viewer_token);
  assert.ok(objects.some((item) => item.id === id && item.x === 66));
  console.log("Session, roles and object API passed");
}
if (process.argv.includes("--provider")) {
  assert.ok(
    process.argv.includes("--create-test-board"),
    "Use --create-test-board as well. This creates disposable evaluation data and makes four billable provider requests.",
  );
  const s = await call("/api/eval/session", "POST", null, {});
  const base = "/api/boards/" + s.board_id + "/";
  const submit = (path, body) =>
    call(base + path, "POST", s.editor_token, body);
  const ids = [];
  for (const [i, text] of [
    "Cache redirect targets",
    "Store URL mappings",
    "Monitor database latency",
  ].entries()) {
    const { id } = await submit("objects", {
      type: "sticky",
      text,
      x: i * 220,
      y: 0,
      w: 200,
      h: 150,
    });
    ids.push(id);
  }
  for (const mode of ["cluster", "diagram", "summary", "critique"]) {
    const { id } = await submit("jobs", {
      mode,
      ids,
      prompt: "Draw a URL shortener with two services, a cache and a database",
      x: 50,
      y: 500,
    });
    let status = "";
    for (let i = 0; i < 245; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      status = (await call(base + "jobs/" + id, "GET", s.viewer_token)).status;
      if (/^(Done|Failed)/.test(status)) break;
    }
    assert.equal(status, "Done", mode + " " + status);
    const { objects } = await call(base + "objects", "GET", s.viewer_token);
    if (mode === "cluster")
      assert.ok(objects.some((o) => o.type === "text" && o.text));
    if (mode === "diagram")
      assert.ok(objects.some((o) => o.type === "connector" && o.from && o.to));
    if (mode === "summary")
      assert.ok(
        objects.some(
          (o) => o.type === "sticky" && !ids.includes(o.id) && o.text,
        ),
      );
    if (mode === "critique")
      assert.ok(
        (await call(base + "comments", "GET", s.viewer_token)).some(
          (c) => c.author === "Design review",
        ),
      );
    console.log(mode, "completed");
  }
}
