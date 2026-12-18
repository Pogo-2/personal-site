// Loads the WebAssembly terrain generator, uploads its output to WebGL and
// renders the scene every frame behind the site's pages.

import * as S from './shaders.js';
import {
  startProgram, programsReady, finishProgram, setUniforms, createTexture, createFramebuffer,
  perspective, lookDir, multiply, invert,
} from './gl.js';
import { initPages, onPanelChange, navigate, currentPage } from './pages.js';
import { initRadialMenu } from './radial.js';
import { initAmbience } from './audio.js';
import { initGreeting } from './greeting.js';
import { initAnalytics } from './analytics.js';
import { initContact, initCopyButtons } from './contact.js';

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
// The light follows the visitor's local time: warm at dawn and dusk, cool and
// dim at night, neutral through the day. ?time=<hour 0-24> or
// dawn | day | dusk | night overrides it (for screenshots).
const NAMED_HOURS = { dawn: 6.6, day: 13, dusk: 18.6, night: 22 };
const HOUR = (() => {
  const t = params.get('time');
  if (t in NAMED_HOURS) return NAMED_HOURS[t];
  const n = Number(t);
  if (t !== null && Number.isFinite(n)) return ((n % 24) + 24) % 24;
  const now = new Date();
  return now.getHours() + now.getMinutes() / 60;
})();
/** [r, g, b] tint and exposure factor for an hour of the day (0-24). */
export function timeOfDayLight(hour) {
  // Key moments, interpolated between (and wrapping round midnight).
  const keys = [
    [0, [0.78, 0.86, 1.1], 0.72], // night: moonlit blue, dimmer
    [5.2, [0.78, 0.86, 1.1], 0.72],
    [6.6, [1.14, 0.98, 0.82], 0.92], // dawn: warm and soft
    [9, [1, 1, 1], 1],
    [16.5, [1, 1, 1], 1], // day: as designed
    [18.6, [1.16, 0.97, 0.8], 0.9], // dusk: golden
    [20.2, [0.86, 0.88, 1.06], 0.8], // blue hour
    [22, [0.78, 0.86, 1.1], 0.72],
    [24, [0.78, 0.86, 1.1], 0.72],
  ];
  let i = 0;
  while (hour > keys[i + 1][0]) i++;
  const [h0, c0, e0] = keys[i];
  const [h1, c1, e1] = keys[i + 1];
  const f = (hour - h0) / (h1 - h0);
  const s = f * f * (3 - 2 * f); // ease between moments
  return { tint: c0.map((c, k) => c + (c1[k] - c) * s), exposure: e0 + (e1 - e0) * s };
}
const DAYLIGHT = timeOfDayLight(HOUR);
// ?quality=low | medium | high overrides the setting picked for the GPU.
const QUALITY_PARAM = params.get('quality');
// ?fps=<n> sets the frame-rate cap (default 30). The camera moves so slowly
// that higher rates look the same and only cost GPU time and battery.
// Phones: a touch screen whose shorter side is under 600 CSS px. They get the
// lightest quality preset and a lower frame cap, to save battery and heat.
const PHONE = window.matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
const TARGET_FPS = params.has('fps') ? Math.max(1, Number(params.get('fps'))) : PHONE ? 24 : 30;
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
  { id: 'experience', label: 'Experience' },
  { id: 'projects', label: 'Projects' },
  { id: 'services', label: 'Hire me' },
  { id: 'about', label: 'About' },
  { id: 'blog', label: 'Blog' },
  { id: '', label: 'Home' },
];


// --- Detail ------------------------------------------------------------------
const GRID_COLS = 380; // across the wedge
const GRID_ROWS = 640; // from the viewer's feet to the horizon
const SHORE_RES = 512;
const NEAR = 0.25;
const FAR = 30_000;
const PACKED_VERTEX_BYTES = 24; // see PACKED_VERTEX_BYTES in scene/src/lib.rs

