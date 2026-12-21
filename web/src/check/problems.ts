import type { GeometryReport } from "@bettercad/kernel";
import type { MeshProblem, MeshProblemKind, MeshReport } from "@bettercad/kernel/check";

const n = (count: number, one: string, many: string) => (count === 1 ? `1 ${one}` : `${count.toLocaleString("en-GB")} ${many}`);

/** Each kind of problem in plain words: its name with the count, why it matters, and the CAD word for the tooltip. */
export const PROBLEMS: Record<MeshProblemKind, { name: (count: number) => string; why: string; term: string }> = {
  hole: {
    name: (c) => n(c, "hole", "holes"),
    why: "The skin is open here, so the part has no inside. It can't be combined, and a slicer may close it the wrong way.",
    term: "Open edges",
  },
  flipped: {
    name: (c) => n(c, "face pointing inwards", "faces pointing inwards"),
    why: "These face the other way from the faces beside them. A slicer can read them as gaps.",
    term: "Flipped normals",
  },
  insideOut: {
    name: (c) => (c === 1 ? "Inside out" : `${c} shells inside out`),
    why: "Every face points inwards, so the volume reads as less than nothing.",
    term: "Inverted shell",
  },
  manyEdge: {
    name: (c) => n(c, "edge shared by too many faces", "edges shared by too many faces"),
    why: "More than two faces meet along these, so there is no clear inside and outside.",
    term: "Non-manifold edges",
  },
  pinch: {
    name: (c) => n(c, "pinched corner", "pinched corners"),
    why: "Two parts of the skin touch at a single point and nowhere round it.",
    term: "Non-manifold corners",
  },
  sliver: {
    name: (c) => n(c, "flat triangle", "flat triangles"),
    why: "Triangles with no area. They add nothing and can upset a repair.",
    term: "Degenerate triangles",
  },
  duplicate: {
    name: (c) => n(c, "repeated triangle", "repeated triangles"),
    why: "The same triangle is in the file more than once.",
    term: "Duplicate triangles",
  },
  loose: {
    name: (c) => n(c, "loose bit", "loose bits"),
    why: "Small pieces apart from the part, far smaller than it. Often leftovers.",
    term: "Small disconnected shells",
  },
};

/** What a clean check looked for, for the line that says nothing is wrong. */
export const CHECKED = "holes, faces pointing inwards, edges shared by too many faces, pinched corners, flat and repeated triangles, and loose bits";

/** The three quick answers, each with its plain reading. */
const list = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? ""));

/** What importing already put right, so nobody hunts for a fault the body no longer has. */
export function tidiedNote(t: NonNullable<GeometryReport["tidied"]>): string {
  const did = [
    ...(t.flipped ? [`turned ${n(t.flipped, "face", "faces")} that pointed inwards`] : []),
    ...(t.insideOut ? ["turned the part the right way out"] : []),
  ];
  return `Importing already ${list(did)}. The file itself still has ${t.flipped + t.insideOut === 1 ? "that fault" : "those faults"}.`;
}

/** Why an import with no gaps is still not a solid. */
export function unsewnNote(u: NonNullable<GeometryReport["unsewn"]>): string {
  const has = [
    ...(u.repeated ? [n(u.repeated, "triangle twice", "triangles twice")] : []),
    ...(u.flat ? [n(u.flat, "triangle with no area", "triangles with no area")] : []),
  ];
  const cause = has.length ? ` The file has ${list(has)}, which does that.` : "";
  return `This import has no gaps, but it did not join into one solid, so it can't be combined or cut.${cause} Clean the file in a slicer and import it again.`;
}

export function answers(r: MeshReport): { label: string; ok: boolean; text: string; title: string }[] {
  const count = (kind: MeshProblemKind) => r.problems.find((p: MeshProblem) => p.kind === kind)?.count ?? 0;
  const holes = count("hole");
  const many = count("manyEdge");
  const flipped = count("flipped");
  return [
    {
      label: "Closed",
      ok: r.closed,
      text: r.closed ? "Yes" : holes ? `No, ${PROBLEMS.hole.name(holes)}` : many ? `No, ${PROBLEMS.manyEdge.name(many)}` : "No",
      title: "A closed skin has no holes: every edge joins exactly two faces",
    },
    {
      label: "Faces agree",
      ok: r.oriented,
      text: r.oriented ? "Yes" : `No, ${PROBLEMS.flipped.name(flipped)}`,
      title: "Every face points the same way out as the faces beside it",
    },
    {
      label: "Holds a volume",
      ok: r.outward,
      text: r.outward ? `Yes, ${Math.round(r.volume).toLocaleString("en-GB")} mm³` : r.closed ? "No, it is inside out" : "No, it is open",
      title: "Closed with its faces pointing outwards, so it has a real inside",
    },
  ];
}
