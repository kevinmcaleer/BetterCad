import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

// Close the page ourselves: SwiftShader can leave the context's own close waiting long enough to stall the next test.
test.afterEach(async ({ page }) => page.close());

/**
 * The Render view opens stopped: press Start. The path tracer's first look can freeze a software GPU's page while its
 * shader builds, so both steps wait long.
 */
const T0 = Date.now();
const lap = (what: string) =>
  console.log(`DIAG ${test.info().title.slice(0, 30)} r${test.info().repeatEachIndex} ${what} @${((Date.now() - T0) / 1000).toFixed(1)}s`);
async function startRender(page: import("@playwright/test").Page) {
  lap("start");
  const bar = page.getByRole("group", { name: "Render options" });
  await expect(bar.getByRole("status")).toHaveText("Press Start to render", { timeout: 200_000 });
  lap("press start shown");
  await bar.getByRole("button", { name: "Start rendering" }).click({ timeout: 200_000 });
  lap("clicked start");
}

/** Render (#197): a path-traced picture over the view. Esc goes back to modelling. */
test("Render switches the view to a path-traced picture, and Esc goes back", async ({ page }) => {
  test.setTimeout(480_000);
  await page.addInitScript(() => ((window as unknown as { __bcRenderMax: number }).__bcRenderMax = 2));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.getByRole("group", { name: "View cube" }).getByRole("button", { name: "Fit", exact: true }).waitFor();

  await page.keyboard.press("Shift+R");
  await startRender(page);
  const bar = page.getByRole("group", { name: "Render options" });
  // On a software GPU (SwiftShader in CI) the path tracer's shader takes over a minute to build, and the whole page
  // is frozen while it does: every check made in that time stalls with it and runs out of its own short timeout. So
  // wait for the finished picture first, then check the rest; nothing below runs during a freeze.
  await expect(bar.getByRole("status")).toHaveText("2 of 2 samples", { timeout: 200_000 });
  await expect(page.getByRole("img", { name: /Rendered picture of the model/ })).toBeVisible();
  await expect(page.getByRole("group", { name: "View cube" }).getByRole("button", { name: "Fit", exact: true })).toBeHidden();

  // The render has its own view cube, turning the picture; the modelling view comes back looking the same way.
  const cube = page.getByRole("group", { name: "View cube" });
  await expect(cube).toHaveCount(1);
  await cube.getByRole("button", { name: "Look from the top" }).click({ force: true });
  await expect(bar.getByRole("status")).toHaveText("2 of 2 samples", { timeout: 120_000 });

  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole("img", { name: /Rendered picture/ })).toHaveCount(0);
  await expect(page.getByRole("application", { name: /3D view/ })).toHaveAttribute("data-view", "top");
  await expect(page.getByRole("group", { name: "View cube" }).getByRole("button", { name: "Fit", exact: true })).toBeVisible();

  // Paper white from the render's own bar. Paper builds the path tracer's shader again, which freezes a
  // software GPU's page for over a minute (more on a busy runner), so wait for the finished picture, then check it.
  await page.keyboard.press("Shift+R");
  await startRender(page);
  await bar.getByRole("button", { name: "Paper" }).click();
  await expect(bar.getByRole("status")).toHaveText("2 of 2 samples", { timeout: 240_000 });
  await expect(bar.getByRole("button", { name: "Paper" })).toHaveAttribute("aria-pressed", "true");
  // The render's cube has the house too: home is the corner view, so the top view is left behind.
  await cube.hover({ force: true });
  await cube.getByRole("button", { name: "Go home" }).click({ force: true });
  await bar.getByRole("button", { name: "Done" }).click();
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole("application", { name: /3D view/ })).not.toHaveAttribute("data-view", "top");
});

