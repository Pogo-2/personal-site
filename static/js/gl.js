// Small WebGL2 and matrix helpers.

/**
 * Start compiling and linking a program without waiting for the result.
 * Browsers compile in the background, so the page can keep working (e.g.
 * generating terrain) until finishProgram() is called.
 */
export function startProgram(gl, vsSource, fsSource) {
  const shader = (type, source) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    return s;
  };
  const program = gl.createProgram();
  const shaders = [[shader(gl.VERTEX_SHADER, vsSource), vsSource], [shader(gl.FRAGMENT_SHADER, fsSource), fsSource]];
  for (const [s] of shaders) gl.attachShader(program, s);
  gl.linkProgram(program);
  return { program, shaders };
}

/**
 * Resolve once all the programs have finished compiling. Without the
 * KHR_parallel_shader_compile extension there's no way to ask, so it resolves
 * at once (and finishProgram waits instead).
 */
export async function programsReady(gl, programs) {
  const ext = gl.getExtension('KHR_parallel_shader_compile');
  if (!ext) return;
  while (!programs.every((p) => gl.getProgramParameter(p.program, ext.COMPLETION_STATUS_KHR))) {
    await new Promise((r) => requestAnimationFrame(r));
  }
}

/** Check a started program compiled, and look up its uniforms. */
export function finishProgram(gl, { program, shaders }) {
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    for (const [s, source] of shaders) {
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.error(source.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n'));
        throw new Error(`Shader compile failed:\n${gl.getShaderInfoLog(s)}`);
      }
    }
    throw new Error(`Program link failed:\n${gl.getProgramInfoLog(program)}`);
  }
  for (const [s] of shaders) gl.deleteShader(s);

  // Look up every active uniform once.
  const locations = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    locations[info.name] = gl.getUniformLocation(program, info.name);
  }
  return { program, locations };
}

export function createProgram(gl, vsSource, fsSource) {
  return finishProgram(gl, startProgram(gl, vsSource, fsSource));
}

// --- Render targets ----------------------------------------------------------

/** A 2D texture with nearest filtering, for reading back exact texels. */
export function createTexture(gl, internalFormat, format, type, w, h) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

/** A framebuffer with the given attachments ({ [attachment]: texture | renderbuffer }). */
export function createFramebuffer(gl, attachments) {
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  for (const [point, target] of Object.entries(attachments)) {
    if (target instanceof WebGLRenderbuffer) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, Number(point), gl.RENDERBUFFER, target);
    else gl.framebufferTexture2D(gl.FRAMEBUFFER, Number(point), gl.TEXTURE_2D, target, 0);
  }
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return ok ? fb : null;
}

/** Set uniforms by name. Numbers become floats; arrays pick vec/mat by length. */
export function setUniforms(gl, { locations }, values) {
  for (const [name, v] of Object.entries(values)) {
    const loc = locations[name];
    if (loc === undefined) continue; // optimised away or unused in this shader
    if (typeof v === 'number') gl.uniform1f(loc, v);
    else if (v.length === 2) gl.uniform2fv(loc, v);
    else if (v.length === 3) gl.uniform3fv(loc, v);
    else if (v.length === 16) gl.uniformMatrix4fv(loc, false, v);
  }
}

// --- 4x4 matrices, column-major (as WebGL expects) ---------------------------

export function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

export function lookDir(eye, dir, up = [0, 1, 0]) {
  const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = norm(dir.map((x) => -x));
  const x = norm(cross(up, z));
  const y = cross(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
  ]);
}

export function multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  }
  return out;
}

export function invert(m) {
  const inv = new Float32Array(16);
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
  inv[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  inv[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  inv[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  inv[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  inv[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  inv[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  inv[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  inv[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  inv[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  inv[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  inv[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  inv[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  inv[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  inv[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  inv[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  inv[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return inv;
}
