/** Draws knitted fabric with WebGL2. One small shape, repeated once per stitch by the graphics card. */

export interface Stitch {
  col: number;
  row: number;
  color: readonly [number, number, number];
  /** Which action it belongs to, or -1 for plain background. */
  group: number;
}
export type Look = "knit" | "open" | "gone" | "knot";

const VERTEX = `#version 300 es
in vec2 corner;
in vec2 cell;
in vec3 tint;
in vec4 motion; // lift, gone, open, seed
uniform vec2 view;
uniform vec2 origin;
uniform float size;
uniform float time;
uniform vec3 pointer; // x, y, strength
out vec2 p;
out vec3 color;
out float light;
out float lift;
out float gone;
out float open;
out float seed;

vec2 drape(vec2 at) {
  float t = time * 0.35;
  return vec2(sin(at.y * 0.006 + t) * 3.0 + sin(at.y * 0.017 - t * 1.3) * 1.2, sin(at.x * 0.005 + t * 0.8) * 5.0);
}
float height(vec2 at) {
  float t = time * 0.35;
  float folds = sin(at.x * 0.0085 + at.y * 0.0032 + t * 0.6) + 0.6 * sin(at.x * 0.004 - at.y * 0.0065 - t * 0.4);
  vec2 to = at - pointer.xy;
  return folds * 0.5 + pointer.z * exp(-dot(to, to) / 14000.0) * 2.2;
}
void main() {
  // Each stitch is taller than its cell, so rows tuck into each other.
  vec2 centre = origin + (cell + 0.5) * vec2(size, size * 0.82);
  float e = 6.0;
  vec2 slope = vec2(height(centre + vec2(e, 0.0)) - height(centre - vec2(e, 0.0)), height(centre + vec2(0.0, e)) - height(centre - vec2(0.0, e))) / (2.0 * e);
  light = clamp(1.0 - slope.x * 34.0 - slope.y * 22.0, 0.55, 1.35);
  float grow = 1.0 + motion.x * 0.22;
  vec2 at = centre + drape(centre) + vec2(0.0, -motion.x * size * 0.28) + corner * vec2(size * 0.6, size * 0.74) * grow;
  p = corner;
  color = tint;
  lift = motion.x; gone = motion.y; open = motion.z; seed = motion.w;
  gl_Position = vec4(at / view * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 p;
in vec3 color;
in float light;
in float lift;
in float gone;
in float open;
in float seed;
out vec4 result;

// Distance to one leg of the V, how far along it we are, and which side.
vec3 leg(vec2 q, vec2 a, vec2 b) {
  vec2 d = b - a;
  float along = clamp(dot(q - a, d) / dot(d, d), 0.0, 1.0);
  vec2 off = q - (a + d * along);
  float side = sign(d.x * off.y - d.y * off.x);
  return vec3(length(off), along, side);
}
void main() {
  vec2 q = vec2(abs(p.x), p.y);
  // Screen y points down: legs start together at the bottom and spread at the top.
  vec2 a = vec2(0.17, 0.74);
  vec2 b = vec2(mix(0.56, 0.3, open), -0.66 - open * 0.12);
  // A slight bow makes the legs read as yarn, not sticks.
  q.x -= sin((q.y + 0.7) * 2.1) * 0.05;
  vec3 hit = leg(q, a, b);
  float radius = 0.33 - 0.09 * smoothstep(0.55, 1.0, hit.y) - 0.05 * smoothstep(0.3, 0.0, hit.y);
  float across = hit.x / radius;
  float edge = fwidth(hit.x) * 1.2;
  float cover = 1.0 - smoothstep(radius - edge, radius + edge, hit.x);
  if (cover < 0.01) discard;

  float round_ = sqrt(max(0.0, 1.0 - across * across));
  float signedAcross = across * hit.z * sign(p.x == 0.0 ? 1.0 : p.x);
  // Two-ply twist, and finer fibres inside it.
  float twist = sin(hit.y * 15.0 + signedAcross * 3.0 + seed * 6.0);
  float fibre = sin(hit.y * 61.0 + signedAcross * 11.0 + seed * 40.0) * 0.5 + 0.5;
  float detail = 1.0 - smoothstep(0.02, 0.12, fwidth(hit.y * 15.0) * 0.08);
  float shade = mix(0.42, 1.06, round_);
  shade *= 1.0 + detail * (twist * 0.085 + (fibre - 0.5) * 0.1);
  // Light from the upper left.
  shade += signedAcross * -0.09;
  // The top of each stitch sits under the row above.
  shade *= mix(0.62, 1.0, smoothstep(-0.95, -0.25, p.y) + lift * 0.3);
  shade *= light + lift * 0.12;
  vec3 base = color * (0.94 + 0.12 * seed);
  vec3 lit = base * min(shade, 1.0) + max(shade - 1.0, 0.0) * 0.5;
  result = vec4(lit, 1.0) * cover * (1.0 - gone);
}`;

const THREAD_VERTEX = `#version 300 es
in vec4 ribbon; // x, y, across, along
uniform vec2 view;
out float across;
out float along;
void main() {
  across = ribbon.z;
  along = ribbon.w;
  gl_Position = vec4(ribbon.xy / view * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`;
