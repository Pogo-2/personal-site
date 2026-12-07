+++
title = "From 41 to 280 fps: making a WebGL landscape fast"
date = 2026-12-07
summary = "The landscape behind this site rendered at 41 fps at high resolution. Five changes, mostly about doing less work per pixel, took it to 280, and the first frame now appears in 1.4 seconds instead of 3.3."
tags = ["webgl", "rust", "webassembly", "performance"]
draft = false
+++
The landscape behind this site is generated in the browser. A Rust crate
compiled to WebAssembly builds a quarter of a million terrain vertices across
several Web Workers. WebGL2 then draws it with grass, sea, sky and drifting
mist. It looked right, but on a fast desktop GPU at high resolution it managed
only **41 frames per second**, and on a laptop it struggled.

Here's what made it fast. Most of the gains came from one idea: **stop
shading pixels you'll never see**.

## 1. Let the GPU skip hidden pixels

The scene spans from blades of grass at your feet to cliffs kilometres away,
far more depth range than a normal depth buffer can resolve. The usual fix is
a *logarithmic* depth buffer, and the usual way to write one is in the
fragment shader via `gl_FragDepth`.

The catch: writing `gl_FragDepth` turns off **early depth testing**. The GPU
can no longer reject a hidden pixel before running its (expensive) shader,
because the shader itself decides the depth. Every blade of grass behind a
hill was fully shaded and then thrown away.

Moving the logarithm into the **vertex** shader keeps early depth testing on:

```glsl
vec4 logDepth(vec4 p) {
  p.z = (log2(max(1e-6, 1.0 + p.w)) * uLogFar * 2.0 - 1.0) * p.w;
  return p;
}
```

Per-vertex log depth is slightly wrong across very large triangles. So the
sea, previously one enormous quad, became a fan-shaped mesh with rings that
get wider with distance. Drawing nearest-first (grass, terrain, sea, sky) then
lets the depth test do its job.

## 2. Compute the mist once, at half resolution

Mist was ray-marched in every object's fragment shader, so pixels drawn twice
paid for it twice. Now the scene renders into an offscreen target *without*
mist. A separate pass ray-marches mist once per pixel at **half resolution**,
and a final pass blends it in at full resolution.

Naively upsampling the half-resolution mist smears it across sharp edges, a
halo around the cliffs. The upsample is depth-aware: each of the four nearest
mist samples is weighted by how close its depth is to the full-resolution
pixel's, `exp(-|Δdepth| * 400)`, so mist doesn't leak across a cliff edge.

## 3. Smaller vertices

Each terrain vertex carried 11 floats (44 bytes). Normals, shadow and
material weights don't need 32-bit precision, so they're packed as normalized
16-bit and 8-bit integers, which brings a vertex down to **24 bytes**. The upload
shrank from 10.7 MB to 5.8 MB. A round-trip test in Rust checks the packing
stays within tolerance.

## 4. Do the slow startup work in parallel

Two things were serialized at startup:

- **Shader compilation.** With `KHR_parallel_shader_compile`, programs start
  compiling before terrain generation and are checked afterwards, so the
  driver compiles while the CPU builds terrain.
- **WebAssembly.** Every worker fetched and compiled the wasm itself. Now the
  page compiles it once with `WebAssembly.compileStreaming` and posts the
  compiled `Module` to each worker.

## 5. Pick quality for the GPU you're actually on

A fixed quality level is either too heavy for integrated graphics or wasteful
on a discrete GPU. The page asks for the high-performance GPU, detects
software rendering, and reads the GPU name to choose a preset. The presets set
the MSAA sample count, the mist resolution and step count, and the amount of
grass. `?quality=low|medium|high` overrides it.

## Results

| Measure | Before | After |
|---|---|---|
| Frame rate, 3152×1616 (uncapped) | 41 fps | 280 fps |
| Time to first frame | 3.3 s | 1.4 s |
| Terrain upload | 10.7 MB | 5.8 MB |

The 280 fps is the headless test browser's ceiling, so the real headroom is
higher. More importantly, the low preset now runs comfortably on hardware
that couldn't manage the old version at all.

The lesson I keep relearning: before optimizing a shader, check whether the
GPU should be running it at all.

