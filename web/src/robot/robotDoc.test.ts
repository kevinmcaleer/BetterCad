// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readStl, writeStl } from "@bettercad/kernel/mesh-files";
import { fromBase64 } from "@bettercad/kernel";
import { build, type ImportFeature, type JointFeature, type LinkFeature } from "../state/document";
import { robotDoc, robotNotice } from "./robotDoc";

const enc = new TextEncoder();
/** A tetrahedron from the origin along each axis, in the units given. */
const tetra = (s: number) => {
  const [o, x, y, z] = [
    [0, 0, 0],
    [s, 0, 0],
    [0, s, 0],
    [0, 0, s],
  ] as const;
  return new Uint8Array(writeStl("t", [{ name: "t", triangles: Float32Array.from([o, y, x, o, x, z, o, z, y, x, y, z].flat()) }]));
};
const robot = (inner: string) => enc.encode(`<?xml version="1.0"?><robot name="duck">${inner}</robot>`);
const mesh = (file: string, extra = "") => `<visual>${extra}<geometry><mesh filename="${file}" scale="0.001 0.001 0.001"/></geometry></visual>`;
const joint = (name: string, type: string, parent: string, child: string, rest = "") =>
  `<joint name="${name}" type="${type}"><parent link="${parent}"/><child link="${child}"/>${rest}</joint>`;
const of = <T extends { type: string }>(doc: { features: { type: string }[] }, type: T["type"]) =>
  doc.features.filter((f) => f.type === type) as unknown as T[];

const duck = new Map([
  [
    "duck/duck.urdf",
    robot(
      `<material name="blue"><color rgba="0 0 1 1"/></material>
      <link name="pico"><inertial><mass value="0.004"/></inertial>${mesh("meshes/pico.stl", '<material name="blue"/>')}</link>
      <link name="servo_1">${mesh("package://duck/meshes/servo.stl")}</link>
      <link name="foot"><visual><origin xyz="0 0 0.01"/><geometry><box size="0.02 0.03 0.01"/></geometry></visual></link>` +
        joint("mount", "fixed", "pico", "servo_1", '<origin xyz="0.1 0 0" rpy="0 0 1.5707963267948966"/>') +
        joint("ankle", "revolute", "servo_1", "foot", '<origin xyz="0.01 0 0"/><axis xyz="1 0 0"/><limit lower="-0.5235987756" upper="1.0471975512"/>'),
    ),
  ],
  ["duck/meshes/pico.stl", tetra(20)],
  ["duck/meshes/servo.stl", tetra(10)],
  [
    "duck/snakie.json",
    enc.encode(
      JSON.stringify({
        name: "PicoDuck",
        parts: { pico: { name: "Raspberry Pi Pico 2 W", bought: true }, servo_1: { name: "left foot servo", bought: true } },
      }),
    ),
  ],
]);

