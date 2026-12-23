// The WebGL 2 engine, for browsers without WebGPU: the page's own thread works
// out the poses (pose.ts) and sends them over once a frame.
import { box, FLOOR, LIGHT, type Make } from "./engine"
import { pose, POSE } from "./pose"
import { COUNT } from "./shapes"

const vertex = (shadow: boolean) => `#version 300 es
layout(location=0) in vec3 at; layout(location=1) in vec3 normal;
layout(location=2) in vec4 iPos; layout(location=3) in vec4 iSize; layout(location=4) in vec4 iTurn; layout(location=5) in vec4 iColor;
uniform vec4 view; uniform vec4 canvas; uniform vec3 light;
out vec3 vNormal; out vec4 vColor; out vec3 vAt; out float vUp;
vec3 turn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  float r = min(min(min(iSize.x, iSize.y) * 0.18, 5.0) * iPos.w, iSize.z * 0.5);
  vec3 p = turn(iTurn, at * (iSize.xyz - 2.0 * r) + normal * r) + iPos.xyz;
  vNormal = turn(iTurn, normal);
  vColor = vec4(iColor.rgb, iPos.w);
  vUp = max(p.z - (${FLOOR.toFixed(1)}), 0.0);
  ${shadow ? `p.xy -= light.xy / light.z * vUp * 0.6; p.z = ${FLOOR.toFixed(1)};` : ""}
  vAt = p;
  float away = view.w - p.z, w = away / view.w, far = view.w * 3.0;
  gl_Position = vec4(p.x * 2.0 / view.x, (p.y - canvas.y * w) * 2.0 / canvas.x, (far * (away - 50.0) / (far - 50.0) / view.w) * 2.0 - w, w);
}`
const fragment = `#version 300 es
precision highp float;
in vec3 vNormal; in vec4 vColor; in vec3 vAt; out vec4 colour;
uniform vec4 view; uniform vec3 light;
void main() {
  vec3 n = normalize(vNormal), v = normalize(vec3(0.0, 0.0, view.w) - vAt);
  float shade = 0.5 + 0.58 * clamp(dot(n, light), 0.0, 1.0) + 0.12 * n.y;
  float shine = pow(clamp(dot(n, normalize(light + v)), 0.0, 1.0), 48.0) * 0.28;
  float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0) * 0.16;
  colour = vec4(mix(vColor.rgb, vColor.rgb * shade + shine + rim, vColor.a), 1.0);
}`
const shade = `#version 300 es
precision highp float;
in vec4 vColor; in float vUp; out vec4 colour;
uniform vec4 canvas;
void main() {
  float a = canvas.z * clamp(vColor.a * 1.4 - 0.2, 0.0, 1.0) * (1.0 - 0.75 * smoothstep(90.0, 300.0, vUp));
  if (a < 0.005) discard;
  colour = vec4(0.0, 0.0, 0.02 * a, a);
}`

export const webgl: Make = async (store) => {
  const canvas = document.createElement("canvas")
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true })
  if (!gl) return
  const program = (v: string, f: string) => {
    const p = gl.createProgram()!
    for (const [type, source] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source)
      gl.compileShader(s)
      gl.attachShader(p, s)
    }
    gl.linkProgram(p)
    return p
  }
  const programs = [program(vertex(false), fragment), program(vertex(true), shade)]
  for (const p of programs) if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return
  const at = programs.map((p) => ({ view: gl.getUniformLocation(p, "view"), canvas: gl.getUniformLocation(p, "canvas"), light: gl.getUniformLocation(p, "light") }))

  const mesh = box(), poses = new Float32Array(COUNT * POSE)
  gl.bindVertexArray(gl.createVertexArray())
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, mesh.at, gl.STATIC_DRAW)
  for (const k of [0, 1]) { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, 3, gl.FLOAT, false, 24, k * 12) }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.index, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, poses.byteLength, gl.DYNAMIC_DRAW)
  for (let k = 0; k < 4; k++) { gl.enableVertexAttribArray(k + 2); gl.vertexAttribPointer(k + 2, 4, gl.FLOAT, false, POSE * 4, k * 16); gl.vertexAttribDivisor(k + 2, 1) }
  gl.enable(gl.DEPTH_TEST)
  gl.enable(gl.CULL_FACE)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.clearColor(0, 0, 0, 0)

  let gone = false
  canvas.addEventListener("webglcontextlost", () => { if (!gone) engine.lost?.() })
  const engine = {
    name: "WebGL 2" as const, canvas, shadows: true,
    lost: undefined as (() => void) | undefined,
    shape() {}, places() {},
    size(width: number, height: number) { canvas.width = width; canvas.height = height; gl.viewport(0, 0, width, height) },
    draw(f: Parameters<typeof pose>[0]) {
      pose(f, store, poses)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, poses)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      // Each pixel is shaded once however many shadows overlap: they share one
      // plane, and only the first to reach it passes the depth test.
      programs.forEach((p, k) => {
        if (k && !engine.shadows) return
        gl.useProgram(p)
        if (k) gl.enable(gl.BLEND); else gl.disable(gl.BLEND)
        gl.uniform4f(at[k].view, f.W, f.H, f.top, f.far)
        gl.uniform4f(at[k].canvas, f.tall, f.shift, f.shade, 0)
        gl.uniform3f(at[k].light, LIGHT[0], LIGHT[1], LIGHT[2])
        gl.drawElementsInstanced(gl.TRIANGLES, mesh.index.length, gl.UNSIGNED_SHORT, 0, COUNT)
      })
    },
    drop() { gone = true; gl.getExtension("WEBGL_lose_context")?.loseContext() },
  }
  return engine
}
