import { expect, test } from "@playwright/test";

/** An ASCII STL of a 20 mm square plate, 5 mm thick, with a 6 mm hole through its middle, as a slicer would save it. */
function plateStl(n = 32, r = 3, gap = false): string {
  const tris: number[][][] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => tris.push([a, b, c], [a, c, d]);
  const edge = (t: number) => {
    const [c, s] = [Math.cos(t), Math.sin(t)];
    const m = Math.max(Math.abs(c), Math.abs(s));
    return [(c / m) * 10, (s / m) * 10];
  };
  for (let i = 0; i < n; i++) {
    const [t0, t1] = [(i / n) * 2 * Math.PI, ((i + 1) / n) * 2 * Math.PI];
    const [p0, p1, q0, q1] = [[r * Math.cos(t0), r * Math.sin(t0)], [r * Math.cos(t1), r * Math.sin(t1)], edge(t0), edge(t1)];
    quad([...p0, 5], [...q0, 5], [...q1, 5], [...p1, 5]);
    quad([...p0, 0], [...p1, 0], [...q1, 0], [...q0, 0]);
    quad([...p0, 0], [...p0, 5], [...p1, 5], [...p1, 0]);
    quad([...q0, 0], [...q1, 0], [...q1, 5], [...q0, 5]);
  }
  const tri = (t: number[][]) => `facet normal 0 0 0\n outer loop\n${t.map((v) => `  vertex ${v.join(" ")}`).join("\n")}\n endloop\nendfacet\n`;
  // With a gap, the first triangle (on the top face) is left out.
  return `solid plate\n${tris
    .slice(gap ? 1 : 0)
    .map(tri)
    .join("")}endsolid plate\n`;
}

test("an imported STL's hole becomes a Hole step you can change", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "plate.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: plateStl(), x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  await expect(page.getByText(/Imported 1 body from plate\.stl.*Recognise features/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("treeitem", { name: /plate/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Recognise features…" }).click();
  const panel = page.getByRole("group", { name: "Recognise features options" });
  await expect(panel.getByRole("checkbox", { name: "6 mm hole, through" })).toBeChecked({ timeout: 30_000 });
  await panel.getByRole("button", { name: /Convert/ }).click();
  await expect(page.getByText("plate is now editable, with 1 hole you can change. The mesh is hidden.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Convert 1/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Hole 1/ }).first()).toBeVisible();
  await expect(page.getByRole("treeitem", { name: /plate \(editable\)/ }).first()).toBeVisible();
  // The editable body is exact: the square less a true 6 mm cylinder.
  await expect(page.getByText("1,858.6 mm³")).toBeVisible({ timeout: 30_000 });
});

