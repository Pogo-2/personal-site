// Loads the WebAssembly terrain generator, uploads its output to WebGL and
// renders the scene every frame behind the site's pages.

import * as S from './shaders.js';
import { createProgram, setUniforms, perspective, lookDir, multiply, invert } from './gl.js';
import { initPages, onPanelChange, navigate, currentPage } from './pages.js';
import { initRadialMenu } from './radial.js';
import { initAmbience } from './audio.js';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');
// ?t=<seconds> freezes time, including the camera pan (useful for screenshots).
const FIXED_TIME = params.has('t') ? Number(params.get('t')) : null;
// ?mist=0..2 scales the drifting mist (default 0.75).
// ?scale=0.5..2 pins the render resolution (otherwise it adapts to the frame rate).
const FIXED_SCALE = params.has('scale') ? Number(params.get('scale')) : null;
// ?weather=sun | overcast | 0..1 sets the weather (default overcast).
const WEATHER = (() => {
  const w = params.get('weather');
  if (w === 'sun' || w === 'sunny') return 0;
  if (w === null || w === 'overcast') return 1;
  const n = Number(w);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 1) : 1;
})();
const MIST = params.has('mist') ? Number(params.get('mist')) : 0.75;
// ?fps=<n> sets the frame-rate cap (default 30). The camera moves so slowly
// that higher rates look the same and only cost GPU time and battery.
const TARGET_FPS = params.has('fps') ? Math.max(1, Number(params.get('fps'))) : 30;
// While a page is open the scene is blurred behind it, so it can update less often.
const PANEL_FPS = Math.min(TARGET_FPS, 15);
// Visitors who ask their OS for reduced motion get a still landscape.
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// --- Camera ------------------------------------------------------------------
// The camera slowly pans back and forth around PAN_CENTER. Only the wedge of
// directions it can ever see is generated, so the panning range directly
// controls how much terrain is built and drawn.
const PAN_CENTER = params.has('yaw') ? Number(params.get('yaw')) : 0.2; // radians, + is right
const PAN_AMPLITUDE = 0.3; // radians either side of centre
const PAN_PERIOD = 100; // seconds for a full sweep there and back
const PITCH = -0.11;
const FOV_Y = (48 * Math.PI) / 180;
// Screens wider than this keep the same horizontal field of view (the
// vertical one narrows instead), so the generated wedge always covers them.
const MAX_ASPECT = 2.4;
const HALF_FOV_X = Math.atan(Math.tan(FOV_Y / 2) * MAX_ASPECT);
const WEDGE_MARGIN = 0.06;
const ANGLE_MIN = PAN_CENTER - PAN_AMPLITUDE - HALF_FOV_X - WEDGE_MARGIN;
const ANGLE_MAX = PAN_CENTER + PAN_AMPLITUDE + HALF_FOV_X + WEDGE_MARGIN;

// --- Radial menu -------------------------------------------------------------
// Options around the ring, clockwise from the top. An empty id means "home"
// (close any open page).
const MENU_ITEMS = [
  { id: 'about', label: 'About' },
  { id: 'projects', label: 'Projects' },
  { id: 'blog', label: 'Blog' },
  { id: '', label: 'Home' },
];

// --- Detail ------------------------------------------------------------------
const GRID_COLS = 380; // across the wedge
const GRID_ROWS = 640; // from the viewer's feet to the horizon
const GRASS_BLADES = 120_000;
const SHORE_RES = 512;
const NEAR = 0.25;
const FAR = 30_000;

const canvas = document.getElementById('scene');
const fade = document.getElementById('fade');
const stats = document.getElementById('stats');

