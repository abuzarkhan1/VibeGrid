import {
  ASCII_RIPPLE_BAND_PX,
  ASCII_RIPPLE_LIFETIME_MS,
  ASCII_RIPPLE_REACH_PX,
  ASCII_RIPPLE_SPEED_PX_PER_MS,
  ASCII_RIPPLE_STRENGTH,
  ASCII_RIPPLE_TROUGH_LAG_PX,
  ASCII_RIPPLE_TROUGH_STRENGTH,
  ASCII_RIPPLE_WOBBLE_PX,
  MAX_ASCII_RIPPLES,
  type AsciiRipple,
} from "./asciiRipple";

export const GLYPHS = " .,:-~+=*!/<>01#%&@";

export const CELL_HEIGHT = 14;
export const CELL_ASPECT = 0.6;

export const REVEAL_SECONDS = 1.15;
export const REVEAL_BAND = 0.09;

const ATLAS_PAD_RATIO = 0.1;
const ATLAS_PAD_MIN = 2;

export const UNIFORM_NAMES = [
  "uRes",
  "uTime",
  "uCell",
  "uCols",
  "uGlyphCount",
  "uAtlas",
  "uTile",
  "uTilePad",
  "uPixelRatio",
  "uRipples",
  "uRipplePhaseB",
  "uClearCenter",
  "uClearRadii",
  "uClearing",
  "uContrast",
  "uDetail",
  "uScale",
  "uReveal",
  "uBandHalf",
  "uIntensity",
  "uDensity",
  "uFooter",
  "uEdgeFade",
  "uGradient",
  "uFaint",
  "uBright",
  "uAccent",
  "uHighlight",
  "uGlyphs",
] as const;