// Rebuild (#454): the same plate is a flat outline pushed to a thickness, so it can be made again as a sketch with sizes
// and an Extrude step. Someone who wants a wider plate, not only a different hole, changes the sketch.
test("a flat-sided STL is rebuilt as a sketch and an extrude", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "plate.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: plateStl(), x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  await expect(page.getByText(/Imported 1 body from plate\.stl/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("treeitem", { name: /plate/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Recognise features…" }).click();
  const panel = page.getByRole("group", { name: "Recognise features options" });
  await expect(panel.getByText("This part is a flat outline, 5 mm thick: 4 lines and 1 circle.", { exact: false })).toBeVisible({ timeout: 30_000 });
  await panel.getByRole("button", { name: "Rebuild as a sketch and extrude" }).click();
  await expect(
    page.getByText(
      /plate is now a sketch and an extrude, 5 mm thick\. Open the sketch to change its outline\. Its round hole is a Hole step\. The mesh is hidden\.$/,
    ),
  ).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("button", { name: /^Sketch 1/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Extrude 1/ }).first()).toBeVisible();
  // The round hole is a Hole step of its own, not a circle in the sketch.
  await expect(page.getByRole("button", { name: /^Hole 1/ }).first()).toBeVisible();
  await expect(page.getByRole("treeitem", { name: /plate \(rebuilt\)/ }).first()).toBeVisible();
  // The rebuilt body is exact, as the converted one is: the square less a true 6 mm cylinder.
  await expect(page.getByText("1,858.6 mm³")).toBeVisible({ timeout: 30_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rebuilt.png` });
});

/** An STL of a stepped part: a 40 by 30 base 5 mm thick with a 20 by 10 block 8 mm tall on it. */
function steppedStl(): string {
  const tris: number[][][] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => tris.push([a, b, c], [a, c, d]);
  // On a grid, so every edge is shared by exactly two triangles and the file is a closed solid.
  const [xs, ys] = [
    [0, 5, 25, 40],
    [0, 10, 20, 30],
  ];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const [x0, x1, y0, y1] = [xs[i]!, xs[i + 1]!, ys[j]!, ys[j + 1]!];
      const z = i === 1 && j === 1 ? 13 : 5;
      quad([x0, y0, 0], [x0, y1, 0], [x1, y1, 0], [x1, y0, 0]);
      quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]);
    }
  for (let i = 0; i < 3; i++) {
    quad([xs[i]!, 0, 0], [xs[i + 1]!, 0, 0], [xs[i + 1]!, 0, 5], [xs[i]!, 0, 5]);
    quad([xs[i + 1]!, 30, 0], [xs[i]!, 30, 0], [xs[i]!, 30, 5], [xs[i + 1]!, 30, 5]);
    quad([40, ys[i]!, 0], [40, ys[i + 1]!, 0], [40, ys[i + 1]!, 5], [40, ys[i]!, 5]);
    quad([0, ys[i + 1]!, 0], [0, ys[i]!, 0], [0, ys[i]!, 5], [0, ys[i + 1]!, 5]);
  }
  // The block's four sides.
  quad([5, 10, 5], [25, 10, 5], [25, 10, 13], [5, 10, 13]);
  quad([25, 10, 5], [25, 20, 5], [25, 20, 13], [25, 10, 13]);
  quad([25, 20, 5], [5, 20, 5], [5, 20, 13], [25, 20, 13]);
  quad([5, 20, 5], [5, 10, 5], [5, 10, 13], [5, 20, 13]);
  const tri = (t: number[][]) => `facet normal 0 0 0\n outer loop\n${t.map((v) => `  vertex ${v.join(" ")}`).join("\n")}\n endloop\nendfacet\n`;
  return `solid step\n${tris.map(tri).join("")}endsolid step\n`;
}

test("a stepped STL is rebuilt as a sketch and an extrude for each level", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "step.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: steppedStl(), x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  await expect(page.getByText(/Imported 1 body from step\.stl/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("treeitem", { name: /step/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Recognise features…" }).click();
  const panel = page.getByRole("group", { name: "Recognise features options" });
  await expect(panel.getByText("This part is 2 flat outlines stacked, 13 mm tall.", { exact: false })).toBeVisible({ timeout: 30_000 });
  await panel.getByRole("button", { name: "Rebuild as 2 sketches and extrudes" }).click();
  await expect(page.getByText(/step is now 2 sketches and extrudes, 13 mm tall\. Open a sketch to change its outline\. The mesh is hidden\.$/)).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("button", { name: /^Sketch 2/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Extrude 2/ }).first()).toBeVisible();
  await expect(page.getByRole("treeitem", { name: /step \(rebuilt\)/ }).first()).toBeVisible();
  // One body: the base and the block joined, 40 × 30 × 5 + 20 × 10 × 8.
  await expect(page.getByText("7,600 mm³")).toBeVisible({ timeout: 30_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rebuilt-stepped.png` });
});

/**
 * An STL of a plate drilled two ways: 40 by 30 by 10 mm, with an 8 mm round hole down through it and a square hole,
 * set on its corner, through from front to back. Every edge is shared by two triangles, so it imports as a solid.
 */