// --- Quality -----------------------------------------------------------------
// Picked from the GPU (see detectGpu), or set with ?quality=.
//   msaa:      antialiasing samples for the scene
//   mistScale: resolution of the mist pass, relative to the scene
//   mistSteps: samples along each view ray through the mist
//   grass:     number of grass blades
//   gulls:     seagulls circling over the cove (8 triangles each)
const QUALITY = {
  high: { msaa: 4, mistScale: 0.5, mistSteps: 16, grass: 120_000, gulls: 6 },
  medium: { msaa: 4, mistScale: 0.5, mistSteps: 12, grass: 80_000, gulls: 5 },
  low: { msaa: 0, mistScale: 0.25, mistSteps: 8, grass: 40_000, gulls: 0 },
};
// ?gulls=<n> overrides the number of seagulls (0 turns them off).
const GULLS_PARAM = params.has('gulls') ? Math.max(0, Math.min(40, Number(params.get('gulls')) | 0)) : null;

const canvas = document.getElementById('scene');
const stats = document.getElementById('stats');

/**
 * Show the site without the landscape: a painted background behind the
 * usual header, hero and pages, plus a small note saying why. Used when
 * WebGL2 is missing or anything about the scene fails, so visitors (and
 * recruiters on locked-down work laptops) can still read everything. The
 * reason goes to the console.
 */
function showWithoutScene(showNote = true) {
  if (sceneShown) return;
  document.body.classList.add('no-scene', 'ready');
  document.body.dataset.rendered = 'true'; // for automated screenshots
  canvas.setAttribute('hidden', '');
  if (showNote && !document.querySelector('.scene-note')) {
    const note = document.createElement('p');
    note.className = 'scene-note ui';
    note.textContent = "The 3D landscape couldn't start in this browser, so it's been left out.";
    document.body.append(note);
  }
}

function fail(message) {
  showWithoutScene();
  throw new Error(message);
}

// If the landscape is still loading after this long (slow connection, or a
// slow phone building the terrain), show the page over a painted background
// and let the scene fade in over it whenever it's ready. Short, because for
// most visitors the text is the point.
//
// Phones skip the wait entirely. Building the terrain keeps a phone's main
// thread busy for seconds (so a timer couldn't fire in time anyway), and a
// recruiter opening a link on a phone should see the text at once.
const SLOW_LOAD_MS = 4000;
let sceneShown = false;
const showPaintedBackground = () => {
  if (!sceneShown) document.body.classList.add('no-scene', 'ready');
};
if (PHONE) showPaintedBackground();
const slowTimer = setTimeout(showPaintedBackground, SLOW_LOAD_MS);

const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

// --- GPU ---------------------------------------------------------------------

/**
 * Create the WebGL2 context. Asks for the faster GPU on machines with two
 * (laptops with integrated + discrete graphics). First tries to refuse
 * software rendering, so it can be detected and the quality turned right down.
 */
