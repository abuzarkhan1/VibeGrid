// WebGL2 ASCII shader field: a drifting noise field drawn in monospace glyphs.
// The field is evaluated once per character cell in the vertex shader (one
// instanced quad per cell), so its cost scales with the glyph grid instead of
// the pixel count. Each cell picks a single glyph from the ramp, ordered-dither
// stepping between neighbours instead of crossfading, and the fragment shader
// only samples that glyph from an atlas rasterised at the cell's device size.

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

/**
 * Glyph ramp ordered from least ink to most; a leading space leaves dim cells
 * empty. Punctuation, digits and brackets carry the shading, so the field reads
 * as classic ASCII art instead of soft noise.
 */
export const GLYPHS = " .,:;-~=+*!?/|\\<>^()[]{}10#%&$@";

/** Height of one character cell in CSS pixels. */
export const CELL_HEIGHT = 16;
/** Monospace cell width as a fraction of its height. */
export const CELL_ASPECT = 0.6;

/** Seconds the arrival reveal takes to sweep the field. */
export const REVEAL_SECONDS = 1.15;
/** Half-width of the arrival decode band, as a fraction of the pane diagonal. */
export const REVEAL_BAND = 0.09;

/** Padding around each glyph tile in the atlas, as a fraction of the tile height. */
const ATLAS_PAD_RATIO = 0.1;
const ATLAS_PAD_MIN = 2;