function crossDrilledStl(): string {
  type P = number[];
  const tris: P[][] = [];
  // Each triangle is turned to face the way asked.
  const add = (a: P, b: P, c: P, out: P) => {
    const [u, v] = [b.map((x, i) => x - a[i]!), c.map((x, i) => x - a[i]!)];
    const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    tris.push(n[0]! * out[0]! + n[1]! * out[1]! + n[2]! * out[2]! > 0 ? [a, b, c] : [a, c, b]);
  };
  /** A rectangle with a hole in it: each quarter of the hole's rim fans to the corner it faces. */
  const holed = (corners: P[], rim: P[], out: P) => {
    const q = rim.length / 4;
    rim.forEach((p, k) => add(p, rim[(k + 1) % rim.length]!, corners[Math.floor(k / q)]!, out));
    for (let i = 0; i < 4; i++) add(corners[i]!, corners[(i + 1) % 4]!, rim[((i + 1) % 4) * q]!, out);
  };
  const n = 32;
  const ring = (z: number) => Array.from({ length: n }, (_v, k) => [12 + 4 * Math.cos((k / n) * 2 * Math.PI), 15 + 4 * Math.sin((k / n) * 2 * Math.PI), z]);
  // Top and bottom, with the round hole: corners in the order the rim's quarters face them.
  for (const z of [0, 10])
    holed(
      [
        [40, 30, z],
        [0, 30, z],
        [0, 0, z],
        [40, 0, z],
      ],
      ring(z),
      [0, 0, z ? 1 : -1],
    );
  const diamond = (y: number) => [
    [33, y, 5],
    [30, y, 8],
    [27, y, 5],
    [30, y, 2],
  ];
  // Front and back, with the square hole.
  for (const y of [0, 30])
    holed(
      [
        [40, y, 10],
        [0, y, 10],
        [0, y, 0],
        [40, y, 0],
      ],
      diamond(y),
      [0, y ? 1 : -1, 0],
    );
  for (const x of [0, 40]) {
    add([x, 0, 0], [x, 30, 0], [x, 30, 10], [x ? 1 : -1, 0, 0]);
    add([x, 0, 0], [x, 30, 10], [x, 0, 10], [x ? 1 : -1, 0, 0]);
  }
  // The holes' walls face their own middles.
  const [lo, hi] = [ring(0), ring(10)];
  for (let k = 0; k < n; k++) {
    const [a, b, c, d] = [lo[k]!, lo[(k + 1) % n]!, hi[(k + 1) % n]!, hi[k]!];
    const out = [12 - (a[0]! + b[0]!) / 2, 15 - (a[1]! + b[1]!) / 2, 0];
    add(a, b, c, out);
    add(a, c, d, out);
  }
  const [front, back] = [diamond(0), diamond(30)];
  for (let k = 0; k < 4; k++) {
    const [a, b, c, d] = [front[k]!, front[(k + 1) % 4]!, back[(k + 1) % 4]!, back[k]!];
    const out = [30 - (a[0]! + b[0]!) / 2, 0, 5 - (a[2]! + b[2]!) / 2];
    add(a, b, c, out);
    add(a, c, d, out);
  }
  const tri = (t: number[][]) => `facet normal 0 0 0\n outer loop\n${t.map((v) => `  vertex ${v.join(" ")}`).join("\n")}\n endloop\nendfacet\n`;
  return `solid drilled\n${tris.map(tri).join("")}endsolid drilled\n`;
}

