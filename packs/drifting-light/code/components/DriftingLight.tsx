import { defineProps, type PropValues } from "@pagestead/sdk";
import { type ReactNode, useEffect, useRef } from "react";

export const props = defineProps({
  color1: { type: "text", label: "First color", default: "#ff5a1f" },
  color2: { type: "text", label: "Second color", default: "#5b2bff" },
  base: { type: "text", label: "Background", default: "#0b0a10" },
  speed: { type: "number", label: "Speed", default: 1, min: 0, max: 4, step: 0.1 },
  grain: { type: "number", label: "Grain", default: 0.08, min: 0, max: 0.3, step: 0.01 },
  height: { type: "number", label: "Height", default: 520, min: 120, max: 1200, step: 10 },
});

const VERTEX = "attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }";
const FRAGMENT = `precision highp float;
uniform vec2 size; uniform float time, grain; uniform vec3 a, b, base;
float hash(vec2 p){
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x),
             mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
}
float cloud(vec2 p){
  float v = 0., w = .5;
  for (int i = 0; i < 4; i++){ v += w * noise(p); p = p * 2.03 + 17.; w *= .5; }
  return v;
}
void main(){
  vec2 p = gl_FragCoord.xy / size.y * 1.6;
  float t = time * .05;
  vec2 bend = vec2(cloud(p + t), cloud(p + vec2(5.2, 1.3) - t));
  float one = smoothstep(.34, .82, cloud(p + bend * 1.8 + t * .7));
  float two = smoothstep(.38, .88, cloud(p * .8 - bend * 1.5 + vec2(9., 3.) - t * .5));
  float low = 1. - gl_FragCoord.y / size.y;
  vec3 c = mix(base, a, one * (.25 + .75 * low));
  c = mix(c, b, two * .7);
  c += (hash(gl_FragCoord.xy + fract(time) * 91.) - .5) * grain;
  gl_FragColor = vec4(c, 1.);
}`;

/** Any color CSS knows, as three numbers from 0 to 1. */
function rgb(color: string): [number, number, number] {
  const pen = document.createElement("canvas").getContext("2d");
  if (!pen) return [0, 0, 0];
  pen.fillStyle = color;
  pen.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = pen.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255];
}

/** Without WebGL, or for people who asked for less motion, it is one still picture or a gradient. */
export default function DriftingLight({
  color1 = "#ff5a1f",
  color2 = "#5b2bff",
  base = "#0b0a10",
  speed = 1,
  grain = 0.08,
  height = 520,
  children,
}: PropValues<typeof props> & { children?: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const gl = el?.getContext("webgl", { antialias: false, alpha: false });
    if (!el || !gl) return;
    const program = gl.createProgram()!;
    for (const [type, text] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const place = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, 2, gl.FLOAT, false, 0, 0);
    const at = (name: string) => gl.getUniformLocation(program, name);
    gl.uniform3fv(at("a"), rgb(color1));
    gl.uniform3fv(at("b"), rgb(color2));
    gl.uniform3fv(at("base"), rgb(base));
    gl.uniform1f(at("grain"), grain);
    const time = at("time");
    const still = speed === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches;
    const draw = (now: number) => {
      gl.uniform1f(time, 40 + (now / 1000) * speed);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const size = new ResizeObserver(() => {
      // Light this soft looks the same at half the pixels, and costs a quarter.
      el.width = Math.max(1, Math.round(el.clientWidth / 2));
      el.height = Math.max(1, Math.round(el.clientHeight / 2));
      gl.viewport(0, 0, el.width, el.height);
      gl.uniform2f(at("size"), el.width, el.height);
      draw(0);
    });
    size.observe(el);
    let frame = 0;
    const tick = (now: number) => {
      draw(now);
      frame = requestAnimationFrame(tick);
    };
    const seen = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry?.isIntersecting && !still) frame = requestAnimationFrame(tick);
    });
    seen.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      seen.disconnect();
    };
  }, [color1, color2, base, speed, grain]);

  return (
    <div
      style={{
        position: "relative",
        overflow: "hidden",
        minHeight: height,
        display: "grid",
        placeItems: "center",
        background: `linear-gradient(${base}, ${color1})`,
      }}
    >
      <canvas
        ref={canvas}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
      />
      <div style={{ position: "relative", width: "100%" }}>{children}</div>
    </div>
  );
}