export const VERTEX_SOURCE = `#version 300 es
precision highp float;

in vec2 aCorner;

uniform vec2 uRes;
uniform float uTime;
uniform vec2 uCell;
uniform int uCols;
uniform float uGlyphCount;
uniform vec2 uAtlas;
uniform vec2 uTile;
uniform float uTilePad;
uniform float uPixelRatio;
uniform vec4 uRipples[${MAX_ASCII_RIPPLES}];
uniform float uRipplePhaseB[${MAX_ASCII_RIPPLES}];
uniform vec2 uClearCenter;
uniform vec2 uClearRadii;
uniform float uClearing;
uniform float uContrast;
uniform float uDetail;
uniform float uScale;
uniform float uReveal;
uniform float uBandHalf;
uniform float uIntensity;
uniform float uDensity;
uniform float uFooter;
uniform float uEdgeFade;
uniform bool uGradient;
uniform vec3 uFaint;
uniform vec3 uBright;
uniform vec3 uAccent;
uniform vec3 uHighlight;

flat out vec3 vColor;
flat out float vAlpha;
flat out float vBlend;
out vec2 vUv;

// 3D simplex noise (Ashima Arts / Stefan Gustavson, MIT).
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
      i.z + vec4(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Advect a broad fold and its finer contours together. The phase varies
// mainly along the horizontal axis so adjacent rows travel in unison.
float field(vec2 p, float t) {
  float x = p.x + 0.085 * t;
  float swell = sin(x * 2.85 + 0.6 * sin(t * 0.23));
  float bend = snoise(vec3(p * vec2(0.78, 0.46), t * 0.075));
  float grain = snoise(vec3(p * 2.4 + vec2(t * 0.10, 3.5), t * 0.08));
  float y = p.y + 0.24 * swell + 0.11 * sin(x * 5.3 - t * 0.57 + p.y * 2.0)
          + 0.16 * bend + 0.10 * uDetail * grain;
  float phase = y * 6.8 + 1.25 + 0.44 * sin(t * 0.32);
  float wave = 0.5 + 0.5 * cos(phase);
  float ridge = pow(wave, 7.0);
  float strands = 0.5 + 0.5 * cos(phase * 3.0 + bend * 2.0 + t * 0.38);
  float light = 0.5 + 0.5 * sin(3.7 * p.x - t * 0.51 + bend + p.y * 3.0);
  float body = wave * (0.24 + 0.34 * strands) + ridge * (0.48 + 0.16 * light);
  return body * (0.81 + 0.19 * light) + 0.14 * uDetail * grain;
}

void main() {
  int cols = max(1, uCols);
  int col = gl_InstanceID % cols;
  int row = gl_InstanceID / cols;
  vec2 cellIdx = vec2(float(col), float(row));
  vec2 cellCenter = (cellIdx + 0.5) * uCell;

  vec2 p = (cellCenter - 0.5 * uRes) / uRes.y * uScale;

  // Click ripples match the reference empty-chat backdrop: a wobbling crest
  // brightens nearby glyphs and a trailing trough dims them.
  float rippleCrest = 0.0;
  float rippleTrough = 0.0;
  vec2 cellCss = vec2(cellCenter.x, uRes.y - cellCenter.y) / uPixelRatio;
  for (int i = 0; i < ${MAX_ASCII_RIPPLES}; i++) {
    vec4 ripple = uRipples[i];
    float age = ripple.z;
    if (age < 0.0 || age >= ${ASCII_RIPPLE_LIFETIME_MS}.0) continue;
    vec2 rel = cellCss - ripple.xy;
    float distance = length(rel);
    float radius = age * ${ASCII_RIPPLE_SPEED_PX_PER_MS};
    if (abs(distance - radius) > ${ASCII_RIPPLE_REACH_PX}.0) continue;
    float angle = atan(rel.y, rel.x);
    float wobble =
      ${ASCII_RIPPLE_WOBBLE_PX}.0 *
      (0.6 * sin(angle * 3.0 + ripple.w + age / 400.0) +
        0.4 * sin(angle * 5.0 + uRipplePhaseB[i]));
    float offset = (distance + wobble - radius) / ${ASCII_RIPPLE_BAND_PX}.0;
    float troughOffset =
      offset + ${ASCII_RIPPLE_TROUGH_LAG_PX}.0 / ${ASCII_RIPPLE_BAND_PX}.0;
    float life = 1.0 - age / ${ASCII_RIPPLE_LIFETIME_MS}.0;
    float fade = life * life;
    rippleCrest += exp(-offset * offset) * fade;
    rippleTrough += exp(-troughOffset * troughOffset) * fade;
  }
  float rippleDelta =
    ${ASCII_RIPPLE_STRENGTH} * rippleCrest -
    ${ASCII_RIPPLE_TROUGH_STRENGTH} * rippleTrough;
  float rippleLit = min(1.0, rippleCrest * 1.4);

  // Keep a soft bed of punctuation under the stronger moving crests.
  float wave = field(p, uTime);
  float n = smoothstep(0.20 - 0.36 * uDensity, 1.19 - 0.24 * uContrast, wave);
  n = clamp(n + rippleDelta, 0.0, 1.0);

  // Apply the same quiet zones to both the decode and the settled field.
  vec2 q = (cellCenter - uClearCenter) / max(uClearRadii, vec2(1.0));
  float mask = mix(1.0, smoothstep(0.66, 1.16, length(q)), uClearing);
  float bottom = uFooter + 0.5 * uCell.y;
  mask *= smoothstep(bottom, bottom + min(110.0 * uPixelRatio, uRes.y * 0.15), cellCenter.y);
  mask *= smoothstep(0.0, uEdgeFade, cellCenter.x);
  mask *= 1.0 - 0.48 * smoothstep(0.43, 0.72, length(cellCenter / uRes - 0.5));

  // Arrival: a decode band sweeps the field diagonally. Cells ahead stay dark,
  // cells under the band scramble between ramp glyphs, cells behind settle.
  float across = (cellCenter.x * 0.6 + (uRes.y - cellCenter.y) * 0.4) / (uRes.x * 0.6 + uRes.y * 0.4);
  float lead = -uBandHalf + uReveal * (1.0 + 2.0 * uBandHalf);
  float ahead = across - lead;

  float arrival = 1.0 - smoothstep(-uBandHalf, uBandHalf, ahead);
  float decode = 4.0 * arrival * (1.0 - arrival);
  float seed = hash21(cellIdx);
  float level = n * (0.84 + 0.16 * seed);
  if (decode > 0.0) {
    float tick = floor(uTime * 9.0 + seed);
    level = mix(level, hash21(cellIdx + vec2(tick, tick * 0.37)), decode);
  }
  float colorN = mix(n, max(n, 0.58), decode);
  float g = level * (uGlyphCount - 1.0);
  vBlend = smoothstep(0.24, 0.76, fract(g));
  g = floor(g);
  if (arrival * mask <= 0.0 || (g < 0.5 && vBlend == 0.0)) {
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    vAlpha = 0.0;
    return;
  }

  // Atlas uv for this glyph's padded tile, so bilinear sampling never bleeds.
  float stride = uTile.x + 2.0 * uTilePad;
  vUv = vec2(
    (g * stride + uTilePad + aCorner.x * uTile.x) / uAtlas.x,
    (uTilePad + (1.0 - aCorner.y) * uTile.y) / uAtlas.y
  );

  vec3 color = mix(uFaint, uBright, smoothstep(0.15, 0.85, colorN));
  color = mix(color, uAccent, smoothstep(0.70, 1.0, colorN) * 0.55);
  // Borrow the mark's cool shadows only for the neutral accent.
  float chroma = max(max(uAccent.r, uAccent.g), uAccent.b) - min(min(uAccent.r, uAccent.g), uAccent.b);
  float silver = 1.0 - smoothstep(0.02, 0.12, chroma);
  color *= mix(vec3(1.0), vec3(0.73, 0.85, 1.1), silver * (1.0 - 0.48 * colorN));

  // Follow the same left, center and right stops as the composer.
  if (uGradient) {
    float x = cellCenter.x / uRes.x + 0.045 * sin(p.y * 2.0 + uTime * 0.36);
    color = mix(uFaint, uAccent, smoothstep(0.0, 0.5, x));
    color = mix(color, uBright, smoothstep(0.5, 1.0, x));
    color = mix(color, vec3(1.0), 0.10 + 0.27 * colorN);
  }
  float glint = smoothstep(0.81, 1.0, n) * (0.5 + 0.5 * sin(p.x * 5.0 - uTime * 0.7 + p.y));
  if (uGradient) {
    float wave = 0.5 + 0.5 * cos(6.2831853 * (cellCenter.x / uRes.x - uTime / 8.0) + p.y);
    glint = smoothstep(0.45, 0.95, n) * wave * wave;
  }
  color = mix(color, uHighlight, max(rippleLit, glint * 0.45));
  vColor = min(color, vec3(1.0));
  vAlpha = (0.48 + 0.52 * colorN + 0.22 * glint) * uIntensity * mix(0.6, 1.35, uDensity) * arrival * mask;

  gl_Position = vec4((cellIdx + aCorner) * uCell / uRes * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const FRAGMENT_SOURCE = `#version 300 es
