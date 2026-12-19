// A thin layer over WebGL2: enough to say "run this shader into that texture".

export function getGL(canvas, options = {}) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    powerPreference: 'high-performance',
    ...options,
  });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;
  return gl;
}

// One triangle that covers the screen, built from gl_VertexID, so it needs no buffers.
const SCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FORMATS = {
  rgba8: (gl) => [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE],
  r8: (gl) => [gl.R8, gl.RED, gl.UNSIGNED_BYTE],
  r16f: (gl) => [gl.R16F, gl.RED, gl.FLOAT],
  rg16f: (gl) => [gl.RG16F, gl.RG, gl.HALF_FLOAT],
  rg32f: (gl) => [gl.RG32F, gl.RG, gl.FLOAT],
  rgba32f: (gl) => [gl.RGBA32F, gl.RGBA, gl.FLOAT],
};

export function texture(gl, w, h, kind, { data = null, linear = true, repeat = false, mip = false } = {}) {
  const [internal, format, type] = FORMATS[kind](gl);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
  const filter = linear ? gl.LINEAR : gl.NEAREST;
  const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  if (mip) {
    gl.generateMipmap(gl.TEXTURE_2D);
    sharpenAtAngles(gl);
  }
  return { tex, w, h };
}

// Anisotropic filtering: keeps textures clear when they are squeezed in one direction.
function sharpenAtAngles(gl) {
  const ext = gl.getExtension('EXT_texture_filter_anisotropic');
  if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 8);
}

export function refreshMips(gl, t) {
  gl.bindTexture(gl.TEXTURE_2D, t.tex);
  gl.generateMipmap(gl.TEXTURE_2D);
}

// Upload a canvas or image, flipped so that y points up like everything else on the GPU.
export function imageTexture(gl, source) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  sharpenAtAngles(gl);
  return { tex, w: source.width, h: source.height };
}

export function target(gl, w, h, kind, options) {
  const t = texture(gl, w, h, kind, options);
  t.fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
  clear(gl, t);
  return t;
}

// A shader can't read the texture it is writing, so simulations bounce between two.
export function pair(gl, w, h, kind, options) {
  return {
    read: target(gl, w, h, kind, options),
    write: target(gl, w, h, kind, options),
    w,
    h,
    swap() {
      [this.read, this.write] = [this.write, this.read];
    },
    free() {
      for (const t of [this.read, this.write]) release(gl, t);
    },
  };
}

export function clear(gl, t, rgba = [0, 0, 0, 0]) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
  gl.clearColor(...rgba);
  gl.clear(gl.COLOR_BUFFER_BIT);
}

export function release(gl, t) {
  if (!t) return;
  gl.deleteTexture(t.tex);
  if (t.fbo) gl.deleteFramebuffer(t.fbo);
}

export class Pass {
  constructor(gl, fs, vs = SCREEN_VS) {
    this.gl = gl;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src.trim());
      gl.compileShader(s);
      return s;
    };
    const v = compile(gl.VERTEX_SHADER, vs);
    const f = compile(gl.FRAGMENT_SHADER, fs);
    const p = (this.program = gl.createProgram());
    gl.attachShader(p, v);
    gl.attachShader(p, f);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error([gl.getShaderInfoLog(v), gl.getShaderInfoLog(f), gl.getProgramInfoLog(p)].join('\n'));
    }
    this.uniforms = new Map();
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const { name, type, size } = gl.getActiveUniform(p, i);
      const key = name.replace('[0]', '');
      this.uniforms.set(key, { type, size, at: gl.getUniformLocation(p, name) });
    }
  }

  // Set uniforms by name. Textures take the next free unit automatically.
  set(values) {
    const { gl } = this;
    gl.useProgram(this.program);
    let unit = 0;
    for (const [name, v] of Object.entries(values)) {
      const u = this.uniforms.get(name);
      if (!u) continue;
      switch (u.type) {
        case gl.SAMPLER_2D:
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, v.tex);
          gl.uniform1i(u.at, unit++);
          break;
        case gl.INT: case gl.BOOL: gl.uniform1i(u.at, v); break;
        case gl.FLOAT: u.size > 1 ? gl.uniform1fv(u.at, v) : gl.uniform1f(u.at, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.at, v); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.at, v); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(u.at, v); break;
        case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.at, false, v); break;
        default: throw new Error(`No setter for uniform ${name}`);
      }
    }
    return this;
  }

  // Full-screen draw into a target, or into the canvas when `into` is null.
  run(into, values) {
    const { gl } = this;
    this.set(values);
    gl.bindFramebuffer(gl.FRAMEBUFFER, into ? into.fbo : null);
    gl.viewport(0, 0, into ? into.w : gl.drawingBufferWidth, into ? into.h : gl.drawingBufferHeight);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

// Blur a pair of small textures in place: along x into the second, along y back again.
export class Blur {
  constructor(gl, radius) {
    this.pass = new Pass(gl, `#version 300 es
precision highp float;
uniform sampler2D uFrom;
uniform vec2 uDir;
out vec4 o;
void main() {
  vec2 px = 1.0 / vec2(textureSize(uFrom, 0)), uv = gl_FragCoord.xy * px;
  float sum = 0.0, all = 0.0;
  for (int i = -${radius}; i <= ${radius}; i++) {
    float w = exp(-float(i * i) / ${(radius * radius * 0.45).toFixed(2)});
    sum += w * texture(uFrom, uv + float(i) * uDir * px).r;
    all += w;
  }
  o = vec4(sum / all);
}`);
  }

  run([a, b]) {
    this.pass.run(b, { uFrom: a, uDir: [1, 0] });
    this.pass.run(a, { uFrom: b, uDir: [0, 1] });
  }
}
