/**
 * Copies made by one Pattern (a track's links, a row of standoffs) go to kevsrobots as one part: one STL of them all,
 * where they sit, so the project's build and assembly steps say "fit the track" once instead of once a link. The
 * piece's own STL is still the one to print, as many times as there are copies.
 */
import { boxCentre, placeOnBed, readStl, writeStl } from "@bettercad/kernel/mesh-files";
import type { ModelDoc } from "../state/document";

type V3 = [number, number, number];

/** A part as the assembly places it: its STL, its middle (mm) and its turn from the STL (roll, pitch, yaw °). */
export interface PlacedCopy {
  id?: string;
  name: string;
  file: string;
  position: V3;
  rotation?: V3;
}

/** One pattern's copies, as one part. */
export interface CopyGroup {
  /** The pattern step. */
  feature: string;
  name: string;
  /** The STL of every copy, where it sits. */
  file: string;
  /** Its middle at home (mm). */
  position: V3;
  /** The copies' ids, the piece first. */
  parts: string[];
  /** The piece's STL, to print `count` times. */
  pieces: { file: string; count: number };
}

/** The pattern and mirror steps whose copies stay separate bodies (not joined onto the body they copy). */
function patterns(doc: ModelDoc, upTo: number) {
  return doc.features
    .slice(0, upTo)
    .filter((f): f is Extract<ModelDoc["features"][number], { type: "pattern" }> => f.type === "pattern" && !f.suppressed && !f.join);
}

/**
 * Which placed parts each pattern made, with the body they're copies of. A group needs two or more of them, all
 * printed from one STL and in one component, so they move as one. A mirror makes a group only of a whole group
 * mirrored (the other side's track): a left and a right part on their own are fitted one at a time.
 */
export function copyGroups(
  doc: ModelDoc,
  upTo: number,
  placed: PlacedCopy[],
  linkOf: (id: string) => string | undefined,
): Omit<CopyGroup, "file" | "position">[] {
  const byId = new Map(placed.filter((p) => p.id).map((p) => [p.id!, p]));
  const groupOf = new Map<string, number>();
  const out: Omit<CopyGroup, "file" | "position">[] = [];
  const add = (feature: string, name: string, ids: string[]) => {
    const members = ids.map((id) => byId.get(id)!);
    const file = members[0]!.file;
    const link = linkOf(ids[0]!);
    if (ids.length < 2 || members.some((m) => m.file !== file) || ids.some((id) => linkOf(id) !== link)) return;
    for (const id of ids) groupOf.set(id, out.length);
    out.push({ feature, name: `${name} (${ids.length} × ${members[0]!.name})`, parts: ids, pieces: { file, count: ids.length } });
  };
  for (const f of patterns(doc, upTo)) {
    const prefix = `${f.id}.`;
    // Copy ids are "<step>.<body it copies>.<k>".
    const sources = new Map<string, string[]>();
    for (const id of byId.keys()) {
      if (!id.startsWith(prefix) || groupOf.has(id)) continue;
      const from = id.slice(prefix.length, id.lastIndexOf("."));
      if (from && byId.has(from)) sources.set(from, [...(sources.get(from) ?? []), id]);
    }
    if (f.kind === "mirror") {
      const of = new Set([...sources.keys()].map((from) => groupOf.get(from)));
      for (const g of of) {
        if (g === undefined) continue;
        const whole = out[g]!.parts.every((id) => sources.has(id));
        if (whole)
          add(
            f.id,
            f.name,
            out[g]!.parts.flatMap((id) => sources.get(id)!),
          );
      }
      continue;
    }
    for (const [from, copies] of sources) if (!groupOf.has(from)) add(f.id, f.name, [from, ...copies]);
  }
  return out;
}

const RAD = Math.PI / 180;

/** R = Rz(yaw) Ry(pitch) Rx(roll), row by row. */
function turn([roll, pitch, yaw]: V3): number[] {
  const [cx, sx, cy, sy, cz, sz] = [
    Math.cos(roll * RAD),
    Math.sin(roll * RAD),
    Math.cos(pitch * RAD),
    Math.sin(pitch * RAD),
    Math.cos(yaw * RAD),
    Math.sin(yaw * RAD),
  ];
  return [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx, sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx, -sy, cy * sx, cy * cx];
}

/**
 * Every copy of the piece where it sits, as one STL on the bed, and the middle it goes at. Each copy is the piece's
 * STL turned about its middle and moved to the copy's middle, as kevsrobots places a part.
 */
export function placeCopies(name: string, piece: ArrayBuffer, copies: { position: V3; rotation?: V3 }[]): { data: ArrayBuffer; position: V3 } {
  const t = readStl(piece);
  const mid = boxCentre([{ name, triangles: t }]) ?? [0, 0, 0];
  const all = new Float32Array(t.length * copies.length);
  copies.forEach((c, k) => {
    const r = turn(c.rotation ?? [0, 0, 0]);
    for (let i = 0; i < t.length; i += 3) {
      const x = t[i]! - mid[0],
        y = t[i + 1]! - mid[1],
        z = t[i + 2]! - mid[2];
      const o = k * t.length + i;
      all[o] = r[0]! * x + r[1]! * y + r[2]! * z + c.position[0];
      all[o + 1] = r[3]! * x + r[4]! * y + r[5]! * z + c.position[1];
      all[o + 2] = r[6]! * x + r[7]! * y + r[8]! * z + c.position[2];
    }
  });
  const position = (boxCentre([{ name, triangles: all }]) ?? [0, 0, 0]).map((v) => Math.round(v * 1000) / 1000) as V3;
  return { data: writeStl(name, placeOnBed([{ name, triangles: all }])), position };
}