function createContext() {
  // No antialiasing or depth on the canvas itself: the scene is drawn to its
  // own (multisampled) targets, and only the final image goes to the canvas.
  const attrs = { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' };
  const gl = canvas.getContext('webgl2', { ...attrs, failIfMajorPerformanceCaveat: true });
  if (gl) return { gl, software: false };
  return { gl: canvas.getContext('webgl2', attrs), software: true };
}

/**
 * Identify the GPU and pick a quality level for it:
 *  - low: software rendering (no usable GPU, or one the browser blocks), and phones
 *  - medium: integrated and mobile GPUs
 *  - high: everything else (discrete GPUs, Apple M-series via ANGLE)
 */
function detectGpu(gl, software) {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = String((info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || 'unknown');
  let tier = 'high';
  if (software || PHONE || /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer)) {
    tier = 'low';
  } else if (
    // Intel (except Arc), AMD APUs, phone and tablet GPUs, and Safari's
    // generic "Apple GPU" (which is all it reports, iPhones included).
    /intel(?!.*\barc\b)|radeon\(tm\) graphics|radeon graphics|vega \d+ graphics|mali|adreno|powervr|videocore|vivante|apple gpu/i.test(renderer) ||
    window.matchMedia('(pointer: coarse)').matches
  ) {
    tier = 'medium';
  }
  if (QUALITY_PARAM in QUALITY) tier = QUALITY_PARAM;
  return { renderer, software, tier };
}

/** Whether the GPU can render to half-float textures (for HDR). */
function supportsFloatTargets(gl) {
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return false;
  const tex = createTexture(gl, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, 4, 4);
  const fb = createFramebuffer(gl, { [gl.COLOR_ATTACHMENT0]: tex });
  gl.deleteFramebuffer(fb);
  gl.deleteTexture(tex);
  return fb !== null;
}

/**
 * The offscreen targets, recreated whenever the render size changes:
 *  - scene:   what the scene is drawn into (multisampled when msaa > 0)
 *  - resolve: single-sample colour and depth textures the later passes read
 *  - mist:    the low-resolution mist pass
 */
function createTargets(gl, { hdr, msaa, mistScale }) {
  const [colorFormat, format, type] = hdr ? [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT] : [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE];
  const supported = gl.getInternalformatParameter(gl.RENDERBUFFER, colorFormat, gl.SAMPLES) ?? [];
  let samples = Math.min(msaa, supported[0] ?? 0, gl.getParameter(gl.MAX_SAMPLES));
  let owned = [];
  const t = { w: 0, h: 0, mistW: 0, mistH: 0, samples };

  const own = (obj, del) => { owned.push(() => del.call(gl, obj)); return obj; };
  const renderbuffer = (fmt, w, h) => {
    const rb = own(gl.createRenderbuffer(), gl.deleteRenderbuffer);
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, fmt, w, h);
    return rb;
  };

  t.resize = (w, h) => {
    if (w === t.w && h === t.h) return;
    owned.forEach((del) => del());
    owned = [];
    Object.assign(t, { w, h, mistW: Math.max(1, Math.ceil(w * mistScale)), mistH: Math.max(1, Math.ceil(h * mistScale)) });

    t.color = own(createTexture(gl, colorFormat, format, type, w, h), gl.deleteTexture);
    t.depth = own(createTexture(gl, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, w, h), gl.deleteTexture);
    t.resolve = own(createFramebuffer(gl, { [gl.COLOR_ATTACHMENT0]: t.color, [gl.DEPTH_ATTACHMENT]: t.depth }), gl.deleteFramebuffer);
    t.scene = t.resolve;
    if (samples > 0) {
      const fb = createFramebuffer(gl, {
        [gl.COLOR_ATTACHMENT0]: renderbuffer(colorFormat, w, h),
        [gl.DEPTH_ATTACHMENT]: renderbuffer(gl.DEPTH_COMPONENT24, w, h),
      });
      if (fb) t.scene = own(fb, gl.deleteFramebuffer);
      else t.samples = samples = 0; // multisampling this format isn't supported after all
    }
    t.mistTex = own(createTexture(gl, colorFormat, format, type, t.mistW, t.mistH), gl.deleteTexture);
    t.mist = own(createFramebuffer(gl, { [gl.COLOR_ATTACHMENT0]: t.mistTex }), gl.deleteFramebuffer);
    if (!t.resolve || !t.mist) fail('Could not create WebGL render targets on this GPU.');
  };
  return t;
}

// --- Terrain generation ------------------------------------------------------

/**
 * Plan each seagull's flight, once at startup: a circle out in front of the
 * viewer, a little below eye level, lifted wherever it needs to be so the
 * whole circle (with its bob and banked wingspan) stays well clear of the
 * ground. `heightAt(x, z)` is the terrain height. Per gull, two vec4s:
 * (centre x, y, z, radius) and (speed m/s, turn direction ±1, start angle, seed).
 */
