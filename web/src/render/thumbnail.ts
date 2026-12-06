/**
 * A saved model's thumbnail from the path tracer: a few samples in Studio light, framed from the default view. It
 * loads with the renderer, apart from the shell, and runs after a save has gone, so saving never waits for it.
 */
import { Box3, Vector3 } from "three";
import { PathRender, type RenderBody } from "./pathRender";
import { DEFAULT_CAMERA, boxCorners, fitPoints } from "../viewport/camera";

export const THUMB_SAMPLES = 10;
/** Past this the browser is too slow to render well, and the shaded thumbnail stays. */
const GIVE_UP_MS = 20_000;

export interface ThumbnailOptions {
  width?: number;
  height?: number;
  samples?: number;
  timeout?: number;
}

/** The bodies' bounds in BetterCad's own Z-up space. */
function bounds(bodies: RenderBody[]): Box3 {
  const box = new Box3();
  const v = new Vector3();
  for (const b of bodies) {
    const p = b.mesh.positions;
    for (let i = 0; i < p.length; i += 3) box.expandByPoint(v.set(p[i]!, p[i + 1]!, p[i + 2]!).applyMatrix4(b.matrix));
  }
  return box;
}

/** A saved model's pictures: the small thumbnail for cards and rows, and a large one for the peek in My models. */
export interface Pictures {
  thumbnail: string;
  picture?: string;
}

/** The peek's picture: as wide as a window on a big screen, so it stays sharp when it fills the peek. */
export const PICTURE_SIZE = { width: 1600, height: 1000 };
/** More samples for the large picture, which isn't shrunk four to one to hide the grain. */
const PICTURE_SAMPLES = 24;

/**
 * JPEG data URLs of the bodies, or null when there is nothing to draw, the browser has no WebGL2, or it takes too
 * long. The large picture and the thumbnail come from one render; when that is too slow for this browser, only the
 * thumbnail is rendered, as before. Each call makes its own WebGL context and gives it back.
 */
export async function renderThumbnail(bodies: RenderBody[], o: ThumbnailOptions = {}): Promise<Pictures | null> {
  const { width = 320, height = 200, samples = THUMB_SAMPLES, timeout = GIVE_UP_MS } = o;
  const box = bounds(bodies);
  if (box.isEmpty()) return null;
  const big = await render(bodies, box, PICTURE_SIZE.width, PICTURE_SIZE.height, o.samples ?? PICTURE_SAMPLES, timeout);
  if (big) {
    const [thumbnail, picture] = await Promise.all([jpeg(big, width, height), jpeg(big, PICTURE_SIZE.width, PICTURE_SIZE.height, 0.82)]);
    return { thumbnail, picture };
  }
  // Rendered at twice the size and shrunk: each pixel averages four, which takes the grain out of a few samples.
  const small = await render(bodies, box, width * 2, height * 2, samples, timeout);
  return small ? { thumbnail: await jpeg(small, width, height) } : null;
}

/** One path-traced PNG framed from the default view, or null when it can't be made in time. */
async function render(bodies: RenderBody[], box: Box3, width: number, height: number, samples: number, timeout: number): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  let pr: PathRender;
  try {
    pr = new PathRender(canvas);
  } catch {
    return null;
  }
  const until = performance.now() + timeout;
  try {
    pr.maxSamples = samples;
    pr.setBodies(bodies);
    pr.setPreset("studio");
    pr.setStyle("finishes");
    pr.setCamera(fitPoints(DEFAULT_CAMERA, boxCorners(box.min.toArray(), box.max.toArray()), width, height));
    return await pr.snapshot(width, height, samples, () => {
      if (performance.now() > until) throw new Error("Too slow");
    });
  } catch {
    return null;
  } finally {
    pr.dispose();
    pr.renderer.forceContextLoss();
  }
}

/** Shrinks the render to a size, as a JPEG: a tenth the size of a PNG and the same to look at. */
async function jpeg(png: Blob, width: number, height: number, quality = 0.85): Promise<string> {
  const img = await createImageBitmap(png);
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, width, height);
  img.close();
  return c.toDataURL("image/jpeg", quality);
}
