import { readFile } from "node:fs/promises";
import { chromium, test, expect } from "@playwright/test";
test("six browser processes edit concurrently and merge offline additions", async ({
  request,
  baseURL,
}) => {
  const session = await (await request.post("/api/eval/session")).json();
  const path = "/api/boards/" + session.board_id + "/";
  const headers = { Authorization: "Bearer " + session.owner_token };
  const { code } = await (
    await request.post(path + "share", { headers, data: { role: "editor" } })
  ).json();
  const sessions = await Promise.all(
    Array.from({ length: 6 }, async (_, i) => {
      const { token } = await (
        await request.post("/api/auth", {
          data: {
            register: true,
            name: "editor" + i,
            password: crypto.randomUUID(),
          },
        })
      ).json();
      expect(
        (
          await request.post("/api/join", {
            headers: { Authorization: "Bearer " + token },
            data: { id: code },
          })
        ).ok(),
      ).toBeTruthy();
      const instance = await chromium.launch({
        channel: process.env.MIRRO_CHROME || undefined,
      });
      const ctx = await instance.newContext({ baseURL });
      const page = await ctx.newPage();
      await page.goto("/boards/" + session.board_id + "#token=" + token);
      await expect(page.locator(".live")).toBeVisible();
      return page;
    }),
  );
  try {
    const add = async (page: (typeof sessions)[number]) =>
      page.getByRole("button", { name: "Sticky note", exact: true }).click();
    const count = async (page: (typeof sessions)[number], n: number) =>
      expect(page.locator(".board-count")).toHaveAttribute(
        "data-count",
        String(n),
      );
    await Promise.all(sessions.map(add));
    await Promise.all(sessions.map((p) => count(p, 6)));
    const bob = sessions[0],
      alice = sessions[1];
    await bob.context().setOffline(true);
    await expect(bob.locator(".waiting")).toContainText("Offline");
    await add(bob);
    await add(bob);
    await add(bob);
    await add(alice);
    await add(alice);
    await count(bob, 9);
    await count(alice, 8);
    await bob.context().setOffline(false);
    await Promise.all(sessions.map((p) => count(p, 11)));
    const { objects } = await (
      await request.get(path + "objects", { headers })
    ).json();
    expect(new Set(objects.map((o: { id: string }) => o.id)).size).toBe(11);
  } finally {
    await Promise.all(sessions.map((p) => p.context().browser()!.close()));
  }
});
test("cold board load and pan with 2000 objects", async ({ page, request }) => {
  const session = await (await request.post("/api/eval/session")).json();
  const path = "/api/boards/" + session.board_id + "/objects";
  const headers = { Authorization: "Bearer " + session.owner_token };
  for (let offset = 0; offset < 2000; offset += 25) {
    await Promise.all(
      Array.from({ length: 25 }, async (_, i) => {
        const n = offset + i;
        const r = await request.post(path, {
          headers,
          data: {
            type: "sticky",
            x: (n % 50) * 230,
            y: Math.floor(n / 50) * 180,
            w: 200,
            h: 150,
            text: "Idea " + n,
          },
        });
        expect(r.ok()).toBeTruthy();
      }),
    );
  }
  await page.goto(
    "/boards/" + session.board_id + "#token=" + session.owner_token,
  );
  await expect(page.locator(".board-count")).toHaveAttribute(
    "data-count",
    "2000",
  );
  const elapsed = await page.evaluate(
    () =>
      new Promise<number>((done) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => done(performance.now())),
        ),
      ),
  );
  console.log("Cold board load through second frame (ms)", elapsed);
  expect(elapsed).toBeLessThan(2000);
  const canvas = page.locator(".konvajs-content canvas").first();
  const before = await canvas.screenshot();
  await page.evaluate(() => {
    const samples: number[] = [];
    Object.assign(window, { samples });
    function tick(t: number) {
      samples.push(t);
      if (samples.length < 300) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
  await page.mouse.move(910, 530);
  await page.mouse.down();
  await page.mouse.move(100, 140, { steps: 50 });
  await page.mouse.up();
  const metrics = await page.evaluate(() => {
    const times = (window as any).samples as number[];
    const frames = times
      .slice(1)
      .map((t, i) => t - times[i])
      .sort((a, b) => a - b);
    return {
      frames: frames.length,
      fps: (1000 * frames.length) / (times.at(-1)! - times[0]),
      p95: frames[Math.floor(frames.length * 0.95)],
      slow: frames.filter((t) => t > 50).length,
    };
  });
  console.log("Pan metrics", metrics);
  expect(metrics.frames).toBeGreaterThan(5);
  expect(before.equals(await canvas.screenshot())).toBeFalsy();

  await expect(page.locator(".live")).toBeVisible();
});
test("voice consent, cancellation, synthetic microphone input, sticky persistence", async ({
  page,
  request,
  context,
}) => {
  const session = await (await request.post("/api/eval/session")).json();
  page.on("pageerror", (err) => console.error(err.message));
  page.on("console", (msg) => console.log(msg.text()));
  await context.grantPermissions(["microphone"], {
    origin: "http://127.0.0.1:4391",
  });
  await page.addInitScript(() => {
    class SimulatedRecognition {
      onresult!: Function;
      onend!: Function;
      onerror!: Function;
      async start() {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
          });
          const track = stream.getAudioTracks()[0];
          if (track.readyState !== "live") throw Error("No live test audio");
          stream.getTracks().forEach((t) => t.stop());
          this.onresult({ results: [[{ transcript: "Test & plan" }]] });
        } catch (e) {
          console.error(String(e));
          this.onerror({ error: "no audio" });
        }
        this.onend();
      }
    }
    Object.assign(window, { SpeechRecognition: SimulatedRecognition });
  });
  await page.goto(
    "/boards/" + session.board_id + "#token=" + session.owner_token,
  );
  await expect(page.locator(".live")).toBeVisible();
  const mic = page.getByRole("button", { name: "Voice to sticky note" });
  page.once("dialog", (d) => d.dismiss());
  await mic.click();
  await expect(page.locator(".board-count")).toHaveAttribute("data-count", "0");
  page.once("dialog", (d) => d.accept());
  await mic.click();
  await expect(page.locator(".board-count")).toHaveAttribute("data-count", "1");
  await expect
    .poll(
      async () =>
        (
          await (
            await request.get("/api/boards/" + session.board_id + "/objects", {
              headers: { Authorization: "Bearer " + session.viewer_token },
            })
          ).json()
        ).objects[0]?.text,
    )
    .toBe("Test & plan");
});
test("PNG SVG and PDF downloads", async ({ request, page }) => {
  const session = await (await request.post("/api/eval/session")).json();
  await request.post("/api/boards/" + session.board_id + "/objects", {
    headers: { Authorization: "Bearer " + session.editor_token },
    data: {
      type: "sticky",
      text: "Test & plan",
      x: 200,
      y: 200,
      w: 200,
      h: 150,
    },
  });
  await page.goto(
    "/boards/" + session.board_id + "#token=" + session.owner_token,
  );
  await expect(page.locator(".board-count")).toHaveAttribute("data-count", "1");
  await page.getByRole("button", { name: "Export" }).click();
  for (const ext of ["PNG", "SVG", "PDF"]) {
    const waiting = page.waitForEvent("download", { timeout: 10000 });
    await page.getByRole("button", { name: new RegExp("^" + ext) }).click();
    const file = await waiting;
    expect(file.suggestedFilename()).toBe("mirro." + ext.toLowerCase());
    const data = await readFile(await file.path());
    console.log(ext, data.length, "bytes");
    if (ext === "PNG") {
      expect(data.toString("hex", 0, 8)).toBe("89504e470d0a1a0a");
      expect(data.readUInt32BE(16)).toBe(2560);
    }
    if (ext === "SVG") expect(data.toString()).toContain("Test &amp; plan");
    if (ext === "PDF") {
      expect(data.toString("ascii", 0, 5)).toBe("%PDF-");
      expect(data.includes(Buffer.from("/Subtype /Image"))).toBe(true);
    }
  }
});