precision highp float;

uniform sampler2D uGlyphs;

flat in vec3 vColor;
flat in float vAlpha;
flat in float vBlend;
in vec2 vUv;

out vec4 outColor;

void main() {
  vec2 pair = texture(uGlyphs, vUv).rg;
  float ink = mix(pair.r, pair.g, vBlend);
  float alpha = ink * vAlpha;
  outColor = vec4(vColor * alpha, alpha);
}
`;

export type Rgb = [number, number, number];

export type AsciiShaderFrame = {
  time: number;
  reveal: number;
  ripples: readonly AsciiRipple[];
  density: number;
  gradient?: boolean;
  faint: Rgb;
  bright: Rgb;
  accent: Rgb;
  highlight: Rgb;
};

export type AsciiClearZone = {
  centerX: number;
  centerY: number;
  radiusX: number;
  radiusY: number;
  footerHeight?: number;
};

export type AsciiShaderOptions = {
  glyphs?: string;
  clearing?: number;
  contrast?: number;
  detail?: number;
  scale?: number;
  intensity?: number;
};

const DEFAULTS: Required<AsciiShaderOptions> = {
  glyphs: GLYPHS,
  clearing: 1,
  contrast: 0.66,
  detail: 0.34,
  scale: 2.0,
  intensity: 0.42,
};

export type GlyphAtlasLayout = {
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  pad: number;
  stride: number;
};

export function glyphAtlasLayout(
  glyphCount: number,
  tileHeight: number,
): GlyphAtlasLayout {
  const tileH = Math.max(1, Math.round(tileHeight));
  const tileW = Math.max(1, Math.round(tileH * CELL_ASPECT));
  const pad = Math.max(ATLAS_PAD_MIN, Math.round(tileH * ATLAS_PAD_RATIO));
  const stride = tileW + pad * 2;
  return {
    width: Math.max(1, glyphCount) * stride,
    height: tileH + pad * 2,
    tileWidth: tileW,
    tileHeight: tileH,
    pad,
    stride,
  };
}

export function buildGlyphAtlas(
  glyphs: string,
  tileHeight = 28,
): GlyphAtlasLayout & { canvas: HTMLCanvasElement } {
  const layout = glyphAtlasLayout(glyphs.length, tileHeight);
  const canvas = document.createElement("canvas");
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { ...layout, canvas };
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "lighter";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const fontPx = Math.max(1, Math.round(layout.tileHeight * 0.86));
  ctx.font = `600 ${fontPx}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
  for (let i = 0; i < glyphs.length; i += 1) {
    if (glyphs[i] === " ") continue;
    const x = i * layout.stride + layout.pad + layout.tileWidth / 2;
    const y = layout.pad + layout.tileHeight * 0.54;
    ctx.fillStyle = "#f00";
    ctx.fillText(glyphs[i], x, y);
    if (i > 0) {
      ctx.fillStyle = "#0f0";
      ctx.fillText(glyphs[i], x - layout.stride, y);
    }
  }
  return { ...layout, canvas };
}