describe("opening a robot", () => {
  const { doc, components, joints, left, bought } = robotDoc(duck, "duck.zip");
  const built = build(doc);

  it("makes each link a component with its name in Snakie, and builds with no failed step", () => {
    expect(doc.name).toBe("PicoDuck");
    expect([components, joints, left, bought]).toEqual([3, 2, [], true]);
    expect(of<LinkFeature>(doc, "link").map((l) => [l.name, l.parts.length])).toEqual([
      ["Raspberry Pi Pico 2 W", 1],
      ["left foot servo", 1],
      ["foot", 1],
    ]);
    expect([...built.failed]).toEqual([]);
    expect(built.parts.map((p) => [p.name, !!p.reference])).toEqual([
      ["Raspberry Pi Pico 2 W", true],
      ["left foot servo", true],
      ["foot", false],
    ]);
  });

  it("stands each mesh where the robot has it, in mm", () => {
    const [pico, servo] = of<ImportFeature>(doc, "import");
    expect(pico!.position).toEqual({ x: 10, y: 10, z: 0 });
    // Turned a quarter turn about Z, 100 mm along X: it runs from 90 to 100 in X.
    expect(servo!.position.x).toBeCloseTo(95, 4);
    expect(servo!.position.y).toBeCloseTo(5, 4);
    const t = readStl(fromBase64(doc.blobs![servo!.blob]!).buffer as ArrayBuffer);
    expect(Math.min(...t.filter((_, i) => i % 3 === 0))).toBeCloseTo(90, 4);
  });

  it("keeps colours and masses", () => {
    const pico = built.parts[0]!;
    expect(pico.colour).toBe("#0000ff");
    expect(pico.mass).toBe(4);
  });

  it("puts a box on its base and turns it with its link", () => {
    const foot = built.parts[2]!;
    expect(foot.kind).toBe("box");
    expect(foot.size).toEqual({ x: 20, y: 30, z: 10 });
    expect(foot.position.x).toBeCloseTo(100, 4);
    expect(foot.position.y).toBeCloseTo(10, 4);
    expect(foot.position.z).toBeCloseTo(5, 4);
    expect(foot.rotation!.z).toBeCloseTo(90, 4);
  });

  it("keeps joints, with axes in the world and limits in degrees", () => {
    const [mount, ankle] = of<JointFeature>(doc, "joint");
    const id = (name: string) => of<LinkFeature>(doc, "link").find((l) => l.name === name)!.id;
    expect(mount).toMatchObject({ name: "mount", kind: "fixed", child: id("left foot servo"), parent: id("Raspberry Pi Pico 2 W") });
    expect(ankle).toMatchObject({ name: "ankle", kind: "revolute", child: id("foot"), parent: id("left foot servo") });
    expect(ankle!.origin[1]).toBeCloseTo(10, 4);
    expect(ankle!.axis[1]).toBeCloseTo(1, 5);
    expect(ankle!.lower).toBeCloseTo(-30, 4);
    expect(ankle!.upper).toBeCloseTo(60, 4);
  });

  it("hangs a component from the next link up with a shape, on the joint that moves", () => {
    const r = robotDoc(
      new Map([
        [
          "r.urdf",
          robot(
            `<link name="base_link"/><link name="frame"/><link name="arm"><visual><geometry><cylinder radius="0.005" length="0.04"/></geometry></visual></link>` +
              joint("turn", "continuous", "base_link", "frame", '<axis xyz="0 0 1"/>') +
              joint("stay", "fixed", "frame", "arm", '<origin xyz="0 0 0.02"/>'),
          ),
        ],
      ]),
      "r.zip",
    );
    expect(of<JointFeature>(r.doc, "joint")).toMatchObject([{ name: "turn", kind: "continuous", parent: null, origin: [0, 0, 0] }]);
    expect(build(r.doc).failed.size).toBe(0);
  });

  it("links a joint that copies another", () => {
    const r = robotDoc(
      new Map([
        [
          "r.urdf",
          robot(
            ["a", "b", "c"].map((n) => `<link name="${n}"><visual><geometry><sphere radius="0.01"/></geometry></visual></link>`).join("") +
              joint("j1", "continuous", "a", "b") +
              joint("j2", "prismatic", "a", "c", '<limit lower="0" upper="0.05"/><mimic joint="j1" multiplier="-0.01"/>'),
          ),
        ],
      ]),
      "r.zip",
    );
    const b = build(r.doc);
    expect(b.failed.size).toBe(0);
    // 0.01 m a radian, backwards: 10 mm for 57.3 degrees.
    expect(b.drives[0]!.multiplier).toBeCloseTo((-10 * Math.PI) / 180, 5);
    expect(of<JointFeature>(r.doc, "joint")[1]).toMatchObject({ lower: 0, upper: 50 });
  });

  it("says what it left out, and why nothing opened", () => {
    const files = new Map([
      ["r.urdf", robot(`<link name="a">${mesh("a.dae")}</link><link name="b"><visual><geometry><box size="1 1 1"/></geometry></visual></link>`)],
      ["a.dae", enc.encode("<COLLADA/>")],
    ]);
    const r = robotDoc(files, "r.zip");
    expect(r.left).toEqual(["a.dae"]);
    expect(robotNotice(r)).toBe("Opened duck: 1 component. Not brought in: a.dae. BetterCad reads STL meshes.");
    expect(() => robotDoc(new Map([["a.stl", tetra(1)]]), "a.zip")).toThrow("There's no robot in that .zip");
    expect(() => robotDoc(new Map([["r.urdf", robot('<link name="a"/>')]]), "a.zip")).toThrow("no shapes yet");
    expect(() => robotDoc(new Map([["r.urdf", enc.encode("<robot")]]), "a.zip")).toThrow("damaged");
  });
});