function gullFlights(count, camera, heightAt) {
  const CLEARANCE = 8; // metres between the lowest point of the flight and the ground
  const BOB = 2.5; // matches the up-and-down drift in gullVS
  const MAX_LIFT = 10; // metres a circle may be raised above its planned height
  let seed = 0x9e3779b9;
  const rand = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  // Highest ground (or sea) under a circle, sampled around it and a little either side.
  const groundUnder = (cx, cz, radius) => {
    let ground = Math.max(heightAt(cx, cz), 0);
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * 2 * Math.PI;
      for (const r of [radius - 4, radius, radius + 4]) {
        ground = Math.max(ground, heightAt(cx + Math.cos(a) * r, cz + Math.sin(a) * r));
      }
    }
    return ground;
  };
  const out = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) {
    // Try a few spots and keep the first that's clear near the height we want
    // (climbing at most MAX_LIFT), so gulls stay close and low enough to see;
    // if none is, lift the one that needs it least.
    let best = null;
    for (let attempt = 0; attempt < 24; attempt++) {
      const bearing = PAN_CENTER + (rand() - 0.5) * 0.9;
      const d = rand();
      const dist = 35 + (170 - 35) * d * d;
      const cx = camera[0] + Math.sin(bearing) * dist;
      const cz = camera[2] - Math.cos(bearing) * dist;
      const radius = 14 + 31 * rand();
      const want = camera[1] - 14 + 20 * rand();
      const floor = groundUnder(cx, cz, radius) + CLEARANCE + BOB;
      const lift = Math.max(0, floor - want);
      const candidate = { cx, cz, radius, cy: Math.max(want, floor), lift };
      if (!best || lift < best.lift || lift <= MAX_LIFT) best = candidate;
      if (lift <= MAX_LIFT) break;
    }
    const { cx, cy, cz, radius } = best;
    const speed = 7.5 + 3 * rand();
    const turn = rand() < 0.5 ? -1 : 1;
    out.set([cx, cy, cz, radius, speed, turn, rand() * 2 * Math.PI, rand() * 100], i * 8);
  }
  return out;
}

/** Download and compile the wasm once; the page and every worker instantiate it. */
async function compileWasm(url) {
  const response = await fetch(url);
  if (!response.ok) fail(`Could not load ${url} (HTTP ${response.status}). Did you run the wasm build?`);
  try {
    return await WebAssembly.compileStreaming(response);
  } catch {
    // Fallback for servers that send the wrong Content-Type.
    return WebAssembly.compile(await (await fetch(url)).arrayBuffer());
  }
}

/**
 * Build all terrain rows using a pool of Web Workers, each with its own
 * instance of the wasm module, and copy the results into `wasm`'s vertex
 * buffer. Falls back to building on the main thread if workers aren't
 * available.
 */
async function buildRowsInWorkers(wasm, module, init) {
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
    const give = (worker, first) => {
      if (next >= chunks.length) return;
      const [start, end] = chunks[next++];
      worker.postMessage({ ...init, start, end, module: first ? module : undefined });
    };
    for (const worker of workers) {
      worker.onerror = (e) => reject(new Error(`terrain worker failed: ${e.message}`));
      worker.onmessage = ({ data: { start, data } }) => {
        const offset = wasm.scene_vertices_ptr() + start * cols * VERTEX_FLOATS * 4;
        new Float32Array(wasm.memory.buffer, offset, data.length).set(data);
        if (++done === chunks.length) resolve();
        else give(worker, false);
      };
      give(worker, true);
    }
  });
  workers.forEach((w) => w.terminate());
}

/**
 * The sea: a flat polar grid at sea level covering the camera's wedge of
 * view, with rings spaced geometrically so every triangle spans a similar
 * depth ratio (needed for per-vertex log depth to stay accurate).
 */
function seaMesh(cx, cz, angleMin, angleMax, radiusMin, radiusMax) {
  const COLS = 96;
  const ROWS = 160;
  const xz = new Float32Array(COLS * ROWS * 2);
  for (let r = 0; r < ROWS; r++) {
    const radius = radiusMin * (radiusMax / radiusMin) ** (r / (ROWS - 1));
    for (let c = 0; c < COLS; c++) {
      const a = angleMin + ((angleMax - angleMin) * c) / (COLS - 1);
      xz[(r * COLS + c) * 2] = cx + radius * Math.sin(a);
      xz[(r * COLS + c) * 2 + 1] = cz - radius * Math.cos(a);
    }
  }
  const indices = new Uint16Array((COLS - 1) * (ROWS - 1) * 6);
  let i = 0;
  for (let r = 0; r < ROWS - 1; r++) {
    for (let c = 0; c < COLS - 1; c++) {
      const i0 = r * COLS + c;
      indices.set([i0, i0 + COLS, i0 + 1, i0 + 1, i0 + COLS, i0 + COLS + 1], i);
      i += 6;
    }
  }
  return { xz, indices };
}

