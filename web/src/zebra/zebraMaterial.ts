import { Color, DoubleSide, ShaderMaterial, Vector3 } from "three";

/**
 * Zebra stripes (#901): a body drawn as if it stood in a tube of light and dark bands. Each point takes the band its
 * reflection of the eye lands in, so the stripes show how the surface turns: they break where two faces only touch,
 * kink where the faces are tangent, and run on smoothly where the curvature carries across. Colours are uniforms filled
 * from the theme's tokens, never literals. A shader only: nothing is rebuilt.
 */
const VERT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormal = mat3(modelMatrix) * normal;
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;

const FRAG = /* glsl */ `
  uniform vec3 light;
  uniform vec3 dark;
  uniform vec3 axis;
  uniform float width;
  uniform bool fixedOn;
  varying vec3 vNormal;
  varying vec3 vWorld;
  void main() {
    vec3 n = normalize(vNormal);
    if (!gl_FrontFacing) n = -n;
    // Towards the eye: from the point in perspective, the camera's own axis in a parallel view.
    vec3 eye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : normalize(cameraPosition - vWorld);
    vec3 d = fixedOn ? n : reflect(-eye, n);
    // The angle round the axis picks the band: the bands are the stripes of a tube that runs along it.
    float turns = degrees(acos(clamp(dot(d, axis), -1.0, 1.0))) / (2.0 * width);
    float wave = sin(turns * 6.2831853);
    float band = clamp(wave / max(fwidth(turns) * 6.2831853, 1e-4) * 0.5 + 0.5, 0.0, 1.0);
    // A little shading keeps the shape readable under the stripes.
    float lit = 0.78 + 0.22 * abs(dot(n, eye));
    gl_FragColor = vec4(mix(dark, light, band) * lit, 1.0);
  }`;

export type ZebraAxis = "x" | "y" | "z";
export interface ZebraLook {
  /** The axis the bands run round. */
  axis: ZebraAxis;
  /** A stripe's width, in degrees of turn. */
  width: number;
  /** True when the stripes are fixed to the model; otherwise they are reflections and move as the view turns. */
  fixed: boolean;
}

const AXIS: Record<ZebraAxis, [number, number, number]> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

export function zebraMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      light: { value: new Color() },
      dark: { value: new Color() },
      axis: { value: new Vector3(0, 0, 1) },
      width: { value: 10 },
      fixedOn: { value: false },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

/** Sets a zebra material's stripes and its two colours. */
export function setZebra(m: ShaderMaterial, look: ZebraLook, colours: { light: Color; dark: Color }): void {
  const u = m.uniforms;
  (u.axis!.value as Vector3).set(...AXIS[look.axis]);
  u.width!.value = Math.min(45, Math.max(1, look.width));
  u.fixedOn!.value = look.fixed;
  (u.light!.value as Color).copy(colours.light);
  (u.dark!.value as Color).copy(colours.dark);
}