/** Uniforms the renderer sets; every one of them is declared in a shader stage. */
export const UNIFORM_NAMES = [
  "uRes",
  "uTime",
  "uCell",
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
uniform vec3 uFaint;
uniform vec3 uBright;
uniform vec3 uAccent;
uniform vec3 uHighlight;

flat out vec3 vColor;
flat out float vAlpha;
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

// Cheap value noise for the secondary layers; a fraction of simplex's cost.
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// 4x4 ordered-dither threshold in [0, 1): 16 evenly spaced levels.
float bayer2(vec2 a) {
  a = floor(a);
  return fract(a.x * 0.5 + a.y * a.y * 0.75);
}

float bayer4(vec2 a) {
  return bayer2(a * 0.5) * 0.25 + bayer2(a);
}

// Rolling bands warped by drifting noise, broken up by finer detail.
float field(vec2 p, float t) {
  float warp = snoise(vec3(p * 0.85, t * 0.22));
  float drift = snoise(vec3(p * 2.1 + vec2(7.3, 1.9), t * 0.34));
  float waves = sin((p.y * 2.4 + warp * 1.25 + drift * 0.35) * 3.14159265 - t * 0.5);
  float n = waves * 0.5 + 0.5;
  float cloud = snoise(vec3(p * 1.55 + vec2(3.1, 5.7), t * 0.28)) * 0.5 + 0.5;
  n = mix(n, cloud, uDetail * 0.45);
  float fine = vnoise(p * 4.8 + vec2(t * 0.35, -t * 0.22));
  n = mix(n, fine, uDetail * 0.16);
  return clamp(n, 0.0, 1.0);
}

void main() {
  float cols = ceil(uRes.x / uCell.x);
  float col = mod(float(gl_InstanceID), cols);
  float row = floor(float(gl_InstanceID) / cols);
  vec2 cellIdx = vec2(col, row);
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

  float n = field(p, uTime);
  // Lift the field so mid-tones carry ink, then stretch its range.
  n = clamp((n - 0.5) * (1.0 + uContrast * 1.1) + 0.52, 0.0, 1.0);
  n = pow(n, 1.15);

  // Calm swells where the field rests: only ridges carry ink, so the texture
  // reads as bands with room to breathe instead of an even grain.
  float calm = vnoise(p * 1.15 + vec2(11.7 + uTime * 0.06, 4.3 - uTime * 0.05));
  calm = 0.5 + (calm - 0.5) * 0.8;
  n *= smoothstep(mix(0.50, 0.26, uDensity), mix(0.70, 0.46, uDensity), calm);

  // A click ripple adds density on its crest and removes it in its trough.
  n = clamp(n + rippleDelta, 0.0, 1.0);

  // Empty ellipse behind the landing copy; the field returns gradually around it.
  vec2 q = (cellCenter - uClearCenter) / max(uClearRadii, vec2(1.0));
  n *= mix(1.0, smoothstep(0.68, 1.35, length(q)), uClearing);

  // Keep the composer band quiet, soften the sidebar seam and the corners.
  n *= smoothstep(uFooter * 0.35, uFooter, cellCenter.y);
  n *= smoothstep(0.0, uEdgeFade, cellCenter.x);
  float vig = 1.0 - smoothstep(0.40, 0.92, length((cellCenter / uRes - 0.5) * vec2(1.0, 0.92)));
  n *= 0.35 + 0.65 * vig;

  // Arrival: a decode band sweeps the field diagonally. Cells ahead stay dark,
  // cells under the band scramble between ramp glyphs, cells behind settle.
  float across = (cellCenter.x * 0.6 + (uRes.y - cellCenter.y) * 0.4) / (uRes.x * 0.6 + uRes.y * 0.4);
  float lead = -uBandHalf + uReveal * (1.0 + 2.0 * uBandHalf);
  float ahead = across - lead;

  float g = n * (uGlyphCount - 1.0);
  float colorN = n;
  float alphaMul = 1.0;
  if (ahead > uBandHalf) {
    alphaMul = 0.0;
  } else if (ahead > -uBandHalf) {
    float flicker = floor(uTime * 11.0);
    g = 1.0 + floor(hash21(cellIdx + vec2(flicker, flicker * 0.37)) * (uGlyphCount - 1.0));
    alphaMul = 0.72;
    colorN = max(n, 0.55);
  }

  // One glyph per cell: the ordered-dither threshold decides whether the cell
  // steps up to the next ramp entry, so neighbours blend without ghosting.
  float threshold = bayer4(cellIdx) + 0.03125;
  g = min(floor(g) + (fract(g) > threshold ? 1.0 : 0.0), uGlyphCount - 1.0);

  // Spaces and cells the masks/reveal emptied collapse off-screen: no quad,
  // no fragments, no atlas sample. Roughly half the grid is skipped this way.
  if (alphaMul <= 0.0 || g < 0.5) {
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

  vec3 color = mix(uFaint, uBright, smoothstep(0.35, 0.95, colorN));
  color = mix(color, uAccent, smoothstep(0.70, 1.0, colorN) * 0.55);
  color = mix(color, uHighlight, rippleLit);
  vColor = color;
  vAlpha = (0.30 + 0.70 * colorN) * uIntensity * mix(0.6, 1.35, uDensity) * alphaMul;

  gl_Position = vec4((cellIdx + aCorner) * uCell / uRes * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const FRAGMENT_SOURCE = `#version 300 es
precision highp float;

uniform sampler2D uGlyphs;

flat in vec3 vColor;
flat in float vAlpha;
in vec2 vUv;

out vec4 outColor;

void main() {
  float ink = texture(uGlyphs, vUv).a;
  float alpha = ink * vAlpha;
  outColor = vec4(vColor * alpha, alpha);
}
`;

export type Rgb = [number, number, number];

export type AsciiShaderFrame = {
  /** Seconds since the field started drifting. */
  time: number;
  /** Arrival progress, 0 to 1. */
  reveal: number;
  /** Active click ripples, in CSS pixels from the top-left; extras are ignored. */
  ripples: readonly AsciiRipple[];
  /** Field density, 0 (sparse) to 1 (lush). */
  density: number;
  /** Faintest glyph colour, 0 to 1 per channel. */
  faint: Rgb;
  /** Heaviest glyph colour, 0 to 1 per channel. */
  bright: Rgb;
  /** Tint for the brightest ridges, 0 to 1 per channel. */
  accent: Rgb;
  /** Tint for a ripple's lit crest, 0 to 1 per channel. */
  highlight: Rgb;
};

/** Elliptical clearing behind the landing copy, in device pixels. */
export type AsciiClearZone = {
  centerX: number;
  centerY: number;
  radiusX: number;
  radiusY: number;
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
  intensity: 0.36,
};

export type GlyphAtlasLayout = {
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  pad: number;
  stride: number;
};

/**
 * Atlas geometry for glyphs rasterised at the cell's device-pixel size. Every
 * tile carries transparent padding so bilinear sampling at a cell edge only
 * ever blends with empty pixels, never with the neighbouring glyph.
 */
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

/** Rasterises the glyph ramp into a one-row padded atlas of white glyphs on alpha. */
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
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const fontPx = Math.max(1, Math.round(layout.tileHeight * 0.86));
  ctx.font = `600 ${fontPx}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
  for (let i = 0; i < glyphs.length; i += 1) {
    if (glyphs[i] === " ") continue;
    ctx.fillText(
      glyphs[i],
      i * layout.stride + layout.pad + layout.tileWidth / 2,
      layout.pad + layout.tileHeight / 2 + layout.tileHeight * 0.04,
    );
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
      // Keeping the buffer costs a full-canvas copy per frame; only automated
      // browser tests read pixels back after the frame has been composited.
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
    if (!program) return null;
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
    // Unit quad corners, drawn as a triangle strip once per character cell.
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
    // The atlas is rasterised lazily in resize(), once the cell size is known.
    return renderer;
  }

  /** Rasterises the glyph ramp at the device-pixel cell height, once per size. */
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
    this.footer = Math.min(250, Math.max(110, cssHeight * 0.26)) * ratio;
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
    gl.uniform3f(u("uFaint"), frame.faint[0], frame.faint[1], frame.faint[2]);
    gl.uniform3f(u("uBright"), frame.bright[0], frame.bright[1], frame.bright[2]);
    gl.uniform3f(u("uAccent"), frame.accent[0], frame.accent[1], frame.accent[2]);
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