/** The middle of the render canvas, averaged: is the box there coloured or paper white? */
async function middleColour(page: import("@playwright/test").Page): Promise<[number, number, number]> {
  return page.locator(".bc-render-canvas").evaluate((el: HTMLCanvasElement) => {
    const c = document.createElement("canvas");
    c.width = c.height = 8;
    const g = c.getContext("2d")!;
    g.drawImage(el, el.width * 0.45, el.height * 0.45, el.width * 0.1, el.height * 0.1, 0, 0, 8, 8);
    const d = g.getImageData(0, 0, 8, 8).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k];
    return sum.map((v) => v / 64) as [number, number, number];
  });
}

test("switching an open render to Paper drops the colours", async ({ page }) => {
  // Two renders on a software GPU: each wait below can take its whole time, so the test allows for both.
  test.setTimeout(560_000);
  await page.addInitScript(() => ((window as unknown as { __bcRenderMax: number }).__bcRenderMax = 2));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.getByRole("group", { name: "Colour" }).getByRole("button", { name: "Orange" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+R");
  await startRender(page);
  const bar = page.getByRole("group", { name: "Render options" });
  const status = bar.getByRole("status");
  await expect(status).toHaveText("2 of 2 samples", { timeout: 200_000 });
  lap("first done");
  const [r, , b] = await middleColour(page);
  lap(`colour ${r} ${b}`);
  expect(r - b).toBeGreaterThan(60);

  await bar.getByRole("button", { name: "Paper" }).click({ force: true });
  lap("paper clicked");
  const iv = setInterval(
    () =>
      void Promise.race([
        page.evaluate(
          () =>
            document.querySelector(".bc-render-bar [role=status]")?.textContent +
            " paper=" +
            document.querySelector(".bc-render-bar [aria-pressed=true]")?.textContent,
        ),
        new Promise((r) => setTimeout(() => r("FROZEN"), 9000)),
      ])
        .then((t) => lap(`tick ${t}`))
        .catch(() => {}),
    10_000,
  );
  // Paper builds the path tracer's shader again, freezing a software GPU's page for a minute or more, so don't wait
  // for the count to drop first (that check can stall past its own timeout): wait for a finished picture in paper.
  // 200 s ran out on a busy runner (2026-12-22, PR #1017, which does not touch the renderer), so it gets 320 s.
  await expect
    .poll(async () => (await status.textContent()) === "2 of 2 samples" && (([pr, , pb]) => pr - pb)(await middleColour(page)) < 30, {
      timeout: 320_000,
    })
    .toBe(true);
  clearInterval(iv);
  lap("paper done");
});

test("Save image saves the picture already rendered, without rendering it again", async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    (window as unknown as { __bcRenderMax: number }).__bcRenderMax = 2;
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.keyboard.press("Shift+R");
  await startRender(page);
  const bar = page.getByRole("group", { name: "Render options" });
  await expect(bar.getByRole("status")).toHaveText("2 of 2 samples", { timeout: 200_000 });
  const shown = await page.locator(".bc-render-canvas").evaluate((el: HTMLCanvasElement) => el.toDataURL("image/png"));

  const download = page.waitForEvent("download");
  await bar.getByRole("button", { name: "Save image" }).click({ force: true });
  await page.getByRole("menuitem", { name: "View size", exact: true }).click({ force: true });
  const saved = `data:image/png;base64,${(await readFile(await (await download).path())).toString("base64")}`;
  await expect(bar.getByRole("status")).toHaveText("2 of 2 samples");

  // Two samples are grainy, so a fresh render would differ pixel by pixel; the saved file is the very same picture.
  const diff = await page.evaluate(
    async ([a, b]) => {
      const pixels = async (url: string) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext("2d")!;
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, c.width, c.height).data;
      };
      const [p, q] = [await pixels(a), await pixels(b)];
      if (p.length !== q.length) return 255;
      let sum = 0;
      for (let i = 0; i < p.length; i++) sum += Math.abs(p[i] - q[i]);
      return sum / p.length;
    },
    [shown, saved],
  );
  expect(diff).toBeLessThan(1);
});

