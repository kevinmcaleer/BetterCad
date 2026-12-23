import type { Page } from "@playwright/test";

/**
 * Drops a binary STL of a ball of radius `r` mm on the view, where it lands standing on the floor at the origin: `bands` rings of `slices`
 * triangles pairs. 226 by 224 is 100,800 triangles. `open` leaves the top that many rings off, so the ball has one hole. Hands back how many
 * triangles it has.
 */
export async function dropBall(page: Page, r = 20, bands = 226, slices = 224, name = "ball.stl", open = 0): Promise<number> {
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  return page.evaluate(
    ({ x, y, r, bands, slices, name, open }) => {
      const at = (i: number, j: number) => {
        const a = (Math.PI * i) / bands;
        const b = (2 * Math.PI * (j % slices)) / slices;
        return [r * Math.sin(a) * Math.cos(b), r * Math.sin(a) * Math.sin(b), r + r * Math.cos(a)];
      };
      const tris: number[][][] = [];
      for (let i = open; i < bands; i++)
        for (let j = 0; j < slices; j++) {
          if (i > 0) tris.push([at(i, j), at(i + 1, j), at(i, j + 1)]);
          if (i < bands - 1) tris.push([at(i, j + 1), at(i + 1, j), at(i + 1, j + 1)]);
        }
      const out = new DataView(new ArrayBuffer(84 + 50 * tris.length));
      out.setUint32(80, tris.length, true);
      tris.forEach((t, k) => t.forEach((p, c) => p.forEach((v, d) => out.setFloat32(84 + 50 * k + 12 + 12 * c + 4 * d, v, true))));
      const dt = new DataTransfer();
      dt.items.add(new File([out.buffer], name));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
      return tris.length;
    },
    { x: box.x + box.width / 2, y: box.y + box.height / 2, r, bands, slices, name, open },
  );
}