const THREAD_FRAGMENT = `#version 300 es
precision highp float;
in float across;
in float along;
uniform vec4 tint;
out vec4 result;
void main() {
  float round_ = sqrt(max(0.0, 1.0 - across * across));
  float twist = sin(along * 0.55 + across * 2.6);
  float cover = 1.0 - smoothstep(0.82, 1.0, abs(across));
  float shade = mix(0.4, 1.08, round_) * (1.0 + twist * 0.12) - across * 0.08;
  result = vec4(tint.rgb * min(shade, 1.1), 1.0) * cover * tint.a;
}`;

function build(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "program");
  return program;
}

export interface Point {
  x: number;
  y: number;
}

export class Loom {
  private gl: WebGL2RenderingContext;
  private knit: WebGLProgram;
  private yarn: WebGLProgram;
  private cells: WebGLVertexArrayObject;
  private strand: WebGLVertexArrayObject;
  private motionBuffer: WebGLBuffer;
  private tintBuffer: WebGLBuffer;
  private ribbonBuffer: WebGLBuffer;
  private stitches: Stitch[] = [];
  private motion = new Float32Array(0);
  private goal = new Float32Array(0);
  private tint = new Float32Array(0);
  private frame = 0;
  private last = 0;
  private time = 0;
  private visible = true;
  private dirty = true;
  private watched = 0;
  private slow = 0;
  private thread: { path: Point[]; color: readonly number[]; alpha: number } | null = null;
  private pointer = { x: 0, y: 0, strength: 0, wanted: 0 };
  size = 20;
  origin: Point = { x: 0, y: 0 };
  /** Called once per frame before drawing, for scripted movement. */
  onFrame: ((seconds: number) => void) | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private calm: boolean,
  ) {
    // Without a graphics chip this would freeze the page, so the plain drawing is used instead.
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: "low-power", failIfMajorPerformanceCaveat: true });
    if (!gl) throw new Error("WebGL2 is not available");
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    if (info && /swiftshader|llvmpipe|software|basic render/i.test(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)))) throw new Error("No graphics chip");
    this.gl = gl;
    this.knit = build(gl, VERTEX, FRAGMENT);
    this.yarn = build(gl, THREAD_VERTEX, THREAD_FRAGMENT);
    this.cells = gl.createVertexArray();
    this.strand = gl.createVertexArray();
    this.motionBuffer = gl.createBuffer();
    this.tintBuffer = gl.createBuffer();
    this.ribbonBuffer = gl.createBuffer();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /** Replaces the whole pattern. Rows are drawn top to bottom so each tucks under the next. */
  cast(stitches: Stitch[]) {
    const { gl } = this;
    this.stitches = [...stitches].sort((a, b) => a.row - b.row || a.col - b.col);
    const n = this.stitches.length;
    const cells = new Float32Array(n * 2);
    this.tint = new Float32Array(n * 3);
    this.motion = new Float32Array(n * 4);
    this.goal = new Float32Array(n * 3);
    this.stitches.forEach((stitch, i) => {
      cells.set([stitch.col, stitch.row], i * 2);
      this.tint.set(stitch.color, i * 3);
      // A steady pseudo-random number, so the wool looks the same every time.
      const seed = Math.sin(stitch.col * 12.9898 + stitch.row * 78.233) * 43758.5453;
      this.motion[i * 4 + 3] = seed - Math.floor(seed);
    });
    gl.bindVertexArray(this.cells);
    const attribute = (name: string, buffer: WebGLBuffer, data: Float32Array<ArrayBuffer>, width: number, each: number, usage: number) => {
      const place = gl.getAttribLocation(this.knit, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      gl.enableVertexAttribArray(place);
      gl.vertexAttribPointer(place, width, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(place, each);
    };
    attribute("corner", gl.createBuffer(), new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), 2, 0, gl.STATIC_DRAW);
    attribute("cell", gl.createBuffer(), cells, 2, 1, gl.STATIC_DRAW);
    attribute("tint", this.tintBuffer, this.tint as Float32Array<ArrayBuffer>, 3, 1, gl.DYNAMIC_DRAW);
    attribute("motion", this.motionBuffer, this.motion as Float32Array<ArrayBuffer>, 4, 1, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(this.strand);
    const place = gl.getAttribLocation(this.yarn, "ribbon");
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer);
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.dirty = true;
  }

  each(visit: (stitch: Stitch, index: number) => void) {
    this.stitches.forEach(visit);
  }
  /** Sets where a stitch is heading. It eases there by itself. */
  aim(index: number, change: { lift?: number; gone?: number; open?: number }) {
    if (change.lift !== undefined) this.goal[index * 3] = change.lift;
    if (change.gone !== undefined) this.goal[index * 3 + 1] = change.gone;
    if (change.open !== undefined) this.goal[index * 3 + 2] = change.open;
    this.dirty = true;
  }
  recolor(index: number, color: readonly [number, number, number]) {
    this.tint.set(color, index * 3);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.tintBuffer);
    this.gl.bufferSubData(this.gl.ARRAY_BUFFER, index * 12, this.tint, index * 3, 3);
    this.dirty = true;
  }
  /** Jumps every stitch to where it was heading. */
  settle() {
    for (let i = 0; i < this.stitches.length; i++) for (let k = 0; k < 3; k++) this.motion[i * 4 + k] = this.goal[i * 3 + k]!;
    this.dirty = true;
  }

  centre(col: number, row: number): Point {
    return { x: this.origin.x + (col + 0.5) * this.size, y: this.origin.y + (row + 0.5) * this.size * 0.82 };
  }
  at(point: Point): Stitch | null {
    const col = Math.floor((point.x - this.origin.x) / this.size);
    const row = Math.floor((point.y - this.origin.y) / (this.size * 0.82));
    return this.stitches.find((stitch) => stitch.col === col && stitch.row === row) ?? null;
  }
  press(point: Point | null) {
    if (point) Object.assign(this.pointer, point);
    this.pointer.wanted = point && !this.calm ? 1 : 0;
  }
  pull(thread: { path: Point[]; color: readonly number[]; alpha: number } | null) {
    this.thread = thread;
    this.dirty = true;
  }

  start() {
    const seen = new IntersectionObserver(([entry]) => {
      this.visible = entry?.isIntersecting ?? true;
      if (this.visible) this.loop();
    });
    seen.observe(this.canvas);
    const onVisible = () => !document.hidden && this.loop();
    document.addEventListener("visibilitychange", onVisible);
    this.loop();
    return () => {
      seen.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.visible = false;
    };
  }
  private loop() {
    if (this.frame) return;
    this.last = performance.now();
    const step = (now: number) => {
      this.frame = 0;
      if (!this.visible || document.hidden) return;
      const seconds = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.watchSpeed(seconds);
      this.onFrame?.(seconds);
      this.advance(seconds);
      if (this.dirty || !this.calm) this.draw();
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  /** On a slow device, stop the gentle sway and draw only when something changes. */
  private watchSpeed(seconds: number) {
    if (this.calm || this.watched > 30) return;
    this.slow += seconds > 0.03 ? 1 : 0;
    if (++this.watched === 30 || this.slow === 8) {
      this.watched = 31;
      if (this.slow >= 8) this.calm = true;
    }
  }

  private advance(seconds: number) {
    if (!this.calm) this.time += seconds;
    this.pointer.strength += (this.pointer.wanted - this.pointer.strength) * Math.min(1, seconds * 5);
    const ease = this.calm ? 1 : 1 - Math.exp(-seconds * 13);
    let moved = false;
    for (let i = 0; i < this.stitches.length; i++) {
      for (let k = 0; k < 3; k++) {
        const now = this.motion[i * 4 + k]!;
        const gap = this.goal[i * 3 + k]! - now;
        if (gap === 0) continue;
        this.motion[i * 4 + k] = Math.abs(gap) < 0.004 ? this.goal[i * 3 + k]! : now + gap * ease;
        moved = true;
      }
    }
    if (moved) {
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.motionBuffer);
      this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.motion);
      this.dirty = true;
    }
  }

  resize(width: number, height: number) {
    const ratio = Math.min(window.devicePixelRatio || 1, width < 700 ? 1.5 : 2);
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    this.dirty = true;
  }

  private draw() {
    const { gl, canvas } = this;
    this.dirty = false;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.knit);
    const uniform = (name: string) => gl.getUniformLocation(this.knit, name);
    gl.uniform2f(uniform("view"), width, height);
    gl.uniform2f(uniform("origin"), this.origin.x, this.origin.y);
    gl.uniform1f(uniform("size"), this.size);
    gl.uniform1f(uniform("time"), this.time);
    gl.uniform3f(uniform("pointer"), this.pointer.x, this.pointer.y, this.pointer.strength);
    gl.bindVertexArray(this.cells);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.stitches.length);
    if (this.thread && this.thread.path.length > 1) this.drawThread(width, height);
    gl.bindVertexArray(null);
  }

  private drawThread(width: number, height: number) {
    const { gl } = this;
    const { path, color, alpha } = this.thread!;
    const half = this.size * 0.2;
    const data = new Float32Array(path.length * 8);
    let along = 0;
    path.forEach((point, i) => {
      const [before, after] = [path[Math.max(0, i - 1)]!, path[Math.min(path.length - 1, i + 1)]!];
      const [dx, dy] = [after.x - before.x, after.y - before.y];
      const length = Math.hypot(dx, dy) || 1;
      if (i) along += Math.hypot(point.x - path[i - 1]!.x, point.y - path[i - 1]!.y);
      const [nx, ny] = [(-dy / length) * half, (dx / length) * half];
      data.set([point.x + nx, point.y + ny, 1, along, point.x - nx, point.y - ny, -1, along], i * 8);
    });
    gl.useProgram(this.yarn);
    gl.uniform2f(gl.getUniformLocation(this.yarn, "view"), width, height);
    gl.uniform4f(gl.getUniformLocation(this.yarn, "tint"), color[0]!, color[1]!, color[2]!, alpha);
    gl.bindVertexArray(this.strand);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, path.length * 2);
  }
}