test("Save image at a bigger size asks where to save straight away, while the click still counts", async ({ page }) => {
  test.setTimeout(480_000);
  await page.addInitScript(() => {
    (window as unknown as { __bcRenderMax: number }).__bcRenderMax = 2;
    // Like Chrome, the picker only opens straight after a click. Chrome allows a few seconds, more than a render
    // takes here, so this asks for it within 300 ms of the click: before the picture is made, not after.
    let clicked = 0;
    window.addEventListener("pointerup", () => (clicked = performance.now()), true);
    (window as unknown as Record<string, unknown>).showSaveFilePicker = async (o: { suggestedName: string }) => {
      if (performance.now() - clicked > 300) throw new DOMException("Must be handling a user gesture to show a file picker.", "SecurityError");
      return {
        name: o.suggestedName,
        createWritable: async () => ({ write: async () => {}, close: async () => {} }),
      };
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.keyboard.press("Shift+R");
  await startRender(page);
  const bar = page.getByRole("group", { name: "Render options" });
  await expect(bar.getByRole("status")).toHaveText("2 of 2 samples", { timeout: 200_000 });
  await bar.getByRole("button", { name: "Save image" }).click({ force: true });
  await page.getByRole("menuitem", { name: "Twice the view size" }).click({ force: true });
  // The bigger picture is path traced again at twice the size: on a busy CI runner's software WebGL that can take
  // over 200 s, so it gets the time the first render may leave over.
  await expect(page.getByText(/Saved .* 2x\.png/)).toBeVisible({ timeout: 360_000 });
});

test("a rendered box at a fixed sample count @visual", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 900, height: 600 });
  await page.addInitScript(() => ((window as unknown as { __bcRenderMax: number }).__bcRenderMax = 4));
  // The path tracer draws its sample pattern from Math.random: seed it, so the grain is the same on every run.
  await page.addInitScript(() => {
    let a = 0x9e3779b9;
    Math.random = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.getByRole("group", { name: "Colour" }).getByRole("button", { name: "Orange" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+R");
  await startRender(page);
  await expect(page.getByRole("group", { name: "Render options" }).getByRole("status")).toHaveText("4 of 4 samples", { timeout: 200_000 });
  // Four samples are grainy, so compare the picture shrunk to 60 × 40: halving it
  // step by step averages each pixel with its neighbours, which keeps the shape, colour and shadow and drops the grain.
  // Some grain survives along the box's edges (3% of pixels on one run), so allow 5%: a wrong shape, colour or
  // shadow moves far more.
  const url = await page.locator(".bc-render-canvas").evaluate((el: HTMLCanvasElement) => {
    let src: HTMLCanvasElement = el;
    while (src.width > 120) {
      const half = document.createElement("canvas");
      half.width = Math.max(60, Math.round(src.width / 2));
      half.height = Math.max(40, Math.round(src.height / 2));
      const g = half.getContext("2d")!;
      g.imageSmoothingQuality = "high";
      g.drawImage(src, 0, 0, half.width, half.height);
      src = half;
    }
    const out = document.createElement("canvas");
    out.width = 60;
    out.height = 40;
    const g = out.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(src, 0, 0, 60, 40);
    return out.toDataURL("image/png");
  });
  expect(Buffer.from(url.split(",")[1], "base64")).toMatchSnapshot("render-box.png", { maxDiffPixelRatio: 0.05, threshold: 0.1 });
});

/** Draw on: embers trace the model's edges in neon, ghosts fill the faces and the model ends solid. */
test("Draw on plays the glowing build-up over the Render view, and Esc leaves it first", async ({ page }) => {
  test.setTimeout(480_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Open the bracket sample" }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.keyboard.press("Shift+R");
  const bar = page.getByRole("group", { name: "Render options" });
  await expect(bar.getByRole("status")).toHaveText("Press Start to render", { timeout: 200_000 });
  await page.getByRole("button", { name: /^Draw on/ }).click({ timeout: 200_000 });
  await expect(page.getByRole("img", { name: "Draw on: the model drawn in glowing lines" })).toBeVisible({ timeout: 60_000 });
  await expect(bar.getByRole("status")).toHaveText(/^Draw on, [\d.]+ s of [\d.]+ s$/, { timeout: 60_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("img", { name: /Draw on/ })).toHaveCount(0);
  await expect(bar).toBeVisible();
});

/** Camera moves: an orbit turns the render's camera round the middle of the model on its own clock. */
test("a camera move orbits the Render view's camera round the model, and Esc stops it", async ({ page }) => {
  test.setTimeout(480_000);
  await page.addInitScript(() => ((window as unknown as { __bcRenderMax: number }).__bcRenderMax = 2));
  await page.goto("/");
  await page.getByRole("button", { name: "Open the bracket sample" }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.keyboard.press("Shift+R");
  const bar = page.getByRole("group", { name: "Render options" });
  await expect(bar.getByRole("status")).toHaveText("Press Start to render", { timeout: 200_000 });
  const picture = page.getByRole("img", { name: /^Rendered picture/ });
  const before = await picture.getAttribute("data-look");
  await page.getByRole("button", { name: "Camera move: none" }).click({ timeout: 200_000 });
  await page.getByRole("menuitemradio", { name: "Orbit", exact: true }).click();
  await expect(bar.getByRole("status")).toHaveText(/^Orbit, [\d.]+ s of 10 s$/, { timeout: 60_000 });
  // The camera turns.
  await expect.poll(() => picture.getAttribute("data-look"), { timeout: 60_000 }).not.toBe(before);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Camera move: none" })).toBeVisible();
  await expect(bar).toBeVisible();
});

/** Video render: the camera move path-traced frame by frame and saved as a video. */
test("Video render path-traces a camera move's frames and saves a video", async ({ page }) => {
  // Path tracing without a graphics card is slow, and slower still beside another worker's kernel-heavy test: the three
  // frames have run past six minutes on a CI runner (PRs #973 and #1016) against half a minute on a desk machine.
  test.setTimeout(840_000);
  await page.addInitScript(() => {
    Object.assign(window, { __bcRenderMax: 1, __bcVideoFrames: 3 });
    (window as unknown as Record<string, unknown>).showSaveFilePicker = async (o: { suggestedName: string }) => ({
      name: o.suggestedName,
      createWritable: async () => ({
        write: async (d: BlobPart) => {
          const bytes = new Uint8Array(await new Blob([d]).arrayBuffer());
          (window as unknown as { __bcSavedVideo: number[] }).__bcSavedVideo = [...bytes.slice(0, 12)];
        },
        close: async () => {},
      }),
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Open the bracket sample" }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.keyboard.press("Shift+R");
  const bar = page.getByRole("group", { name: "Render options" });
  await expect(bar.getByRole("status")).toHaveText("Press Start to render", { timeout: 200_000 });
  await page.getByRole("button", { name: /^Play: / }).click({ timeout: 200_000 });
  await page.getByRole("menuitemradio", { name: "Video render" }).click();
  await expect(bar.getByRole("status")).toHaveText(/^Rendering the video, frame \d of 3/, { timeout: 200_000 });
  // Bars for the frame in hand and the whole video, and the frame clearing over the picture.
  await expect(bar.getByRole("progressbar", { name: "This frame" })).toBeVisible();
  await expect(bar.getByRole("progressbar", { name: "Whole video" })).toBeVisible();
  await expect(page.getByRole("img", { name: "The video frame being rendered" })).toBeVisible();
  // It keeps going in the background once you leave the Render view: Esc puts the move away, then leaves.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  await expect(page.getByText(/Saved .* orbit render\.(mp4|webm)/)).toBeVisible({ timeout: 600_000 });
  const head = await page.evaluate(() => (window as unknown as { __bcSavedVideo: number[] }).__bcSavedVideo);
  // An MP4 says "ftyp" at byte 4; a WebM starts with the EBML magic number.
  const ftyp = String.fromCharCode(...head.slice(4, 8)) === "ftyp";
  const ebml = head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
  expect(ftyp || ebml).toBe(true);
});