// Features on more than one side (#454): the hole through from the front is no part of the outline seen from above,
// so it comes back as its own sketch on the front plane and a cut.
test("an STL drilled from the side is rebuilt with a cut from that side", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "drilled.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: crossDrilledStl(), x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  await expect(page.getByText(/Imported 1 body from drilled\.stl/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("treeitem", { name: /drilled/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Recognise features…" }).click();
  const panel = page.getByRole("group", { name: "Recognise features options" });
  await expect(panel.getByText("This part is a flat outline, 10 mm tall, with 1 cut from the side.", { exact: false })).toBeVisible({ timeout: 30_000 });
  await panel.getByRole("button", { name: "Rebuild as 2 sketches and extrudes" }).click();
  await expect(page.getByText(/drilled is now 2 sketches and extrudes, 10 mm tall\./)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Sketch 2/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Extrude 2/ }).first()).toBeVisible();
  // Exact: the block, less a true 8 mm cylinder, less the square hole (18 mm² by 30 mm).
  await expect(page.getByText("10,957.3 mm³")).toBeVisible({ timeout: 30_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rebuilt-drilled.png` });
});

// Repair, then recognise (#864, #869): a plate whose file has a triangle missing is flagged on import, closed from
// Check geometry, and then converted like a sound one.
test("an STL with a gap is closed from Check geometry, then made editable", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "plate.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: plateStl(32, 3, true), x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  await expect(page.getByText(/plate\.stl has 1 hole, so it is not a solid yet\. Check geometry shows where/)).toBeVisible({ timeout: 30_000 });

  // The import is selected, so the check opens on it.
  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  const card = page.getByRole("group", { name: "Check geometry options" });
  await expect(card.getByText("No, 1 hole")).toBeVisible({ timeout: 30_000 });
  await card.getByRole("button", { name: "Close holes", exact: true }).click();
  await expect(card.getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 30_000 });
  await card.getByRole("button", { name: "Close" }).click();

  await page.getByRole("treeitem", { name: /plate/ }).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Recognise features…" }).click();
  const panel = page.getByRole("group", { name: "Recognise features options" });
  await expect(panel.getByRole("checkbox", { name: "6 mm hole, through" })).toBeChecked({ timeout: 30_000 });
  await panel.getByRole("button", { name: /Convert/ }).click();
  await expect(page.getByText("plate is now editable, with 1 hole you can change. The mesh is hidden.")).toBeVisible();
  await expect(page.getByText("1,858.6 mm³")).toBeVisible({ timeout: 30_000 });
});

// Reduce (#888): an imported mesh thinned to half its triangles is one timeline step, and the body is still a solid.
test("an imported STL is thinned with Reduce, then smoothed", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "plate.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: plateStl(64), x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  await expect(page.getByText(/Imported 1 body from plate\.stl/)).toBeVisible({ timeout: 30_000 });

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Reduce/ }).click();
  const panel = page.getByRole("group", { name: "Reduce options" });
  // The import is selected, so the tool opens on it.
  await expect(panel.getByText("plate")).toBeVisible({ timeout: 20_000 });
  // The panel counts the mesh's triangles, and about how many half of them is.
  const counted = panel.getByRole("status");
  await expect(counted).toHaveText(/^[\d,]+ now, about [\d,]+ after$/);
  await panel.getByRole("button", { name: "OK" }).click();
  await expect(page.getByText("Thinned plate to 50% of its triangles")).toBeVisible();
  const step = page.getByRole("button", { name: /^Reduce 1, plate thinned to 50% of its triangles/ });
  await expect(step).toBeVisible();
  // The step built: it carries no error mark, and the body can still be checked as a closed solid.
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  const card = page.getByRole("group", { name: "Check geometry options" });
  await expect(card.getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 30_000 });

  // Smooth (#890) follows Reduce on the same mesh, as a step of its own, and the body is still sound.
  await page.getByRole("button", { name: /^Smooth/ }).click();
  const smooth = page.getByRole("group", { name: "Smooth options" });
  await expect(smooth.getByText("plate")).toBeVisible({ timeout: 20_000 });
  await expect(smooth.getByRole("status")).toHaveText(/^[\d,]+ now$/);
  await smooth.getByRole("button", { name: "OK" }).click();
  await expect(page.getByText("Smoothed plate, strength 50%")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Smooth 1, plate smoothed, strength 50%/ })).toBeVisible();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  await expect(page.getByRole("group", { name: "Check geometry options" }).getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 30_000 });
});

/** Two cubes, 10 and 6 mm, 20 mm apart, in one STL solid: a download that is two parts in one file. */
function kitStl(): string {
  const cube = (size: number, x: number) => {
    const c = (i: number) => [x + (i & 1 ? size : 0), i & 2 ? size : 0, i & 4 ? size : 0];
    return [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ].flatMap(([a, b, d, e]) => [
      [c(a!), c(b!), c(d!)],
      [c(a!), c(d!), c(e!)],
    ]);
  };
  const tri = (t: number[][]) => `facet normal 0 0 0\n outer loop\n${t.map((v) => `  vertex ${v.join(" ")}`).join("\n")}\n endloop\nendfacet\n`;
  return `solid kit\n${[...cube(10, 0), ...cube(6, 30)].map(tri).join("")}endsolid kit\n`;
}

test("an STL holding two parts is separated into a body for each", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "kit.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: kitStl(), x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  await expect(page.getByRole("treeitem", { name: /^kit/ })).toBeVisible({ timeout: 30_000 });

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Separate/ }).click();
  const panel = page.getByRole("group", { name: "Separate options" });
  // The import is selected, so the tool opens on it and counts its pieces before OK can be pressed.
  await expect(panel.getByRole("status")).toHaveText("2", { timeout: 30_000 });
  await panel.getByRole("button", { name: "OK" }).click();
  await expect(page.getByText("Separated kit into 2 bodies")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Separate 1, kit into 2 bodies, one for each piece/ })).toBeVisible();
  // Both bodies are in the browser, and the new one checks as a sound solid of its own.
  await expect(page.getByRole("treeitem", { name: /^kit \(2\)/ })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("treeitem", { name: /^kit \(2\)/ }).click();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  const card = page.getByRole("group", { name: "Check geometry options" });
  // Exact: while the check runs, its note names the body too.
  await expect(card.getByText("kit (2)", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(card.getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 30_000 });
});

/** A 10 mm cube saved face by face, each face 0.003 mm short of the cube's edges: seams that almost meet. */
function looseCubeStl(): string {
  const tris: number[][][] = [];
  for (const [n, u, v] of [
    [0, 1, 2],
    [1, 2, 0],
    [2, 0, 1],
  ])
    for (const side of [0, 10]) {
      const p = (a: number, b: number) => {
        const q = [0, 0, 0];
        q[n!] = side;
        q[u!] = a ? 9.997 : 0.003;
        q[v!] = b ? 9.997 : 0.003;
        return q;
      };
      const quad = [p(0, 0), p(1, 0), p(1, 1), p(0, 1)];
      const order = side ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      tris.push(
        order.slice(0, 3).map((i) => quad[i]!),
        order.slice(3).map((i) => quad[i]!),
      );
    }
  const tri = (t: number[][]) => `facet normal 0 0 0\n outer loop\n${t.map((v) => `  vertex ${v.join(" ")}`).join("\n")}\n endloop\nendfacet\n`;
  return `solid cube\n${tris.map(tri).join("")}endsolid cube\n`;
}

// Weld (#865): an STL whose faces almost meet is found open by Check geometry, welded from the card, and is then sound.
test("an STL whose seams almost meet is welded shut from Check geometry", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "cube.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: looseCubeStl(), x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  await expect(page.getByRole("treeitem", { name: /^cube/ })).toBeVisible({ timeout: 30_000 });

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  const card = page.getByRole("group", { name: "Check geometry options" });
  await card.getByRole("button", { name: "Weld seams" }).click({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Weld 1, Corners of cube within 0\.01 mm made one/ })).toBeVisible();
  await expect(card.getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 30_000 });
});

/** A 20 x 4 x 4 mm bar (times `by`) as 12 long thin triangles. */
function barStl(by = 1): string {
  const c = (i: number) => [i & 1 ? 20 * by : 0, i & 2 ? 4 * by : 0, i & 4 ? 4 * by : 0];
  const tris = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ].flatMap(([a, b, d, e]) => [
    [c(a!), c(b!), c(d!)],
    [c(a!), c(d!), c(e!)],
  ]);
  const tri = (t: number[][]) => `facet normal 0 0 0\n outer loop\n${t.map((v) => `  vertex ${v.join(" ")}`).join("\n")}\n endloop\nendfacet\n`;
  return `solid bar\n${tris.map(tri).join("")}endsolid bar\n`;
}

// Remesh (#889): an STL of long thin triangles is rebuilt in even ones from the Mesh group's drop-down, and stays sound.
test("an STL of long thin triangles is rebuilt with Remesh", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "bar.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: barStl(), x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  await expect(page.getByText(/Imported 1 body from bar\.stl/)).toBeVisible({ timeout: 30_000 });

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("banner").getByRole("button", { name: "Mesh", exact: true }).click();
  await page
    .getByRole("menu", { name: "Mesh tools" })
    .getByRole("menuitem", { name: /^Remesh/ })
    .click();
  const panel = page.getByRole("group", { name: "Remesh options" });
  await expect(panel.getByText("bar")).toBeVisible({ timeout: 20_000 });
  await panel.getByRole("button", { name: "OK" }).click();
  await expect(page.getByText("Rebuilt bar in even triangles, edges about 2 mm")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Remesh 1, bar rebuilt in even triangles, edges about 2 mm/ })).toBeVisible();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  await expect(page.getByRole("group", { name: "Check geometry options" }).getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 60_000 });
});

// Scale (#894, #160): an STL drawn in inches arrives 25.4 times too small; the import says so and where to go, Scale
// puts it right and it stays sound.
test("an STL drawn in inches is scaled to millimetres", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "bar.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: barStl(0.25), x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  await expect(
    page.getByText("bar.stl is only 5 mm across. If it was drawn in inches, Scale in the Surface tab's Mesh group makes it 25.4 times bigger."),
  ).toBeVisible({
    timeout: 30_000,
  });

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("banner").getByRole("button", { name: "Mesh", exact: true }).click();
  await page
    .getByRole("menu", { name: "Mesh tools" })
    .getByRole("menuitem", { name: /^Scale/ })
    .click();
  const panel = page.getByRole("group", { name: "Scale options" });
  await expect(panel.getByText("bar", { exact: true })).toBeVisible({ timeout: 20_000 });
  await panel.getByRole("button", { name: "OK" }).click();
  await expect(page.getByText("Scaled bar to 2540% of its size")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Scale 1, bar scaled to 2540% of its size/ })).toBeVisible();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  await expect(page.getByRole("group", { name: "Check geometry options" }).getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 60_000 });
});

// Check before export (#869): exporting a mesh with a gap to STL warns that it may print wrong, and takes you to the check.
test("exporting an STL with a gap warns, and offers Check geometry", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "plate.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: plateStl(32, 3, true), x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  await expect(page.getByText(/plate\.stl has 1 hole, so it is not a solid yet/)).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Export…/ }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByRole("button", { name: "STL" }).click();
  await expect(dialog.getByText("plate has gaps, so a slicer may print it wrong. You can still export.")).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByRole("button", { name: "Export", exact: true })).toBeEnabled({ timeout: 30_000 });
  await dialog.getByRole("button", { name: "Check geometry" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Check geometry options" }).getByText("No, 1 hole")).toBeVisible({ timeout: 30_000 });
});