function compile(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export class AsciiShaderRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly buffer: WebGLBuffer;
  private readonly texture: WebGLTexture;
  private readonly uniforms = new Map<string, WebGLUniformLocation | null>();
  private readonly glyphCount: number;
  private readonly options: Required<AsciiShaderOptions>;
  private deviceWidth = 1;
  private deviceHeight = 1;
  private cell: [number, number] = [1, 1];
  private grid: [number, number] = [1, 1];
  private atlasSize: [number, number] = [1, 1];
  private tileSize: [number, number] = [1, 1];
  private tilePad = 1;
  private atlasTileHeight = 0;
  private clearCenter: [number, number] = [0, 0];
  private clearRadii: [number, number] = [1, 1];
  private pixelRatio = 1;
  private readonly rippleData = new Float32Array(MAX_ASCII_RIPPLES * 4);
  private readonly ripplePhaseB = new Float32Array(MAX_ASCII_RIPPLES);
  private footer = 0;
  private edgeFade = 0;

  private constructor(
    gl: WebGL2RenderingContext,
    program: WebGLProgram,
    buffer: WebGLBuffer,
    texture: WebGLTexture,
    options: Required<AsciiShaderOptions>,
  ) {
    this.gl = gl;
    this.program = program;
    this.buffer = buffer;
    this.texture = texture;
    this.options = options;
    this.glyphCount = options.glyphs.length;
  }

  static create(
    canvas: HTMLCanvasElement,
    options: AsciiShaderOptions = {},
  ): AsciiShaderRenderer | null {
    const resolved = { ...DEFAULTS, ...options };
    if (!resolved.glyphs.length) return null;
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      // EXTERNAL(WebGL2): WebGL2 clears/discards the drawing buffer after compositing unless
      // preserveDrawingBuffer is enabled, which incurs a full-canvas copy per frame and is
      // needed only for pixel readback in automated browser tests.
      preserveDrawingBuffer: navigator.webdriver === true,
    });
    if (!gl) return null;
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SOURCE);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SOURCE);
    if (!vertex || !fragment) {
      if (vertex) gl.deleteShader(vertex);
      if (fragment) gl.deleteShader(fragment);
      return null;
    }
    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      return null;
    }
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    const buffer = gl.createBuffer();
    if (!buffer) {
      gl.deleteProgram(program);
      return null;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const loc = gl.getAttribLocation(program, "aCorner");
    if (loc < 0) {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      return null;
    }
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    if (!texture) {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const renderer = new AsciiShaderRenderer(
      gl,
      program,
      buffer,
      texture,
      resolved,
    );
    for (const name of UNIFORM_NAMES) {
      const location =
        name === "uRipples" || name === "uRipplePhaseB"
          ? gl.getUniformLocation(program, `${name}[0]`)
          : gl.getUniformLocation(program, name);
      renderer.uniforms.set(name, location);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    return renderer;
  }

  private uploadAtlas(tileHeight: number) {
    const gl = this.gl;
    const atlas = buildGlyphAtlas(this.options.glyphs, tileHeight);
    this.atlasTileHeight = atlas.tileHeight;
    this.atlasSize = [atlas.width, atlas.height];
    this.tileSize = [atlas.tileWidth, atlas.tileHeight];
    this.tilePad = atlas.pad;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      atlas.canvas,
    );
  }

  resize(
    deviceWidth: number,
    deviceHeight: number,
    ratio: number,
    cssWidth: number,
    cssHeight: number,
    clear?: AsciiClearZone,
  ) {
    this.deviceWidth = Math.max(1, deviceWidth);
    this.deviceHeight = Math.max(1, deviceHeight);
    const cellHeight = CELL_HEIGHT * ratio;
    this.cell = [cellHeight * CELL_ASPECT, cellHeight];
    this.grid = [
      Math.max(1, Math.ceil(this.deviceWidth / this.cell[0])),
      Math.max(1, Math.ceil(this.deviceHeight / this.cell[1])),
    ];
    const tileHeight = Math.max(1, Math.round(cellHeight));
    if (tileHeight !== this.atlasTileHeight) this.uploadAtlas(tileHeight);
    this.pixelRatio = ratio;
    this.footer = clear?.footerHeight ?? cssHeight * 0.2 * ratio;
    this.edgeFade = 110 * ratio;
    if (clear) {
      this.clearCenter = [clear.centerX, clear.centerY];
      this.clearRadii = [
        Math.max(1, clear.radiusX),
        Math.max(1, clear.radiusY),
      ];
    } else {
      this.clearCenter = [this.deviceWidth * 0.5, this.deviceHeight * 0.5];
      this.clearRadii = [
        Math.max(1, Math.min(400, cssWidth * 0.44) * ratio),
        Math.max(1, Math.min(190, cssHeight * 0.34) * ratio),
      ];
    }
    this.gl.viewport(0, 0, this.deviceWidth, this.deviceHeight);
  }

  draw(frame: AsciiShaderFrame) {
    if (this.atlasTileHeight === 0) return;
    const gl = this.gl;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    const u = (name: string) => this.uniforms.get(name) ?? null;
    gl.uniform2f(u("uRes"), this.deviceWidth, this.deviceHeight);
    gl.uniform1f(u("uTime"), frame.time);
    gl.uniform2f(u("uCell"), this.cell[0], this.cell[1]);
    gl.uniform1i(u("uCols"), this.grid[0]);
    gl.uniform1f(u("uGlyphCount"), this.glyphCount);
    gl.uniform2f(u("uAtlas"), this.atlasSize[0], this.atlasSize[1]);
    gl.uniform2f(u("uTile"), this.tileSize[0], this.tileSize[1]);
    gl.uniform1f(u("uTilePad"), this.tilePad);
    const rippleData = this.rippleData;
    const ripplePhaseB = this.ripplePhaseB;
    rippleData.fill(0);
    ripplePhaseB.fill(0);
    for (let i = 0; i < MAX_ASCII_RIPPLES; i += 1) {
      const ripple = frame.ripples[i];
      const base = i * 4;
      if (ripple) {
        rippleData[base] = ripple.x;
        rippleData[base + 1] = ripple.y;
        rippleData[base + 2] = ripple.ageMs;
        rippleData[base + 3] = ripple.phaseA;
        ripplePhaseB[i] = ripple.phaseB;
      } else {
        rippleData[base + 2] = -1;
      }
    }
    gl.uniform1f(u("uPixelRatio"), this.pixelRatio);
    gl.uniform4fv(u("uRipples"), rippleData);
    gl.uniform1fv(u("uRipplePhaseB"), ripplePhaseB);
    gl.uniform2f(u("uClearCenter"), this.clearCenter[0], this.clearCenter[1]);
    gl.uniform2f(u("uClearRadii"), this.clearRadii[0], this.clearRadii[1]);
    gl.uniform1f(u("uClearing"), this.options.clearing);
    gl.uniform1f(u("uContrast"), this.options.contrast);
    gl.uniform1f(u("uDetail"), this.options.detail);
    gl.uniform1f(u("uScale"), this.options.scale);
    gl.uniform1f(u("uReveal"), frame.reveal);
    gl.uniform1f(u("uBandHalf"), REVEAL_BAND);
    gl.uniform1f(u("uIntensity"), this.options.intensity);
    gl.uniform1f(u("uDensity"), frame.density);
    gl.uniform1f(u("uFooter"), this.footer);
    gl.uniform1f(u("uEdgeFade"), this.edgeFade);
    gl.uniform1i(u("uGradient"), frame.gradient ? 1 : 0);
    gl.uniform3f(u("uFaint"), frame.faint[0], frame.faint[1], frame.faint[2]);
    gl.uniform3f(
      u("uBright"),
      frame.bright[0],
      frame.bright[1],
      frame.bright[2],
    );
    gl.uniform3f(
      u("uAccent"),
      frame.accent[0],
      frame.accent[1],
      frame.accent[2],
    );
    gl.uniform3f(
      u("uHighlight"),
      frame.highlight[0],
      frame.highlight[1],
      frame.highlight[2],
    );
    gl.uniform1i(u("uGlyphs"), 0);
    gl.drawArraysInstanced(
      gl.TRIANGLE_STRIP,
      0,
      4,
      this.grid[0] * this.grid[1],
    );
  }

  dispose() {
    const gl = this.gl;
    gl.deleteTexture(this.texture);
    gl.deleteBuffer(this.buffer);
    gl.deleteProgram(this.program);
  }
}
