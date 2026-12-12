// Cinematic post-processing on the GPU: the 2D world canvas is uploaded as a texture each frame,
// then bloom (bright parts glow), a moonlit split-tone colour grade, lens vignette, chromatic
// fringing that grows with stress, a small heartbeat "kick" of the lens, and film grain.
// The HUD is drawn on a separate canvas above it, so text stays sharp.
// If WebGL is missing or a shader fails, `PostFx.create` returns null and the game draws as before.

const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// Bright pass at quarter size: four taps average the area, and only what is near white survives.
const BRIGHT = `
precision mediump float;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uTex, vUv + uTexel * vec2(-1.0, -1.0)).rgb
         + texture2D(uTex, vUv + uTexel * vec2( 1.0, -1.0)).rgb
         + texture2D(uTex, vUv + uTexel * vec2(-1.0,  1.0)).rgb
         + texture2D(uTex, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
  c *= 0.25;
  float peak = max(c.r, max(c.g, c.b));
  float keep = smoothstep(uThreshold, uThreshold + 0.3, peak);
  // Warm sources glow a little more than cold ones, so fire reads as fire.
  float warmth = clamp((c.r - c.b) * 1.5, 0.0, 1.0);
  gl_FragColor = vec4(c * keep * (0.75 + 0.5 * warmth), 1.0);
}`;

// Nine-tap Gaussian using linear filtering between texels (five fetches).
const BLUR = `
precision mediump float;
uniform sampler2D uTex;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uTex, vUv).rgb * 0.2270270270;
  c += texture2D(uTex, vUv + uStep * 1.3846153846).rgb * 0.3162162162;
  c += texture2D(uTex, vUv - uStep * 1.3846153846).rgb * 0.3162162162;
  c += texture2D(uTex, vUv + uStep * 3.2307692308).rgb * 0.0702702703;
  c += texture2D(uTex, vUv - uStep * 3.2307692308).rgb * 0.0702702703;
  gl_FragColor = vec4(c, 1.0);
}`;

const COMPOSITE = `
precision mediump float;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform sampler2D uWide;
uniform vec2 uRes;
uniform float uTime;
uniform float uBloomStrength;
uniform float uAberration;
uniform float uKick;
uniform float uGrain;
uniform float uVignette;
uniform float uDanger;
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform float uSaturation;
varying vec2 vUv;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec2 c = vUv - 0.5;
  float r2 = dot(c, c);
  // The lens bulges very slightly on a tense heartbeat.
  vec2 uv = 0.5 + c * (1.0 - uKick * (0.06 - r2 * 0.1));
  vec2 fringe = c * r2 * uAberration * 0.05;
  vec3 col;
  col.r = texture2D(uScene, uv + fringe).r;
  col.g = texture2D(uScene, uv).g;
  col.b = texture2D(uScene, uv - fringe).b;

  vec3 glow = texture2D(uBloom, uv).rgb + texture2D(uWide, uv).rgb * 0.8;
  // Screen blend keeps bright areas from clipping to flat white.
  col = 1.0 - (1.0 - col) * (1.0 - glow * uBloomStrength);

  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  // Split toning: cool moonlit shadows, warm highlights.
  vec3 toned = col * mix(uShadowTint, uHighlightTint, smoothstep(0.08, 0.7, luma));
  // Gentle filmic S-curve.
  toned = mix(toned, toned * toned * (3.0 - 2.0 * toned), 0.32);
  luma = dot(toned, vec3(0.2126, 0.7152, 0.0722));
  toned = mix(vec3(luma), toned, uSaturation);
  // Danger drains colour from everything except reds.
  float redness = clamp((toned.r - max(toned.g, toned.b)) * 3.0, 0.0, 1.0);
  toned = mix(toned, mix(vec3(luma), toned, redness), uDanger * 0.55);

  vec2 lens = c * vec2(1.0, uRes.y / uRes.x * 1.25);
  float vig = smoothstep(0.75, 0.18, length(lens) * 1.35);
  toned *= mix(1.0 - uVignette, 1.0, vig);

  float n = hash(floor(vUv * uRes) + fract(uTime) * 91.7) - 0.5;
  toned += n * uGrain * (1.15 - luma);
  gl_FragColor = vec4(toned, 1.0);
}`;

// Per level: [shadow tint, highlight tint, saturation, bloom strength].
export const GRADES = [
  { shadow: [0.86, 0.95, 1.12], highlight: [1.1, 1.0, 0.86], saturation: 1.08, bloom: 0.85 }, // moonlit garden
  { shadow: [0.84, 1.0, 1.08], highlight: [1.06, 1.02, 0.92], saturation: 1.02, bloom: 0.95 }, // steamy baths
  { shadow: [0.95, 0.88, 1.1], highlight: [1.12, 0.98, 0.84], saturation: 1.1, bloom: 1.0 }, // temple
];
export const TITLE_GRADE = { shadow: [0.9, 0.94, 1.08], highlight: [1.08, 1.0, 0.9], saturation: 1.06, bloom: 0.8 };

