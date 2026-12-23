import { Color, DoubleSide, ShaderMaterial } from "three";

/**
 * The normals view (#862): every face drawn by which way it points. The side a face's normal points out of is plain;
 * its other side is hatched in a second colour, so the two are told apart by more than colour. A sound solid shows
 * only its outside; a surface shows both; a face that points the wrong way stands out hatched among its neighbours.
 * Colours are uniforms filled from the theme's tokens. A shader only: nothing is rebuilt.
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
  uniform vec3 outside;
  uniform vec3 inside;
  uniform vec3 line;
  varying vec3 vNormal;
  varying vec3 vWorld;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 eye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : normalize(cameraPosition - vWorld);
    float lit = 0.72 + 0.28 * abs(dot(n, eye));
    if (gl_FrontFacing) {
      gl_FragColor = vec4(outside * lit, 1.0);
    } else {
      // Slanted lines 8 px apart, fixed to the screen.
      float d = mod(gl_FragCoord.x + gl_FragCoord.y, 8.0);
      float hatch = 1.0 - smoothstep(1.0, 2.0, min(d, 8.0 - d));
      gl_FragColor = vec4(mix(inside * lit, line, hatch * 0.7), 1.0);
    }
  }`;

export function normalsMaterial(colours: { outside: Color; inside: Color; line: Color }): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      outside: { value: colours.outside.clone() },
      inside: { value: colours.inside.clone() },
      line: { value: colours.line.clone() },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}