async function main() {
  initPages();
  initContact(); // "Get in touch" opens the contact card
  initCopyButtons();
  initGreeting(); // ?for=<company> links
  initAnalytics(); // PostHog page views and clicks, when the build set a token
  initAmbience(document.getElementById('sound-toggle'), document.getElementById('volume'));
  initRadialMenu(canvas, MENU_ITEMS, navigate, currentPage);

  // Start downloading the wasm straight away, while WebGL is set up.
  const t0 = performance.now();
  const modulePromise = compileWasm('scene.wasm');

  const { gl, software } = createContext();
  if (!gl) fail('This page needs WebGL2, which your browser does not support.');
  const gpu = detectGpu(gl, software);
  const quality = QUALITY[gpu.tier];
  const hdr = supportsFloatTargets(gl);
  console.info(`GPU: ${gpu.renderer}${gpu.software ? ' (software)' : ''} · quality: ${gpu.tier} · ${hdr ? 'HDR' : '8-bit'} targets`);

  // Compile the shaders in the background while the terrain is generated.
  const defines = { mistSteps: quality.mistSteps, hdr };
  const sources = {
    terrain: [S.terrainVS, S.terrainFS],
    sea: [S.seaVS, S.seaFS],
    grass: [S.grassVS, S.grassFS],
    gull: [S.gullVS, S.gullFS],
    sky: [S.skyVS, S.skyFS],
    mist: [S.fullscreenVS, S.mistFS],
    composite: [S.fullscreenVS, S.compositeFS],
  };
  const pending = Object.fromEntries(
    Object.entries(sources).map(([name, [vs, fs]]) => [name, startProgram(gl, S.withDefines(vs, defines), S.withDefines(fs, defines))]),
  );

  // --- Generate the landscape in WebAssembly --------------------------------
  const module = await modulePromise;
  const wasm = (await WebAssembly.instantiate(module, {})).exports;
  const init = { cols: GRID_COLS, rows: GRID_ROWS, angleMin: ANGLE_MIN, angleMax: ANGLE_MAX };
  wasm.scene_init(init.cols, init.rows, init.angleMin, init.angleMax);
  await buildRowsInWorkers(wasm, module, init);
  wasm.scene_finish();
  const bladeCount = wasm.scene_scatter_grass(quality.grass, 1337);
  wasm.scene_build_shore(SHORE_RES);
  const genMs = performance.now() - t0;

  // Views into wasm memory. Create them only now: memory may have grown
  // during generation, which invalidates older views.
  const mem = wasm.memory.buffer;
  const vertices = new Uint8Array(mem, wasm.scene_packed_ptr(), wasm.scene_packed_len());
  const indices = new Uint32Array(mem, wasm.scene_indices_ptr(), wasm.scene_indices_len());
  const grass = new Float32Array(mem, wasm.scene_grass_ptr(), wasm.scene_grass_len());
  const shore = new Uint8Array(mem, wasm.scene_shore_ptr(), SHORE_RES * SHORE_RES);
  const camera = [0, 1, 2].map((i) => wasm.scene_camera(i));
  const sun = [0, 1, 2].map((i) => wasm.scene_sun(i));
  const shoreBounds = [0, 1, 2].map((i) => wasm.scene_shore_bound(i));

  // --- Upload to the GPU ----------------------------------------------------
  await programsReady(gl, Object.values(pending));
  const programs = Object.fromEntries(Object.entries(pending).map(([name, p]) => [name, finishProgram(gl, p)]));
  const samplers = (name, units) => {
    gl.useProgram(programs[name].program);
    for (const [uniform, unit] of Object.entries(units)) gl.uniform1i(programs[name].locations[uniform], unit);
  };
  samplers('sea', { uShore: 0 });
  samplers('mist', { tDepth: 0 });
  samplers('composite', { tColor: 0, tDepth: 1, tMist: 2 });

  const buffer = (target, data) => {
    const b = gl.createBuffer();
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return b;
  };
  // Stride and offset in bytes.
  const attrib = (loc, size, stride, offset, { type = gl.FLOAT, normalized = false, divisor = 0 } = {}) => {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, type, normalized, stride, offset);
    gl.vertexAttribDivisor(loc, divisor);
  };

  // Terrain: packed vertices (see PACKED_VERTEX_BYTES in scene/src/lib.rs).
  const terrainVao = gl.createVertexArray();
  gl.bindVertexArray(terrainVao);
  buffer(gl.ARRAY_BUFFER, vertices);
  attrib(0, 3, PACKED_VERTEX_BYTES, 0); // position
  attrib(1, 4, PACKED_VERTEX_BYTES, 12, { type: gl.SHORT, normalized: true }); // normal, shadow
  attrib(2, 4, PACKED_VERTEX_BYTES, 20, { type: gl.UNSIGNED_BYTE, normalized: true }); // materials, AO
  buffer(gl.ELEMENT_ARRAY_BUFFER, indices);

  // Sea: a flat mesh at sea level.
  const sea = seaMesh(camera[0], camera[2], ANGLE_MIN, ANGLE_MAX, 1, FAR * 0.9);
  const seaVao = gl.createVertexArray();
  gl.bindVertexArray(seaVao);
  buffer(gl.ARRAY_BUFFER, sea.xz);
  attrib(0, 2, 8, 0);
  buffer(gl.ELEMENT_ARRAY_BUFFER, sea.indices);

  // Grass: one blade shape, drawn once per instance (10 floats each).
  const grassVao = gl.createVertexArray();
  gl.bindVertexArray(grassVao);
  buffer(gl.ARRAY_BUFFER, new Float32Array([-1, 0, 1, 0, -1, 0.35, 1, 0.35, -1, 0.7, 1, 0.7, 0, 1]));
  attrib(0, 2, 8, 0);
  buffer(gl.ARRAY_BUFFER, grass);
  attrib(1, 3, 40, 0, { divisor: 1 });
  attrib(2, 4, 40, 12, { divisor: 1 });
  attrib(3, 1, 40, 28, { divisor: 1 });
  attrib(4, 2, 40, 32, { divisor: 1 });

  // Seagulls: one 8-triangle mesh, drawn once per gull (see gullVS).
  // Per vertex: x across the wings, y along the body, z = 0 body/root, 1 elbow, 2 tip.
  const gullMesh = [];
  const tri = (...v) => gullMesh.push(...v.flat());
  tri([0, 0.38, 0], [-0.1, 0.05, 0], [0.1, 0.05, 0]); // body, front
  tri([-0.1, 0.05, 0], [0, -0.32, 0], [0.1, 0.05, 0]); // body, back
  for (const side of [-1, 1]) {
    const rf = [side * 0.08, 0.12, 0], rb = [side * 0.08, -0.12, 0];
    const ef = [side * 0.5, 0.1, 1], eb = [side * 0.5, -0.07, 1];
    const tip = [side, -0.08, 2];
    tri(rf, rb, ef);
    tri(ef, rb, eb);
    tri(ef, eb, tip);
  }
  const gullVertexCount = gullMesh.length / 3;
  const gullCount = GULLS_PARAM ?? quality.gulls;
  const gullVao = gl.createVertexArray();
  gl.bindVertexArray(gullVao);
  buffer(gl.ARRAY_BUFFER, new Float32Array(gullMesh));
  attrib(0, 3, 12, 0);
  buffer(gl.ARRAY_BUFFER, gullFlights(gullCount, camera, wasm.scene_height));
  attrib(1, 4, 32, 0, { divisor: 1 });
  attrib(2, 4, 32, 16, { divisor: 1 });

  const emptyVao = gl.createVertexArray(); // fullscreen passes make their own vertices
  gl.bindVertexArray(null);

  const shoreTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shoreTex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, SHORE_RES, SHORE_RES, 0, gl.RED, gl.UNSIGNED_BYTE, shore);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const targets = createTargets(gl, { hdr, msaa: quality.msaa, mistScale: quality.mistScale });

  const vertexCount = vertices.length / PACKED_VERTEX_BYTES;
  console.info(`scene generated in ${genMs.toFixed(0)} ms: ${vertexCount} vertices, ${indices.length / 3} triangles, ${bladeCount} grass blades`);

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

    // Reading mode (the normal blog view) hides the landscape: don't draw it,
    // and redraw straight away when it comes back.
    if (document.body.classList.contains('reading')) {
      dirty = true;
      lastDraw = -Infinity;
      return;
    }

    const w = Math.max(1, Math.round(canvas.clientWidth * scale));
    const h = Math.max(1, Math.round(canvas.clientHeight * scale));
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
    targets.resize(w, h);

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
      uFwd: dir,
      uSun: sun,
      uTime: time,
      uLogFar: logFar,
      uRes: [w, h],
      uMistRes: [targets.mistW, targets.mistH],
      uExposure: (0.85 + 0.2 * WEATHER) * DAYLIGHT.exposure, // overcast light is dimmer
      uTint: DAYLIGHT.tint,
      uOvercast: WEATHER,
      uMist: MIST,
      uShoreBounds: shoreBounds,
    };
    const draw = (name, vao, fn) => {
      const p = programs[name];
      gl.useProgram(p.program);
      setUniforms(gl, p, common);
      gl.bindVertexArray(vao);
      fn(p);
    };
    const bindTextures = (...textures) => textures.forEach((tex, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
    });

    // 1. The scene, in linear light, with fog but no mist. Nearest first, so
    //    the depth test skips shading whatever ends up hidden.
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.scene);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 1);
    gl.clearDepth(1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    draw('grass', grassVao, () => gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 7, bladeCount));
    if (gullCount > 0) {
      draw('gull', gullVao, () => gl.drawArraysInstanced(gl.TRIANGLES, 0, gullVertexCount, gullCount));
    }
    draw('terrain', terrainVao, () => gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_INT, 0));
    draw('sea', seaVao, () => {
      bindTextures(shoreTex);
      gl.drawElements(gl.TRIANGLES, sea.indices.length, gl.UNSIGNED_SHORT, 0);
    });
    draw('sky', emptyVao, () => gl.drawArrays(gl.TRIANGLES, 0, 3));

    // Multisampled: resolve to the textures the next passes read.
    if (targets.scene !== targets.resolve) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targets.scene);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets.resolve);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    }
    gl.disable(gl.DEPTH_TEST);

    // 2. The mist, at reduced resolution.
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.mist);
    gl.viewport(0, 0, targets.mistW, targets.mistH);
    draw('mist', emptyVao, () => {
      bindTextures(targets.depth);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });

    // 3. Scene + mist, graded, onto the canvas.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    draw('composite', emptyVao, () => {
      bindTextures(targets.color, targets.depth, targets.mistTex);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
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
        stats.textContent = `${fps.toFixed(0)} fps · ${w}×${h} (×${scale.toFixed(2)}) · generated in ${genMs.toFixed(0)} ms`
          + ` · ${gpu.tier} (msaa ${targets.samples}, mist ${targets.mistW}×${targets.mistH}×${quality.mistSteps}, ${hdr ? 'HDR' : '8-bit'})`
          + ` · ${gpu.renderer}`;
      }
      frames = 0;
      fpsTime = now;
    }

    totalFrames++;
    if (totalFrames === 2) {
      // The first frames are on screen: fade the white away to reveal them
      // (or, after a slow load, fade the painted background away).
      sceneShown = true;
      clearTimeout(slowTimer);
      document.body.classList.remove('no-scene');
      document.body.classList.add('ready');
    }
    if (totalFrames === 3) document.body.dataset.rendered = 'true'; // for automated screenshots
  }
  if (DEBUG) stats.classList.remove('hidden');
  requestAnimationFrame(frame);
}

main().catch((e) => {
  console.error(e);
  showWithoutScene();
});