function fail(message) {
  fade.classList.add('error');
  fade.querySelector('.message').textContent = message;
  document.title = 'error';
  throw new Error(message);
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

async function loadWasm(url) {
  const response = await fetch(url);
  if (!response.ok) fail(`Could not load ${url} (HTTP ${response.status}). Did you run the wasm build?`);
  try {
    return (await WebAssembly.instantiateStreaming(response, {})).instance.exports;
  } catch {
    // Fallback for servers that send the wrong Content-Type.
    const bytes = await (await fetch(url)).arrayBuffer();
    return (await WebAssembly.instantiate(bytes, {})).instance.exports;
  }
}

/**
 * Build all terrain rows using a pool of Web Workers, each with its own copy
 * of the wasm module, and copy the results into `wasm`'s vertex buffer.
 * Falls back to building on the main thread if workers aren't available.
 */
async function buildRowsInWorkers(wasm, init) {
  const VERTEX_FLOATS = 11;
  const { cols, rows } = init;
  // Small even-sized chunks (shadows are computed on even rows), handed out
  // one at a time so fast workers pick up more of them.
  const CHUNK = 16;
  const chunks = [];
  for (let r = 0; r < rows; r += CHUNK) chunks.push([r, Math.min(r + CHUNK, rows)]);

  const threads = Math.max(1, Math.min((navigator.hardwareConcurrency || 4) - 1, 12));
  let workers;
  try {
    workers = Array.from({ length: threads }, () => new Worker('js/terrain-worker.js'));
  } catch {
    workers = [];
  }

  if (workers.length === 0) {
    for (const [start, end] of chunks) {
      wasm.scene_build_rows(start, end);
      await nextFrame();
    }
    return;
  }

  let next = 0;
  let done = 0;
  await new Promise((resolve, reject) => {
    const give = (worker) => {
      if (next >= chunks.length) return;
      const [start, end] = chunks[next++];
      worker.postMessage({ ...init, start, end });
    };
    for (const worker of workers) {
      worker.onerror = (e) => reject(new Error(`terrain worker failed: ${e.message}`));
      worker.onmessage = ({ data: { start, data } }) => {
        const offset = wasm.scene_vertices_ptr() + start * cols * VERTEX_FLOATS * 4;
        new Float32Array(wasm.memory.buffer, offset, data.length).set(data);
        if (++done === chunks.length) resolve();
        else give(worker);
      };
      give(worker);
    }
  });
  workers.forEach((w) => w.terminate());
}

async function main() {
  initPages();
  initAmbience(document.getElementById('sound-toggle'), document.getElementById('volume'));
  initRadialMenu(canvas, MENU_ITEMS, navigate, currentPage);

  const gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'default' });
  if (!gl) fail('This page needs WebGL2, which your browser does not support.');

  // --- Generate the landscape in WebAssembly --------------------------------
  const t0 = performance.now();
  const wasm = await loadWasm('scene.wasm');
  const init = { cols: GRID_COLS, rows: GRID_ROWS, angleMin: ANGLE_MIN, angleMax: ANGLE_MAX };
  wasm.scene_init(init.cols, init.rows, init.angleMin, init.angleMax);
  await buildRowsInWorkers(wasm, init);
  wasm.scene_finish();
  const bladeCount = wasm.scene_scatter_grass(GRASS_BLADES, 1337);
  wasm.scene_build_shore(SHORE_RES);
  const genMs = performance.now() - t0;

  // Views into wasm memory. Create them only now: memory may have grown
  // during generation, which invalidates older views.
  const mem = wasm.memory.buffer;
  const vertices = new Float32Array(mem, wasm.scene_vertices_ptr(), wasm.scene_vertices_len());
  const indices = new Uint32Array(mem, wasm.scene_indices_ptr(), wasm.scene_indices_len());
  const grass = new Float32Array(mem, wasm.scene_grass_ptr(), wasm.scene_grass_len());
  const shore = new Uint8Array(mem, wasm.scene_shore_ptr(), SHORE_RES * SHORE_RES);
  const camera = [0, 1, 2].map((i) => wasm.scene_camera(i));
  const sun = [0, 1, 2].map((i) => wasm.scene_sun(i));
  const shoreBounds = [0, 1, 2].map((i) => wasm.scene_shore_bound(i));

  // --- Upload to the GPU ----------------------------------------------------
  const programs = {
    terrain: createProgram(gl, S.terrainVS, S.terrainFS),
    sea: createProgram(gl, S.seaVS, S.seaFS),
    grass: createProgram(gl, S.grassVS, S.grassFS),
    sky: createProgram(gl, S.skyVS, S.skyFS),
  };

  const buffer = (target, data) => {
    const b = gl.createBuffer();
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return b;
  };
  const attrib = (loc, size, stride, offset, divisor = 0) => {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, offset * 4);
    gl.vertexAttribDivisor(loc, divisor);
  };

  // Terrain: 11 floats per vertex (see scene/src/lib.rs).
  const terrainVao = gl.createVertexArray();
  gl.bindVertexArray(terrainVao);
  buffer(gl.ARRAY_BUFFER, vertices);
  attrib(0, 3, 11, 0);
  attrib(1, 3, 11, 3);
  attrib(2, 4, 11, 6);
  attrib(3, 1, 11, 10);
  buffer(gl.ELEMENT_ARRAY_BUFFER, indices);

  // Sea: one huge quad at sea level.
  const seaVao = gl.createVertexArray();
  gl.bindVertexArray(seaVao);
  const R = FAR * 0.9;
  buffer(gl.ARRAY_BUFFER, new Float32Array([-R, -R, R, -R, -R, R, R, R]));
  attrib(0, 2, 2, 0);

  // Grass: one blade shape, drawn once per instance.
  const grassVao = gl.createVertexArray();
  gl.bindVertexArray(grassVao);
  buffer(gl.ARRAY_BUFFER, new Float32Array([-1, 0, 1, 0, -1, 0.35, 1, 0.35, -1, 0.7, 1, 0.7, 0, 1]));
  attrib(0, 2, 2, 0);
  buffer(gl.ARRAY_BUFFER, grass);
  attrib(1, 3, 10, 0, 1);
  attrib(2, 4, 10, 3, 1);
  attrib(3, 1, 10, 7, 1);
  attrib(4, 2, 10, 8, 1);

  const skyVao = gl.createVertexArray();
  gl.bindVertexArray(null);

  const shoreTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shoreTex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, SHORE_RES, SHORE_RES, 0, gl.RED, gl.UNSIGNED_BYTE, shore);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  console.info(`scene generated in ${genMs.toFixed(0)} ms: ${vertices.length / 11} vertices, ${indices.length / 3} triangles, ${bladeCount} grass blades`);

  // --- Render loop ----------------------------------------------------------
  const logFar = 1 / Math.log2(1 + FAR);
  let frames = 0;
  let totalFrames = 0;
  let fpsTime = performance.now();
  const start = performance.now();

  // Render resolution adapts to hold the frame-rate cap: it drops when frames
  // are slow and creeps back up (never past native resolution) when there's
  // headroom. While a page is open the scene is blurred behind it, so it
  // renders at low resolution.
  const maxScale = Math.min(window.devicePixelRatio || 1, 1);
  const PANEL_SCALE = 0.5;
  let scale = FIXED_SCALE ?? maxScale;
  let panelOpen = false;
  let scaleBeforePanel = scale;
  // With reduced motion the scene is drawn only when something changes.
  let dirty = true;
  onPanelChange((open) => {
    panelOpen = open;
    dirty = true;
    if (open) {
      scaleBeforePanel = scale;
      scale = Math.min(scale, PANEL_SCALE);
    } else {
      scale = scaleBeforePanel;
    }
  });
  reducedMotion.addEventListener('change', () => { dirty = true; });
  let lastDraw = -Infinity;

  function frame(now) {
    requestAnimationFrame(frame);

    const w = Math.round(canvas.clientWidth * scale);
    const h = Math.round(canvas.clientHeight * scale);
    const resized = canvas.width !== w || canvas.height !== h;

    // Skip this display refresh if it's too soon for the next frame (a small
    // tolerance keeps a 60 Hz display at an even 30 fps), or if motion is off
    // and nothing has changed since the last draw.
    const still = reducedMotion.matches && FIXED_TIME === null;
    if (still) {
      if (!dirty && !resized && totalFrames >= 3) return;
    } else if (now - lastDraw < 1000 / (panelOpen ? PANEL_FPS : TARGET_FPS) - 4) {
      return;
    }
    lastDraw = now;
    dirty = false;

    if (resized) {
      canvas.width = w;
      canvas.height = h;
    }

    // Reduced motion freezes the scene at a fixed moment.
    const time = FIXED_TIME ?? (still ? 20 : (now - start) / 1000);
    // A slow, eased pan back and forth, plus a very slight "breathing" bob.
    const yaw = PAN_CENTER + PAN_AMPLITUDE * Math.sin((2 * Math.PI * time) / PAN_PERIOD);
    const pitch = PITCH + Math.sin(time * 0.11) * 0.006;
    const dir = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
    const eye = [camera[0], camera[1] + Math.sin(time * 0.5) * 0.03, camera[2]];

    const aspect = w / h;
    const fovY = aspect > MAX_ASPECT ? 2 * Math.atan(Math.tan(HALF_FOV_X) / aspect) : FOV_Y;
    const viewProj = multiply(perspective(fovY, aspect, NEAR, FAR), lookDir(eye, dir));

    const common = {
      uViewProj: viewProj,
      uInvViewProj: invert(viewProj),
      uCam: eye,
      uSun: sun,
      uTime: time,
      uLogFar: logFar,
      uRes: [w, h],
      uExposure: 0.85 + 0.2 * WEATHER, // overcast light is dimmer
      uOvercast: WEATHER,
      uMist: MIST,
      uShoreBounds: shoreBounds,
    };

    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 1);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);

    const draw = (name, vao, fn) => {
      const p = programs[name];
      gl.useProgram(p.program);
      setUniforms(gl, p, common);
      gl.bindVertexArray(vao);
      fn(p);
    };

    draw('terrain', terrainVao, () => gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_INT, 0));
    draw('grass', grassVao, () => gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 7, bladeCount));
    draw('sea', seaVao, (p) => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, shoreTex);
      gl.uniform1i(p.locations.uShore, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
    draw('sky', skyVao, () => gl.drawArrays(gl.TRIANGLES, 0, 3));
    gl.bindVertexArray(null);

    frames++;
    if (now - fpsTime > 1000) {
      const fps = (frames * 1000) / (now - fpsTime);
      const cap = panelOpen ? Math.min(maxScale, PANEL_SCALE) : maxScale;
      const target = panelOpen ? PANEL_FPS : TARGET_FPS;
      if (FIXED_SCALE || still) { /* pinned, or not animating */ }
      else if (fps < target * 0.8 && scale > 0.5) scale = Math.max(0.5, scale * 0.85);
      else if (fps > target * 0.95 && scale < cap) scale = Math.min(cap, scale * 1.06);
      if (DEBUG) {
        stats.textContent = `${fps.toFixed(0)} fps · ${w}×${h} (×${scale.toFixed(2)}) · generated in ${genMs.toFixed(0)} ms`;
      }
      frames = 0;
      fpsTime = now;
    }

    totalFrames++;
    if (totalFrames === 2) {
      // The first frames are on screen: fade the white away to reveal them.
      document.body.classList.add('ready');
    }
    if (totalFrames === 3) document.body.dataset.rendered = 'true'; // for automated screenshots
  }
  if (DEBUG) stats.classList.remove('hidden');
  requestAnimationFrame(frame);
}

main().catch((e) => {
  console.error(e);
  if (document.title !== 'error') {
    fade.classList.add('error');
    fade.querySelector('.message').textContent = e.message;
  }
});
