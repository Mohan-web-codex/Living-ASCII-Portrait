"use client";

import React, { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface ASCIITextProps {
  text?: string;
  asciiFontSize?: number;
  charset?: string;
  colors?: string[];
  textColor?: string;
  fontFamily?: string;
  fontWeight?: number;
  textScale?: number;
  blocks?: number;
  waves?: number;
  waveSpeed?: number;
  chroma?: number;
  tilt?: number;
  hueShift?: number;
  scramble?: number;
  clickRipple?: boolean;
  intro?: boolean;
  idle?: boolean;
  interactive?: boolean;
  theme?: "dark" | "light";
  dropDuration?: number;
  triggerRippleKey?: number;
  paused?: boolean;
  onEntranceComplete?: () => void;
  className?: string;
  style?: React.CSSProperties;
}

const DEFAULT_CHARSET =
  " .'`^\",:;Il!i~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";

const PASS1_VERT = `#version 300 es
precision highp float;

in vec2 aPos;
in vec2 aUv;

uniform float uTime;
uniform float uWaves;
uniform float uWaveSpeed;
uniform float uTilt;
uniform float uIdle;
uniform vec2 uTiltXY;
uniform vec2 uPlaneSize;
uniform float uContainerAspect;

out vec2 vUv;

void main() {
  vUv = vec2(aUv.x, 1.0 - aUv.y);
  float wt = uTime * (1.8 * uWaveSpeed);
  float wy = sin(aPos.x * 2.4 + wt * 0.95) * 0.024 * uWaves
           + cos(aPos.x * 1.3 - wt * 0.6) * 0.012 * uWaves;
  float wz = sin(aPos.x * 3.1 + wt) * 0.052 * uWaves
           + cos(aPos.y * 4.2 - wt * 0.85) * 0.032 * uWaves;

  float idleX = sin(uTime * 0.72) * 0.065 * uIdle;
  float idleY = cos(uTime * 0.56) * 0.095 * uIdle;
  float rotY = uTiltXY.x * uTilt + idleY;
  float rotX = uTiltXY.y * uTilt + idleX;

  vec3 p = vec3(
    aPos.x * uPlaneSize.x,
    aPos.y * uPlaneSize.y + wy,
    wz
  );

  float cy = cos(rotY);
  float sy = sin(rotY);
  float x1 = p.x * cy - p.z * sy;
  float z1 = p.x * sy + p.z * cy;

  float cx = cos(rotX);
  float sx = sin(rotX);
  float y2 = p.y * cx - z1 * sx;
  float z2 = p.y * sx + z1 * cx;

  float depth = max(0.85, 2.2 - z2);
  float proj = 2.2 / depth;

  gl_Position = vec4(
    (x1 / max(0.25, uContainerAspect)) * proj,
    y2 * proj,
    clamp(z2 * 0.12, -0.9, 0.9),
    1.0
  );
}
`;

const PASS1_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uTextTex;
out vec4 outColor;

void main() {
  vec4 c = texture(uTextTex, vUv);
  if (c.a < 0.02) discard;
  outColor = c;
}
`;

const PASS2_VERT = `#version 300 es
precision highp float;

in vec2 aPos;
in vec2 aUv;
out vec2 vUv;

void main() {
  vUv = aUv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const PASS2_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uFboTex;
uniform sampler2D uGlyphTex;
uniform vec2 uSize;
uniform float uAsciiFontSize;
uniform float uDpr;
uniform float uCharsetLen;
uniform float uTime;
uniform float uBlocks;
uniform float uChroma;
uniform float uHueShift;
uniform float uScramble;
uniform vec3 uTextColor;
uniform vec2 uMousePx;
uniform float uMouseActive;
uniform vec2 uRippleOrigin;
uniform float uRippleTime;
uniform float uClickRipple;
uniform float uIntro;
uniform float uDrop;
uniform float uLightTheme;

out vec4 outColor;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 hueRotate(vec3 col, float angle) {
  const vec3 k = vec3(0.57735);
  float c = cos(angle);
  float s = sin(angle);
  return col * c + cross(k, col) * s + k * dot(k, col) * (1.0 - c);
}

void main() {
  float cellH = max(5.0, uAsciiFontSize * uDpr);
  float cellW = max(3.6, cellH * 0.66);
  vec2 cellSize = vec2(cellW, cellH);

  vec2 cell = floor(gl_FragCoord.xy / cellSize);
  vec2 center = (cell + 0.5) * cellSize;
  vec2 localUv = fract(gl_FragCoord.xy / cellSize);

  // Top-to-bottom falling rain drop frontier (GLSL y=uSize.y at top -> y=0 at bottom)
  float rowNorm = clamp(1.0 - center.y / max(1.0, uSize.y), 0.0, 1.0);
  float colJitter = hash(vec2(cell.x * 0.73, 1.9)) * 0.22;
  float dropFront = uDrop * 1.32 - colJitter;
  float aboveDist = dropFront - rowNorm;

  if (uDrop < 0.998 && aboveDist < -0.025) {
    outColor = vec4(0.0);
    return;
  }

  float frontierBand = (uDrop < 0.998 && aboveDist < 0.14)
    ? (1.0 - smoothstep(-0.025, 0.14, aboveDist))
    : 0.0;

  vec2 samplePx = center;
  samplePx.y += frontierBand * cellH * 2.1;

  // Click shockwave radial UV offset
  float rippleBand = 0.0;
  if (uClickRipple > 0.5 && uRippleTime >= 0.0 && uRippleTime < 1.15) {
    float rDist = length(center - uRippleOrigin);
    float ringR = uRippleTime * max(uSize.x, uSize.y) * 0.92;
    float dRing = abs(rDist - ringR);
    float bandW = max(48.0, 88.0 * uDpr);
    if (dRing < bandW) {
      rippleBand = exp(-(dRing * dRing) / (2.0 * (bandW * 0.36) * (bandW * 0.36))) * (1.0 - uRippleTime / 1.15);
      vec2 dir = normalize(center - uRippleOrigin + vec2(0.001));
      samplePx += dir * rippleBand * cellH * 1.25;
    }
  }

  vec2 sampleUv = clamp(samplePx / max(vec2(1.0), uSize), 0.0, 1.0);
  float chromaSpread = (uChroma * 1.65 * uDpr + rippleBand * 4.5 * uDpr) / max(1.0, uSize.x);
  vec4 rSample = texture(uFboTex, sampleUv + vec2(chromaSpread, 0.0));
  vec4 gSample = texture(uFboTex, sampleUv);
  vec4 bSample = texture(uFboTex, sampleUv - vec2(chromaSpread, 0.0));

  vec3 col = vec3(rSample.r, gSample.g, bSample.b);
  float srcAlpha = max(max(rSample.a, gSample.a), bSample.a);
  if (srcAlpha < 0.04) {
    outColor = vec4(0.0);
    return;
  }

  // Optional cursor hue shift
  if (uHueShift > 0.01 && uMouseActive > 0.01) {
    vec2 mNorm = (uMousePx / max(vec2(1.0), uSize)) - 0.5;
    float hueAngle = atan(mNorm.y, mNorm.x) * uHueShift * 0.85 * uMouseActive;
    col = hueRotate(col, hueAngle);
  }

  float lum = clamp(dot(col, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
  float glyphSeed = hash(cell + floor(uTime * 15.0) * 0.137);
  float randomGlyph = floor(glyphSeed * max(2.0, uCharsetLen - 1.0)) + 1.0;

  // Interactive cursor scramble envelope
  float mouseScramble = 0.0;
  if (uMouseActive > 0.01 && uScramble > 0.01) {
    float md = length(center - uMousePx);
    float mr = max(72.0, 132.0 * uDpr) * (0.55 + uScramble * 0.55);
    mouseScramble = (1.0 - smoothstep(0.0, mr, md)) * uMouseActive * uScramble;
  }

  float chaos = clamp(
    frontierBand * 0.95 + uIntro * 0.85 + mouseScramble * 0.9 + rippleBand * 0.8,
    0.0,
    1.0
  );

  float baseIdx = floor(pow(lum, 0.88) * max(1.0, uCharsetLen - 1.0));
  float chosenIdx = (hash(cell * 1.13 + floor(uTime * 18.0)) < chaos)
    ? randomGlyph
    : max(1.0, baseIdx);
  chosenIdx = clamp(chosenIdx, 0.0, uCharsetLen - 1.0);

  vec2 paddedLocal = vec2(
    mix(0.14, 0.86, localUv.x),
    mix(0.14, 0.86, 1.0 - localUv.y)
  );
  float gx = (chosenIdx + paddedLocal.x) / max(1.0, uCharsetLen);
  float glyphAlpha = texture(uGlyphTex, vec2(gx, paddedLocal.y)).r;

  // Mosaic blocks underlay + glowing ASCII character ink
  float blockOp = uBlocks * srcAlpha * (0.36 + 0.42 * lum);
  vec3 blockCol = col * (0.72 + 0.48 * lum);
  vec3 inkTint = mix(col * 1.38, uTextColor, uLightTheme > 0.5 ? 0.36 : 0.46);
  inkTint += vec3(0.45) * frontierBand + vec3(0.32) * rippleBand;

  vec3 finalCol = mix(blockCol * blockOp, clamp(inkTint, 0.0, 1.0), glyphAlpha);
  float finalAlpha = clamp(max(blockOp, glyphAlpha * srcAlpha * 0.94), 0.0, 1.0);

  outColor = vec4(finalCol, finalAlpha);
}
`;

function hexToRgbNorm(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "f").slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return [0.98, 0.98, 0.96];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

function compileShader(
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

function createProgram(
  gl: WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string,
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function buildPlaneBuffers(gl: WebGL2RenderingContext, segX: number, segY: number) {
  const verts: number[] = [];
  const indices: number[] = [];
  for (let iy = 0; iy <= segY; iy++) {
    const v = iy / segY;
    const py = v * 2 - 1;
    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const px = u * 2 - 1;
      verts.push(px, py, u, v);
    }
  }
  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = ix + (segX + 1) * iy;
      const b = ix + (segX + 1) * (iy + 1);
      const c = ix + 1 + (segX + 1) * (iy + 1);
      const d = ix + 1 + (segX + 1) * iy;
      indices.push(a, b, d, b, c, d);
    }
  }
  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  const ebo = gl.createBuffer();
  if (!vao || !vbo || !ebo) return null;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
  gl.bindVertexArray(null);
  return { vao, vbo, ebo, count: indices.length };
}

function drawTextTextureCanvas(
  text: string,
  colors: string[],
  fontFamily: string,
  fontWeight: number,
): { canvas: HTMLCanvasElement; textAspect: number } {
  const lines = text
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((_, idx, arr) => idx < arr.length - 1 || arr[idx].length > 0);
  const safeLines = lines.length > 0 ? lines : ["HELLO"];

  const TEXT_PX = 128;
  const lineH = safeLines.length > 1 ? TEXT_PX * 0.96 : TEXT_PX * 1.08;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    canvas.width = 512;
    canvas.height = 256;
    return { canvas, textAspect: 2 };
  }

  ctx.font = `${fontWeight} ${TEXT_PX}px ${fontFamily}`;
  let maxW = 120;
  for (const line of safeLines) {
    const m = ctx.measureText(line || " ").width;
    if (m > maxW) maxW = m;
  }

  const padX = 44;
  const padY = safeLines.length > 1 ? 20 : 34;
  const w = Math.min(2048, Math.max(256, Math.ceil(maxW + padX * 2)));
  const h = Math.min(1024, Math.max(160, Math.ceil(safeLines.length * lineH + padY * 2)));
  canvas.width = w;
  canvas.height = h;

  ctx.clearRect(0, 0, w, h);
  ctx.font = `${fontWeight} ${TEXT_PX}px ${fontFamily}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const palette = colors.length > 0 ? colors : ["#ff6188", "#fc9867", "#ffd866"];
  const grad = ctx.createLinearGradient(0, padY, w, h - padY);
  if (palette.length === 1) {
    grad.addColorStop(0, palette[0]);
    grad.addColorStop(1, palette[0]);
  } else {
    palette.forEach((c, idx) => {
      grad.addColorStop(idx / Math.max(1, palette.length - 1), c);
    });
  }
  ctx.fillStyle = grad;

  const totalH = safeLines.length * lineH;
  const startY = (h - totalH) * 0.5 + lineH * 0.5;
  safeLines.forEach((line, i) => {
    ctx.fillText(line, w * 0.5, startY + i * lineH);
  });

  return { canvas, textAspect: w / Math.max(1, h) };
}

function buildGlyphAtlasCanvas(
  charset: string,
  asciiFontSize: number,
  dpr: number,
  fontFamily: string,
  fontWeight: number,
): HTMLCanvasElement {
  const slotH = Math.max(18, Math.ceil(asciiFontSize * dpr * 1.5));
  const slotW = slotH;
  const len = Math.max(2, charset.length);
  const canvas = document.createElement("canvas");
  canvas.width = len * slotW;
  canvas.height = slotH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#ffffff";
  ctx.font = `${fontWeight} ${Math.round(slotH * 0.72)}px ${fontFamily}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (let i = 0; i < len; i++) {
    ctx.fillText(charset[i], i * slotW + slotW * 0.5, slotH * 0.52);
  }
  return canvas;
}

export function ASCIIText({
  text = "Hey!",
  asciiFontSize = 8,
  charset = DEFAULT_CHARSET,
  colors = ["#ff6188", "#fc9867", "#ffd866"],
  textColor = "#fdf9f3",
  fontFamily = "'Geist Mono', 'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  fontWeight = 700,
  textScale = 1,
  blocks = 0.82,
  waves = 0.85,
  waveSpeed = 0.95,
  chroma = 0.85,
  tilt = 0.9,
  hueShift = 0.35,
  scramble = 0.55,
  clickRipple = true,
  intro = true,
  idle = true,
  interactive = true,
  theme = "dark",
  dropDuration = 1350,
  triggerRippleKey = 0,
  paused = false,
  onEntranceComplete,
  className,
  style,
}: ASCIITextProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [webglUnsupported, setWebglUnsupported] = useState(false);

  const pausedRef = useRef(paused);
  const wakeRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    pausedRef.current = paused;
    if (!paused) {
      wakeRef.current?.();
    }
  }, [paused]);

  const onCompleteRef = useRef(onEntranceComplete);
  useEffect(() => {
    onCompleteRef.current = onEntranceComplete;
  }, [onEntranceComplete]);

  const propsRef = useRef({
    text,
    asciiFontSize,
    charset,
    colors,
    textColor,
    fontFamily,
    fontWeight,
    textScale,
    blocks,
    waves,
    waveSpeed,
    chroma,
    tilt,
    hueShift,
    scramble,
    clickRipple,
    intro,
    idle,
    interactive,
    theme,
    dropDuration,
  });
  useEffect(() => {
    propsRef.current = {
      text,
      asciiFontSize,
      charset,
      colors,
      textColor,
      fontFamily,
      fontWeight,
      textScale,
      blocks,
      waves,
      waveSpeed,
      chroma,
      tilt,
      hueShift,
      scramble,
      clickRipple,
      intro,
      idle,
      interactive,
      theme,
      dropDuration,
    };
  });

  const manualRippleRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (triggerRippleKey > 0) {
      manualRippleRef.current?.();
    }
  }, [triggerRippleKey]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      premultipliedAlpha: false,
      powerPreference: "high-performance",
    });

    if (!gl) {
      setWebglUnsupported(true);
      return;
    }

    const prog1 = createProgram(gl, PASS1_VERT, PASS1_FRAG);
    const prog2 = createProgram(gl, PASS2_VERT, PASS2_FRAG);
    const planeMesh = buildPlaneBuffers(gl, 44, 24);
    const quadMesh = buildPlaneBuffers(gl, 1, 1);

    if (!prog1 || !prog2 || !planeMesh || !quadMesh) {
      setWebglUnsupported(true);
      return;
    }

    const fbo = gl.createFramebuffer();
    const fboTex = gl.createTexture();
    const textTex = gl.createTexture();
    const glyphTex = gl.createTexture();
    if (!fbo || !fboTex || !textTex || !glyphTex) {
      setWebglUnsupported(true);
      return;
    }

    const u1 = {
      uTime: gl.getUniformLocation(prog1, "uTime"),
      uWaves: gl.getUniformLocation(prog1, "uWaves"),
      uWaveSpeed: gl.getUniformLocation(prog1, "uWaveSpeed"),
      uTilt: gl.getUniformLocation(prog1, "uTilt"),
      uIdle: gl.getUniformLocation(prog1, "uIdle"),
      uTiltXY: gl.getUniformLocation(prog1, "uTiltXY"),
      uPlaneSize: gl.getUniformLocation(prog1, "uPlaneSize"),
      uContainerAspect: gl.getUniformLocation(prog1, "uContainerAspect"),
      uTextTex: gl.getUniformLocation(prog1, "uTextTex"),
    };
    const u2 = {
      uFboTex: gl.getUniformLocation(prog2, "uFboTex"),
      uGlyphTex: gl.getUniformLocation(prog2, "uGlyphTex"),
      uSize: gl.getUniformLocation(prog2, "uSize"),
      uAsciiFontSize: gl.getUniformLocation(prog2, "uAsciiFontSize"),
      uDpr: gl.getUniformLocation(prog2, "uDpr"),
      uCharsetLen: gl.getUniformLocation(prog2, "uCharsetLen"),
      uTime: gl.getUniformLocation(prog2, "uTime"),
      uBlocks: gl.getUniformLocation(prog2, "uBlocks"),
      uChroma: gl.getUniformLocation(prog2, "uChroma"),
      uHueShift: gl.getUniformLocation(prog2, "uHueShift"),
      uScramble: gl.getUniformLocation(prog2, "uScramble"),
      uTextColor: gl.getUniformLocation(prog2, "uTextColor"),
      uMousePx: gl.getUniformLocation(prog2, "uMousePx"),
      uMouseActive: gl.getUniformLocation(prog2, "uMouseActive"),
      uRippleOrigin: gl.getUniformLocation(prog2, "uRippleOrigin"),
      uRippleTime: gl.getUniformLocation(prog2, "uRippleTime"),
      uClickRipple: gl.getUniformLocation(prog2, "uClickRipple"),
      uIntro: gl.getUniformLocation(prog2, "uIntro"),
      uDrop: gl.getUniformLocation(prog2, "uDrop"),
      uLightTheme: gl.getUniformLocation(prog2, "uLightTheme"),
    };

    const state = {
      width: Math.max(1, container.clientWidth),
      height: Math.max(1, container.clientHeight),
      dpr: Math.min(window.devicePixelRatio || 1, 2),
      textAspect: 2.2,
      textKey: "",
      glyphKey: "",
      charsetLen: propsRef.current.charset.length || DEFAULT_CHARSET.length,
      mx: 0,
      my: 0,
      targetMx: 0,
      targetMy: 0,
      mouseActive: 0,
      pointerInside: false,
      rippleX: 0,
      rippleY: 0,
      rippleAge: 99,
      entranceCompleted: false,
    };

    const syncTextTexture = () => {
      const s = propsRef.current;
      const key = `${s.text}|${s.colors.join(",")}|${s.fontFamily}|${s.fontWeight}`;
      if (state.textKey === key) return;
      state.textKey = key;

      const { canvas: tc, textAspect } = drawTextTextureCanvas(
        s.text,
        s.colors,
        s.fontFamily,
        s.fontWeight,
      );
      state.textAspect = textAspect;

      gl.bindTexture(gl.TEXTURE_2D, textTex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tc);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    };

    const syncGlyphTexture = () => {
      const s = propsRef.current;
      const safeSet = s.charset.length >= 2 ? s.charset : DEFAULT_CHARSET;
      const key = `${safeSet}|${s.asciiFontSize}|${state.dpr}|${s.fontFamily}|${s.fontWeight}`;
      if (state.glyphKey === key) return;
      state.glyphKey = key;
      state.charsetLen = safeSet.length;

      const gc = buildGlyphAtlasCanvas(
        safeSet,
        s.asciiFontSize,
        state.dpr,
        s.fontFamily,
        s.fontWeight,
      );
      gl.bindTexture(gl.TEXTURE_2D, glyphTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, gc);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    };

    const resizeBuffers = () => {
      const rect = container.getBoundingClientRect();
      state.width = Math.max(64, Math.round(rect.width));
      state.height = Math.max(48, Math.round(rect.height));
      state.dpr = Math.min(window.devicePixelRatio || 1, 2);

      const pw = Math.round(state.width * state.dpr);
      const ph = Math.round(state.height * state.dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }

      gl.bindTexture(gl.TEXTURE_2D, fboTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        pw,
        ph,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        fboTex,
        0,
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    };

    resizeBuffers();
    syncTextTexture();
    syncGlyphTexture();

    const ro = new ResizeObserver(() => resizeBuffers());
    ro.observe(container);

    manualRippleRef.current = () => {
      state.rippleX = canvas.width * 0.5;
      state.rippleY = canvas.height * 0.5;
      state.rippleAge = 0;
    };

    const updatePointer = (clientX: number, clientY: number) => {
      if (!propsRef.current.interactive) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((clientY - rect.top) / rect.height) * 2 - 1;
      state.targetMx = nx;
      state.targetMy = ny;
      state.pointerInside = true;
    };

    const onPointerMove = (e: PointerEvent) => {
      updatePointer(e.clientX, e.clientY);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!propsRef.current.interactive) return;
      updatePointer(e.clientX, e.clientY);
      if (propsRef.current.clickRipple) {
        const rect = canvas.getBoundingClientRect();
        state.rippleX = (e.clientX - rect.left) * state.dpr;
        state.rippleY = (rect.height - (e.clientY - rect.top)) * state.dpr;
        state.rippleAge = 0;
      }
    };

    const onPointerLeave = () => {
      state.pointerInside = false;
      state.targetMx = 0;
      state.targetMy = 0;
    };

    canvas.addEventListener("pointermove", onPointerMove, { passive: true });
    canvas.addEventListener("pointerdown", onPointerDown, { passive: true });
    canvas.addEventListener("pointerleave", onPointerLeave, { passive: true });
    canvas.addEventListener("pointercancel", onPointerLeave, { passive: true });

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let startAt = performance.now();
    let lastAt = startAt;
    let rafId = 0;
    let active = true;

    const tick = (now: number) => {
      rafId = 0;
      if (!active || pausedRef.current) return;
      if (lastAt === 0) lastAt = now;

      const s = propsRef.current;
      const isReduced = reducedMotion.matches;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastAt) * 0.001));
      lastAt = now;
      const elapsedMs = Math.max(0, now - startAt);
      const t = elapsedMs * 0.001;

      syncTextTexture();
      syncGlyphTexture();

      const dropDur = Math.max(250, s.dropDuration);
      const dropLin = isReduced ? 1 : Math.min(1, elapsedMs / dropDur);
      const dropEase = 1 - Math.pow(1 - dropLin, 3);

      const introLin = isReduced || !s.intro ? 0 : Math.max(0, 1 - elapsedMs / 950);

      if (dropLin >= 1 && !state.entranceCompleted) {
        state.entranceCompleted = true;
        onCompleteRef.current?.();
      }

      const mouseFilter = 1 - Math.exp(-dt * 12);
      state.mx += (state.targetMx - state.mx) * mouseFilter;
      state.my += (state.targetMy - state.my) * mouseFilter;
      state.mouseActive += ((state.pointerInside ? 1 : 0) - state.mouseActive) * (1 - Math.exp(-dt * 8));
      state.rippleAge += dt;

      const containerAspect = state.width / Math.max(1, state.height);
      const maxHeightByWidth = (containerAspect * 0.86) / Math.max(0.25, state.textAspect);
      const planeHeight = Math.min(0.56 * s.textScale, maxHeightByWidth * s.textScale);
      const planeWidth = planeHeight * state.textAspect;

      canvas.dataset.drop = dropEase.toFixed(3);
      canvas.dataset.textAspect = state.textAspect.toFixed(3);

      // PASS 1: 3D tilted wavy plane into offscreen FBO
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);

      gl.useProgram(prog1);
      gl.uniform1f(u1.uTime, isReduced ? 0 : t);
      gl.uniform1f(u1.uWaves, isReduced ? 0 : s.waves);
      gl.uniform1f(u1.uWaveSpeed, s.waveSpeed);
      gl.uniform1f(u1.uTilt, isReduced ? 0 : s.tilt);
      gl.uniform1f(u1.uIdle, isReduced || !s.idle ? 0 : 1);
      gl.uniform2f(u1.uTiltXY, state.mx * 0.34, state.my * 0.24);
      gl.uniform2f(u1.uPlaneSize, planeWidth, planeHeight);
      gl.uniform1f(u1.uContainerAspect, containerAspect);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, textTex);
      gl.uniform1i(u1.uTextTex, 0);

      gl.bindVertexArray(planeMesh.vao);
      gl.drawElements(gl.TRIANGLES, planeMesh.count, gl.UNSIGNED_SHORT, 0);

      // PASS 2: ASCII mosaic + drop frontier + chromatic dispersion onto screen canvas
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      gl.useProgram(prog2);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fboTex);
      gl.uniform1i(u2.uFboTex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, glyphTex);
      gl.uniform1i(u2.uGlyphTex, 1);

      const tcRgb = hexToRgbNorm(s.textColor);
      gl.uniform2f(u2.uSize, canvas.width, canvas.height);
      gl.uniform1f(u2.uAsciiFontSize, s.asciiFontSize);
      gl.uniform1f(u2.uDpr, state.dpr);
      gl.uniform1f(u2.uCharsetLen, state.charsetLen);
      gl.uniform1f(u2.uTime, isReduced ? 0 : t);
      gl.uniform1f(u2.uBlocks, s.blocks);
      gl.uniform1f(u2.uChroma, isReduced ? 0 : s.chroma);
      gl.uniform1f(u2.uHueShift, isReduced ? 0 : s.hueShift);
      gl.uniform1f(u2.uScramble, isReduced ? 0 : s.scramble);
      gl.uniform3f(u2.uTextColor, tcRgb[0], tcRgb[1], tcRgb[2]);

      const mousePxX = ((state.mx + 1) * 0.5) * canvas.width;
      const mousePxY = ((1 - state.my) * 0.5) * canvas.height;
      gl.uniform2f(u2.uMousePx, mousePxX, mousePxY);
      gl.uniform1f(u2.uMouseActive, state.mouseActive);
      gl.uniform2f(u2.uRippleOrigin, state.rippleX, state.rippleY);
      gl.uniform1f(u2.uRippleTime, isReduced ? 99 : state.rippleAge);
      gl.uniform1f(u2.uClickRipple, s.clickRipple ? 1 : 0);
      gl.uniform1f(u2.uIntro, introLin);
      gl.uniform1f(u2.uDrop, dropEase);
      gl.uniform1f(u2.uLightTheme, s.theme === "light" ? 1 : 0);

      gl.bindVertexArray(quadMesh.vao);
      gl.drawElements(gl.TRIANGLES, quadMesh.count, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);

      if (!pausedRef.current) {
        rafId = requestAnimationFrame(tick);
      }
    };

    wakeRef.current = () => {
      if (active && !rafId && !pausedRef.current) {
        lastAt = 0;
        rafId = requestAnimationFrame(tick);
      }
    };

    const onMotionChange = () => {
      startAt = performance.now();
      lastAt = startAt;
    };
    reducedMotion.addEventListener("change", onMotionChange);

    rafId = requestAnimationFrame(tick);

    return () => {
      active = false;
      manualRippleRef.current = null;
      wakeRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      reducedMotion.removeEventListener("change", onMotionChange);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("pointercancel", onPointerLeave);

      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(fboTex);
      gl.deleteTexture(textTex);
      gl.deleteTexture(glyphTex);
      gl.deleteBuffer(planeMesh.vbo);
      gl.deleteBuffer(planeMesh.ebo);
      gl.deleteVertexArray(planeMesh.vao);
      gl.deleteBuffer(quadMesh.vbo);
      gl.deleteBuffer(quadMesh.ebo);
      gl.deleteVertexArray(quadMesh.vao);
      gl.deleteProgram(prog1);
      gl.deleteProgram(prog2);
      queueMicrotask(() => {
        if (!canvas.isConnected && !gl.isContextLost()) {
          gl.getExtension("WEBGL_lose_context")?.loseContext();
        }
      });
    };
  }, [text]);

  if (webglUnsupported) {
    const lines = text.split("\n");
    return (
      <div
        ref={containerRef}
        aria-hidden="true"
        className={cn(
          "relative flex h-full w-full flex-col items-center justify-center overflow-hidden px-4 text-center select-none",
          className,
        )}
        style={style}
      >
        {lines.map((line, idx) => (
          <span
            key={idx}
            className="font-mono text-3xl font-bold tracking-widest uppercase sm:text-5xl"
            style={{
              backgroundImage: `linear-gradient(90deg, ${colors.join(", ")})`,
              WebkitBackgroundClip: "text",
              color: "transparent",
            }}
          >
            {line}
          </span>
        ))}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={cn("relative h-full w-full overflow-hidden select-none", className)}
      style={style}
    >
      <canvas
        ref={canvasRef}
        data-testid="ascii-text-canvas"
        data-text={text}
        style={interactive ? { touchAction: "none" } : undefined}
        className="block h-full w-full"
      />
    </div>
  );
}