/** What the shader receives for a moment of play. Pure, so it can be tested without a GPU. */
export function postSettings({ grade = GRADES[0], stress = 0, detection = 0, beat = 0, reducedMotion = false, time = 0, focus = 0 } = {}) {
  const s = Math.min(1, Math.max(0, stress));
  const d = Math.min(1, Math.max(0, detection));
  const b = Math.min(1, Math.max(0, beat));
  return {
    shadow: grade.shadow,
    highlight: grade.highlight,
    saturation: grade.saturation * (1 - 0.35 * focus), // holding your breath: the world narrows and greys
    bloom: grade.bloom * (1 + 0.25 * s),
    aberration: reducedMotion ? 0.3 : 0.4 + 2.4 * s + 3 * d,
    kick: reducedMotion ? 0 : b * (0.25 + 0.75 * s),
    grain: reducedMotion ? 0 : 0.045,
    vignette: 0.42 + 0.2 * s + 0.15 * d + 0.25 * focus,
    danger: d,
    threshold: 0.78,
    time: reducedMotion ? 0 : time,
  };
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) return null;
  return shader;
}

function program(gl, fragment) {
  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  if (!vs || !fs) return null;
  const p = gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.bindAttribLocation(p, 0, "aPos");
  gl.linkProgram(p);
  if (gl.getProgramParameter(p, gl.LINK_STATUS) !== true) return null;
  const uniforms = {};
  const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(p, i);
    uniforms[info.name] = gl.getUniformLocation(p, info.name);
  }
  return { p, u: uniforms };
}

function texture(gl, width, height) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (width) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  return t;
}

function target(gl, width, height) {
  const tex = texture(gl, width, height);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return ok ? { tex, fbo, width, height } : null;
}

export class PostFx {
  /** @returns {PostFx|null} null when the GPU path is unavailable. */
  static create(canvas, width, height) {
    try {
      // failIfMajorPerformanceCaveat: skip the effect on software-emulated WebGL, where it would crawl.
      const options = { alpha: false, antialias: false, depth: false, premultipliedAlpha: false,
        failIfMajorPerformanceCaveat: true };
      const gl = canvas?.getContext?.("webgl2", options) || canvas?.getContext?.("webgl", options);
      if (!gl || typeof gl.createShader !== "function") return null;
      const fx = new PostFx(gl, width, height);
      return fx.ready ? fx : null;
    } catch {
      return null;
    }
  }

  constructor(gl, width, height) {
    this.gl = gl;
    this.width = width;
    this.height = height;
    this.bright = program(gl, BRIGHT);
    this.blur = program(gl, BLUR);
    this.composite = program(gl, COMPOSITE);
    if (!this.bright || !this.blur || !this.composite) return;
    const qw = Math.ceil(width / 4);
    const qh = Math.ceil(height / 4);
    const ew = Math.ceil(width / 8);
    const eh = Math.ceil(height / 8);
    this.a = target(gl, qw, qh);
    this.b = target(gl, qw, qh);
    this.wideA = target(gl, ew, eh);
    this.wideB = target(gl, ew, eh);
    if (!this.a || !this.b || !this.wideA || !this.wideB) return;
    this.scene = texture(gl);
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    this.ready = true;
  }

  pass(prog, out, bind) {
    const gl = this.gl;
    gl.useProgram(prog.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fbo : null);
    gl.viewport(0, 0, out ? out.width : this.width, out ? out.height : this.height);
    bind(prog.u);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  useTexture(unit, tex, location) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(location, unit);
  }

  blurInto(src, tmp, spread) {
    const gl = this.gl;
    this.pass(this.blur, tmp, (u) => {
      this.useTexture(0, src.tex, u.uTex);
      gl.uniform2f(u.uStep, spread / src.width, 0);
    });
    this.pass(this.blur, src, (u) => {
      this.useTexture(0, tmp.tex, u.uTex);
      gl.uniform2f(u.uStep, 0, spread / tmp.height);
    });
  }

  /** Grade the source canvas onto this canvas. `settings` comes from postSettings(). */
  render(source, settings) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.scene);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

    this.pass(this.bright, this.a, (u) => {
      this.useTexture(0, this.scene, u.uTex);
      gl.uniform2f(u.uTexel, 1 / this.width, 1 / this.height);
      gl.uniform1f(u.uThreshold, settings.threshold);
    });
    this.blurInto(this.a, this.b, 1);
    this.blurInto(this.a, this.b, 2);
    // A second, wider halo from the quarter-size glow.
    this.pass(this.blur, this.wideA, (u) => {
      this.useTexture(0, this.a.tex, u.uTex);
      gl.uniform2f(u.uStep, 0, 0);
    });
    this.blurInto(this.wideA, this.wideB, 2);
    this.blurInto(this.wideA, this.wideB, 3);

    this.pass(this.composite, null, (u) => {
      this.useTexture(0, this.scene, u.uScene);
      this.useTexture(1, this.a.tex, u.uBloom);
      this.useTexture(2, this.wideA.tex, u.uWide);
      gl.uniform2f(u.uRes, this.width, this.height);
      gl.uniform1f(u.uTime, settings.time);
      gl.uniform1f(u.uBloomStrength, settings.bloom);
      gl.uniform1f(u.uAberration, settings.aberration);
      gl.uniform1f(u.uKick, settings.kick);
      gl.uniform1f(u.uGrain, settings.grain);
      gl.uniform1f(u.uVignette, settings.vignette);
      gl.uniform1f(u.uDanger, settings.danger);
      gl.uniform3fv(u.uShadowTint, settings.shadow);
      gl.uniform3fv(u.uHighlightTint, settings.highlight);
      gl.uniform1f(u.uSaturation, settings.saturation);
    });
  }
}
