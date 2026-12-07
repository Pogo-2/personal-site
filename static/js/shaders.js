// GLSL shaders for the scene. Shared chunks are glued onto each program.
//
// Colours are worked out in linear light, then tone-mapped (ACES), given a
// little extra saturation and gamma-corrected in `finalize`.

const NOISE = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x),
             mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
const mat2 ROT = mat2(0.8, 0.6, -0.6, 0.8);
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = ROT * p * 2.03; a *= 0.5; }
  return s / 0.96875;
}
float fbm3(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = ROT * p * 2.03; a *= 0.5; }
  return s / 0.875;
}
`;

const UNIFORMS = /* glsl */ `
uniform mat4 uViewProj;
uniform vec3 uCam;
uniform vec3 uSun;
uniform float uTime;
uniform float uLogFar;
uniform vec2 uRes;
uniform float uExposure;
uniform float uMist;
uniform float uOvercast; // 0 = sunny, 1 = fully overcast
`;

// Sky, fog, mist and final colour grading. Used by every fragment shader.
const ATMOSPHERE = /* glsl */ `
// Weather: uOvercast blends between a low sun and a grey overcast day.
// Overcast takes away most of the direct sunlight and turns the sky into a
// big soft light source instead.
#define SUN_COLOR (vec3(1.0, 0.89, 0.72) * 3.0 * (1.0 - 0.85 * uOvercast))
#define SKY_LIGHT mix(vec3(0.38, 0.50, 0.70) * 0.55, vec3(0.66, 0.71, 0.76) * 1.15, uOvercast)
#define SUNNY (1.0 - uOvercast)

vec3 skyColor(vec3 rd) {
  float sd = max(dot(rd, uSun), 0.0);
  float y = max(rd.y, 0.0);
  vec3 clear = mix(vec3(0.50, 0.66, 0.86), vec3(0.07, 0.22, 0.60), pow(y, 0.55));
  clear += vec3(1.0, 0.58, 0.26) * pow(sd, 8.0) * 0.25;
  clear += vec3(1.0, 0.80, 0.55) * pow(sd, 64.0) * 0.8;
  clear += vec3(1.0, 0.96, 0.88) * smoothstep(0.99990, 0.99995, sd) * 30.0;
  // Overcast: brighter overhead than at the horizon, with a faint glow where
  // the sun is behind the cloud.
  vec3 grey = mix(vec3(0.58, 0.62, 0.66), vec3(0.70, 0.73, 0.77), pow(y, 0.7));
  grey += vec3(0.30, 0.28, 0.24) * pow(sd, 6.0);
  return mix(clear, grey, uOvercast);
}

vec3 addClouds(vec3 col, vec3 rd) {
  if (rd.y <= 0.0) return col;
  vec2 p = rd.xz / (rd.y + 0.04) * 1600.0 + vec2(uTime * 7.0, uTime * 2.5);
  float n = fbm(p * 0.00042);
  float sd = max(dot(rd, uSun), 0.0);
  // Fair-weather clouds: thick parts darker underneath, thin edges bright.
  float cov = smoothstep(0.52, 0.82, n);
  vec3 c = mix(vec3(0.50, 0.56, 0.66), vec3(0.98, 0.96, 0.92), smoothstep(0.50, 0.90, n));
  c += vec3(1.0, 0.70, 0.40) * pow(sd, 10.0) * (1.0 - cov) * 0.8;
  // Overcast: a continuous deck, darker where it's thicker.
  float n2 = fbm(p * 0.00022 + 7.3) * 0.75 + fbm(p * 0.0009 - 3.1) * 0.25;
  vec3 deck = mix(vec3(0.74, 0.76, 0.80), vec3(0.32, 0.36, 0.42), smoothstep(0.38, 0.80, n2));
  deck += vec3(0.25, 0.23, 0.20) * pow(sd, 5.0) * (1.0 - smoothstep(0.4, 0.8, n2));
  c = mix(c, deck, uOvercast);
  cov = mix(cov, 0.75 + 0.25 * smoothstep(0.2, 0.6, n2), uOvercast);
  return mix(col, c, cov * smoothstep(0.0, 0.2, rd.y) * 0.9);
}

// Analytic exponential height fog: the general haze that makes distant land
// recede. Cool blue-grey rather than white, so it adds depth without
// bleaching the scene.
const float FOG_A = 0.00012;
const float FOG_B = 0.0034;
// Distance fog: starts this far from the viewer (metres)...
const float FAR_FOG_START = 1700.0;
// ...with this density at sea level, thinning with height at this rate.
const float FAR_FOG_A = 0.0011;
const float FAR_FOG_B = 0.0028;
float heightFog(vec3 ro, vec3 rd, float t) {
  float ry = abs(rd.y) < 1e-4 ? 1e-4 : rd.y;
  return (FOG_A / FOG_B) * exp(-ro.y * FOG_B) * (1.0 - exp(-t * ry * FOG_B)) / ry;
}

// --- Volumetric mist ---------------------------------------------------------
// Two layers, ray-marched and lit:
//  * valley fog pooling in the glen below the viewer, with a rolling top
//  * banks of mist drifting around the cliffs and the pinnacle
// Each sample is lit by how much mist lies between it and the sun, so banks
// get bright tops and shadowed undersides instead of being flat white.
// Where the waterfall comes off the cliff (world x, metres).
const float FALL_X = 1180.0;
const float MIST_LO = 70.0;
const float MIST_HI = 480.0;

// 1 for directions left of about 10 degrees right of straight ahead (the
// glen and hills), fading to 0 toward the bay and sea cliffs on the right.
float leftOfView(vec3 p) {
  float bearing = (p.x - uCam.x) / max(uCam.z - p.z, 200.0);
  return 1.0 - smoothstep(-0.05, 0.45, bearing);
}

float valleyFog(vec3 p) {
  float top = 170.0 + 24.0 * fbm3(p.xz * 0.0009 + vec2(uTime * 0.004, 0.0));
  float below = smoothstep(top, top - 50.0, p.y);
  // Stays in the glen, clear of the bay and the sea, so the sea cliffs show.
  // Full strength over the glen, a lighter layer toward the bay and cliffs.
  float glen = mix(0.3, 1.0, leftOfView(p));
  vec2 q = p.xz * 0.0016 + p.y * vec2(0.003, -0.002) + vec2(uTime * 0.006, uTime * 0.002);
  return below * glen * smoothstep(0.30, 0.70, fbm3(q)) * 0.2;
}

float cliffMist(vec3 p) {
  float band = smoothstep(200.0, 270.0, p.y) * (1.0 - smoothstep(340.0, MIST_HI, p.y));
  // Hangs over the glen and the hills on the left. On the cliff side it only
  // gathers far from the viewer, so the near cliff stays clear and the far
  // end of the wall fades into it.
  float far = smoothstep(1900.0, 3200.0, length(p.xz - uCam.xz));
  band *= max(leftOfView(p), mix(0.15, 0.8, far));
  // The noise is shifted with height so the mist varies vertically too.
  // (Without this, level view rays at the same bearing see the same mist,
  // which turns every bank into a vertical curtain.)
  vec2 q = p.xz * 0.0011 + p.y * vec2(0.0042, -0.0027) + vec2(uTime * 0.008, uTime * 0.003);
  float n = fbm3(q) + 0.25 * vnoise(p.xz * 0.0024 - vec2(uTime * 0.015, 0.0));
  return band * smoothstep(0.56, 0.95, n) * 0.2;
}

float mistDensity(vec3 p) { return valleyFog(p) + cliffMist(p); }

// The mist along a view ray up to distance t: rgb is the light it scatters
// toward the viewer, a is how much of what lies behind still shows through.
// Expensive, so it runs in its own low-resolution pass (mistFS), not per
// surface.
vec4 mist(vec3 ro, vec3 rd, float t) {
  float sd = max(dot(rd, uSun), 0.0);
  float trans = 1.0;
  vec3 scattered = vec3(0.0);

  // Only march the part of the ray inside the mist layers.
  float ta = 0.0, tb = t;
  if (abs(rd.y) > 1e-4) {
    float t0 = (MIST_LO - ro.y) / rd.y, t1 = (MIST_HI - ro.y) / rd.y;
    ta = max(min(t0, t1), 0.0);
    tb = min(max(t0, t1), t);
  }
  tb = min(tb, ta + 2600.0);

  if (tb > ta && uMist > 0.0) {
    const int STEPS = MIST_STEPS;
    float dt = (tb - ta) / float(STEPS);
    // A small per-pixel offset, changing every frame, breaks up the banding
    // between sample slices. In motion it reads as faint film grain.
    vec2 fc = gl_FragCoord.xy + vec2(5.588238, 3.11) * floor(fract(uTime * 0.37) * 64.0);
    float jitter = 0.5 + 0.35 * (fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715)))) - 0.5);
    vec3 shadowCol = mix(vec3(0.36, 0.44, 0.54), vec3(0.46, 0.50, 0.56), uOvercast); // mist in its own shade
    vec3 litCol = vec3(0.90, 0.88, 0.84) + vec3(0.9, 0.6, 0.3) * pow(sd, 8.0) * 0.35 * SUNNY;
    litCol = mix(litCol, vec3(0.80, 0.82, 0.85), uOvercast);
    // Under cloud, light comes from the whole sky above, so tops are brighter.
    vec3 lightDir = normalize(mix(uSun, vec3(0.0, 1.0, 0.0), uOvercast));
    for (int i = 0; i < STEPS; i++) {
      float s = ta + dt * (float(i) + jitter);
      vec3 p = ro + rd * s;
      float d = mistDensity(p) * smoothstep(80.0, 400.0, s);
      if (d <= 0.001) continue;
      // How much mist lies toward the sun from here: one extra sample.
      float toward = mistDensity(p + lightDir * 70.0);
      float light = exp(-toward * 3.5);
      vec3 c = mix(shadowCol, litCol, light);
      float a = 1.0 - exp(-d * 0.014 * uMist * dt);
      scattered += trans * a * c;
      trans *= 1.0 - a;
      if (trans < 0.02) break;
    }
  }
  return vec4(scattered, trans);
}

vec3 fogColor(vec3 rd) {
  float sd = max(dot(rd, uSun), 0.0);
  vec3 fogCol = mix(vec3(0.42, 0.54, 0.68), vec3(0.95, 0.78, 0.58), pow(sd, 10.0) * 0.6);
  return mix(fogCol, vec3(0.50, 0.54, 0.59), uOvercast);
}

// How much of the view along a ray is fogged out (0 = clear, 1 = all fog).
// Thin haze everywhere, then denser fog that only begins ~1.4 km out and
// builds with distance (hugging the ground and sea, thinning with height),
// so far cliffs and hills fade away while the near ones stay crisp.
float fogAmount(vec3 ro, vec3 rd, float t) {
  float od = heightFog(ro, rd, t);
  float beyond = t - FAR_FOG_START;
  if (beyond > 0.0) {
    vec3 start = ro + rd * FAR_FOG_START;
    float ry = abs(rd.y) < 1e-4 ? 1e-4 : rd.y;
    od += (FAR_FOG_A / FAR_FOG_B) * exp(-start.y * FAR_FOG_B) * (1.0 - exp(-beyond * ry * FAR_FOG_B)) / ry;
  }
  return 1.0 - exp(-od);
}

// Fog over a surface t metres along the ray. The mist is added later, in
// mistFS and compositeFS.
vec3 haze(vec3 col, vec3 ro, vec3 rd, float t) {
  return mix(col, fogColor(rd), fogAmount(ro, rd, t));
}

// The scene is rendered in linear light to an offscreen target, then graded
// in compositeFS. Float targets hold it as is; on GPUs without them it's
// squeezed into 0..1 for an 8-bit target.
vec4 encode(vec3 col) {
#if HDR
  return vec4(col, 1.0);
#else
  return vec4(col / (1.0 + col), 1.0);
#endif
}
vec3 decode(vec3 c) {
#if HDR
  return c;
#else
  return c / max(1.0 - c, 1e-3);
#endif
}

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec4 finalize(vec3 col) {
  col = aces(col * uExposure);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, 1.1);
  vec2 q = gl_FragCoord.xy / uRes - 0.5;
  col *= 1.0 - 0.32 * dot(q, q);
  col = pow(max(col, 0.0), vec3(1.0 / 2.2));
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.2); // gentle contrast curve
  col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
  return vec4(col, 1.0);
}
`;

// Logarithmic depth, keeping precision from centimetres to 30 km. It's set
// per vertex, not per fragment: writing gl_FragDepth would switch off the
// GPU's early depth test, so every hidden fragment would be fully shaded.
// The meshes are fine enough that interpolating it across triangles is exact
// to well under a centimetre where surfaces meet.
const LOG_DEPTH = /* glsl */ `
vec4 logDepth(vec4 p) {
  p.z = (log2(max(1e-6, 1.0 + p.w)) * uLogFar * 2.0 - 1.0) * p.w;
  return p;
}
`;

// Compile-time options (quality settings), filled in by withDefines().
const OPTIONS = '#define MIST_STEPS 16\n#define HDR 1\n';

const VS_HEADER = `#version 300 es
${OPTIONS}precision highp float;
${UNIFORMS}
${NOISE}
${LOG_DEPTH}
`;
const FS_HEADER = `#version 300 es
${OPTIONS}precision highp float;
${UNIFORMS}
${NOISE}
${ATMOSPHERE}
out vec4 outColor;
`;

// ---------------------------------------------------------------- terrain ---

export const terrainVS = VS_HEADER + /* glsl */ `
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aNormalShadow; // normal xyz, sun shadow
layout(location = 2) in vec4 aMat;           // cliff, heather, bracken, ambient occlusion
out vec3 vPos;
out vec3 vNormal;
out vec4 vMat;
out float vShadow;
void main() {
  vPos = aPos; vNormal = aNormalShadow.xyz; vMat = aMat; vShadow = aNormalShadow.w;
  gl_Position = logDepth(uViewProj * vec4(aPos, 1.0));
}`;

export const terrainFS = FS_HEADER + /* glsl */ `
in vec3 vPos;
in vec3 vNormal;
in vec4 vMat;
in float vShadow;

float detailH(vec2 q) { return vnoise(q * 1.3) * 0.25 + vnoise(q * 4.1) * 0.08; }
// Rock relief in face coordinates (u along the cliff, v up): the vertical
// flutes of columnar basalt, plus broad bulges.
float crag(float u, float v) {
  return vnoise(vec2(u * 0.12, v * 0.004)) * 0.55 // column flutes
       + vnoise(vec2(u * 0.035, v * 0.025)) * 0.45; // broad bulges and recesses
}

void main() {
  vec3 toP = vPos - uCam;
  float dist = length(toP);
  vec3 V = toP / dist;
  vec3 N = normalize(vNormal);

  // Fine bumps close to the viewer.
  float near = 1.0 - smoothstep(20.0, 220.0, dist);
  if (near > 0.0) {
    vec2 q = vPos.xz;
    float e = 0.08, h0 = detailH(q);
    vec3 g = vec3(-(detailH(q + vec2(e, 0)) - h0) / e, 0.0, -(detailH(q + vec2(0, e)) - h0) / e);
    N = normalize(N + g * near * 0.35);
  }

  // --- Materials
  // Bare rock only on the sheerest faces. Grass takes ledges and anything
  // that isn't close to vertical.
  float slope = 1.0 - N.y;
  float rock = max(vMat.x * smoothstep(0.30, 0.55, slope), smoothstep(0.62, 0.82, slope));
  rock = clamp(rock + (vnoise(vPos.xz * 0.09 + vPos.y * 0.05) - 0.5) * 0.7 * rock, 0.0, 1.0);
  rock = smoothstep(0.45, 0.85, rock);

  // Craggy relief on rock faces: blocky steps along the beds and vertical
  // ribs and gullies. Bends the normal so the face catches light unevenly.
  if (rock > 0.01) {
    vec2 t2 = normalize(vec2(-N.z, N.x) + vec2(1e-4, 0.0));
    vec3 T = vec3(t2.x, 0.0, t2.y);
    float cu = vPos.x + 0.35 * vPos.z, cv = vPos.y, e = 1.2;
    float c0 = crag(cu, cv);
    float du = (crag(cu + e, cv) - c0) / e;
    float dv = (crag(cu, cv + e) - c0) / e;
    N = normalize(N - (T * du + vec3(0.0, 1.0, 0.0) * dv) * 6.0 * rock);
  }

  float gv = fbm(vPos.xz * 0.018);
  vec3 grass = mix(vec3(0.042, 0.140, 0.036), vec3(0.075, 0.215, 0.050), smoothstep(0.28, 0.65, gv));
  grass = mix(grass, vec3(0.11, 0.25, 0.04), smoothstep(0.60, 0.85, fbm(vPos.xz * 0.004 + 3.0)) * 0.25);
  // Darker clumps of rushes and tussocks, visible across the mid-ground.
  float clumps = smoothstep(0.5, 0.85, vnoise(vPos.xz * 0.07) * 0.65 + vnoise(vPos.xz * 0.23) * 0.35);
  grass = mix(grass, vec3(0.018, 0.075, 0.025), clumps * 0.22);
  grass *= 0.78 + 0.44 * vnoise(vPos.xz * 1.7) * (0.3 + 0.7 * near);

  vec3 heather = mix(vec3(0.11, 0.04, 0.09), vec3(0.08, 0.05, 0.03), vnoise(vPos.xz * 0.6));
  vec3 bracken = mix(vec3(0.34, 0.15, 0.04), vec3(0.22, 0.20, 0.05), vnoise(vPos.xz * 0.5));

  // --- Basalt sea cliffs (think Kilt Rock on Skye) -----------------------
  // u runs along the wall (which runs roughly east-west), v is height.
  float u = vPos.x + 0.35 * vPos.z;
  float v = vPos.y;

  // Columnar jointing: narrow vertical columns of dark basalt.
  float columns = vnoise(vec2(u * 0.12, v * 0.004)) * 0.65 + vnoise(vec2(u * 0.33, v * 0.008 + 3.0)) * 0.35;
  vec3 rockCol = mix(vec3(0.028, 0.029, 0.032), vec3(0.085, 0.082, 0.078), columns);
  // Broad patches, some a little browner, some greyer.
  float patchN = fbm3(vec2(u * 0.004, v * 0.008));
  rockCol *= mix(vec3(1.0), vec3(1.18, 1.06, 0.92), smoothstep(0.5, 0.8, patchN));
  // Faint horizontal breaks between old lava flows.
  float flowLine = smoothstep(0.72, 0.95, vnoise(vec2(v * 0.05 + 3.0 * vnoise(vec2(u * 0.003, 1.0)), 0.5)));
  rockCol *= 1.0 - 0.3 * flowLine;
  // Dark wet streaks down the face.
  float streak = vnoise(vec2(u * 0.045, v * 0.004)) * vnoise(vec2(u * 0.017, v * 0.002 + 5.0));
  rockCol *= 1.0 - 0.4 * smoothstep(0.22, 0.5, streak);
  // Wet rock near the waterline.
  rockCol *= mix(0.6, 1.0, smoothstep(2.0, 25.0, v));

  // Moss and grass: thick over the upper cliff and on ledges, patchy below.
  float upper = smoothstep(140.0, 320.0, v);
  float mossN = vnoise(vec2(u * 0.03, v * 0.03));
  float ledge = smoothstep(0.22, 0.45, N.y);
  float veg = clamp(ledge * 0.9 + upper * smoothstep(0.42, 0.72, mossN) * 0.85 + smoothstep(0.74, 0.9, mossN) * 0.35, 0.0, 1.0);
  vec3 greenery = mix(vec3(0.04, 0.085, 0.03), vec3(0.10, 0.14, 0.045), vnoise(vec2(u * 0.05, v * 0.05)));
  rockCol = mix(rockCol, greenery, veg);

  vec3 albedo = grass;
  albedo = mix(albedo, heather, vMat.y * 0.14);
  albedo = mix(albedo, bracken, vMat.z * 0.15);
  albedo = mix(albedo, rockCol, rock);
  // Dark boulder beach at the foot of the cliffs: blobs of wet black rock.
  float boulders = smoothstep(0.35, 0.65, vnoise(vPos.xz * 0.45) * 0.6 + vnoise(vPos.xz * 1.3) * 0.4);
  vec3 beach = mix(vec3(0.03, 0.03, 0.032), vec3(0.10, 0.095, 0.09), boulders);
  albedo = mix(albedo, beach, 1.0 - smoothstep(3.5, 7.0, vPos.y));
  // Darker under the 3D grass blades so they stand out.
  float bladeZone = (1.0 - smoothstep(18.0, 42.0, dist)) * (1.0 - rock);
  albedo *= mix(1.0, 0.7, bladeZone);

  // --- Lighting
  // Softened: under overcast nearly all light is sky light, so full-strength
  // occlusion would turn every hollow into a dark blotch.
  float ao = mix(1.0, vMat.w, 0.45);
  float ndl = max(dot(N, uSun), 0.0);
  float shadow = mix(vShadow, 1.0, 0.7 * uOvercast);
  vec3 col = albedo * SUN_COLOR * ndl * shadow;
  // Sky light: under cloud it comes mostly from above, so slopes facing up are brighter.
  // (Steep faces still get plenty of light from the bright horizon.)
  // (Bare rock gets a little less, so dark basalt stays dark.)
  col += albedo * SKY_LIGHT * (0.6 + 0.4 * N.y) * ao * mix(1.0, 0.7, rock);
  col += albedo * vec3(0.30, 0.34, 0.16) * 0.12 * (1.0 - N.y) * ao;
  // Grass glows a little when the sun is behind it.
  float back = pow(max(dot(V, uSun), 0.0), 4.0);
  col += albedo * vec3(0.5, 0.9, 0.4) * back * 0.25 * vShadow * (1.0 - rock) * (1.0 - vMat.y) * SUNNY;

  // Waterfall plunging straight down the cliff into the sea, with spray at
  // the foot. Streaks scroll downward over time.
  float fallAcross = (vPos.x - FALL_X) / 9.0;
  float fall = exp(-fallAcross * fallAcross) * smoothstep(0.15, 0.5, rock) * smoothstep(2.0, 8.0, vPos.y);
  if (fall > 0.01) {
    float flowN = vnoise(vec2(vPos.x * 0.7, (vPos.y + uTime * 16.0) * 0.05)) * 0.6
                + vnoise(vec2(vPos.x * 1.9, (vPos.y + uTime * 22.0) * 0.14)) * 0.4;
    float water = fall * smoothstep(0.2, 0.65, flowN + 0.2);
    col = mix(col, SKY_LIGHT * vec3(1.05, 1.08, 1.12), water * 0.92);
  }
  float sprayAcross = (vPos.x - FALL_X) / 32.0;
  col = mix(col, SKY_LIGHT * 1.05, exp(-sprayAcross * sprayAcross) * (1.0 - smoothstep(0.0, 45.0, vPos.y)) * 0.45);

  outColor = encode(haze(col, uCam, V, dist));
}`;

// -------------------------------------------------------------------- sea ---

export const seaVS = VS_HEADER + /* glsl */ `
layout(location = 0) in vec2 aXZ;
out vec3 vPos;
void main() {
  vPos = vec3(aXZ.x, 0.0, aXZ.y);
  gl_Position = logDepth(uViewProj * vec4(vPos, 1.0));
}`;

export const seaFS = FS_HEADER + /* glsl */ `
in vec3 vPos;
uniform sampler2D uShore;
uniform vec3 uShoreBounds; // min x, min z, size

float waves(vec2 p) {
  float t = uTime;
  return vnoise(p * 0.08 + vec2(t * 0.30, t * 0.12)) * 0.6
       + vnoise(p * 0.21 - vec2(t * 0.22, -t * 0.35)) * 0.3
       + vnoise(p * 0.55 + vec2(t * 0.6, t * 0.4)) * 0.12;
}

void main() {
  vec3 toP = vPos - uCam;
  float dist = length(toP);
  vec3 V = toP / dist;

  float e = 0.25;
  float detail = 1.0 - smoothstep(300.0, 4000.0, dist);
  float w0 = waves(vPos.xz);
  vec3 N = normalize(vec3(-(waves(vPos.xz + vec2(e, 0)) - w0) / e * 0.9 * detail,
                          1.0,
                          -(waves(vPos.xz + vec2(0, e)) - w0) / e * 0.9 * detail));

  vec2 uv = (vPos.xz - uShoreBounds.xy) / uShoreBounds.z;
  float ground = texture(uShore, uv).r * 80.0 - 40.0;
  float depth = max(-ground, 0.0);

  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, -V), 0.0), 5.0);
  vec3 R = reflect(V, N);
  R.y = abs(R.y);
  vec3 refl = addClouds(skyColor(R), R);
  // Under cloud the sea reads dark slate rather than mirroring the bright sky.
  refl *= mix(1.0, 0.4, uOvercast);

  vec3 water = mix(vec3(0.04, 0.26, 0.25), vec3(0.008, 0.05, 0.085), smoothstep(0.0, 22.0, depth));
  water = mix(water, mix(vec3(0.05, 0.10, 0.10), vec3(0.018, 0.032, 0.042), smoothstep(0.0, 18.0, depth)), uOvercast);
  water *= mix(vec3(0.38, 0.50, 0.70) * 0.9, vec3(0.60, 0.65, 0.70), uOvercast) + SUN_COLOR * 0.18 * max(uSun.y, 0.0);
  vec3 col = mix(water, refl, fres);
  col += SUN_COLOR * pow(max(dot(R, uSun), 0.0), 350.0) * 6.0 * SUNNY;

  // Surf breaking along the foot of the cliffs: a bright band at the shore,
  // and lines of foam further out that roll in over time.
  float nearShore = smoothstep(-0.5, 0.5, ground + 30.0);
  float surf = (1.0 - smoothstep(0.0, 6.0, depth)) * nearShore;
  float foam = surf * smoothstep(0.3, 0.7, vnoise(vPos.xz * 0.35 + uTime * 0.4) * 0.6
                                         + 0.4 * (0.5 + 0.5 * sin(depth * 2.5 - uTime * 1.6)));
  float lines = (1.0 - smoothstep(4.0, 16.0, depth)) * nearShore
              * smoothstep(0.75, 0.95, 0.5 + 0.5 * sin(depth * 0.9 - uTime * 0.8 + vnoise(vPos.xz * 0.02) * 6.0))
              * smoothstep(0.35, 0.6, vnoise(vPos.xz * 0.08 + uTime * 0.1));
  col = mix(col, vec3(0.85, 0.90, 0.92) * mix(1.0, 0.85, uOvercast), clamp(foam * 0.9 + lines * 0.6, 0.0, 1.0));

  outColor = encode(haze(col, uCam, V, dist));
}`;

// ------------------------------------------------------------------ grass ---

export const grassVS = VS_HEADER + /* glsl */ `
layout(location = 0) in vec2 aBlade;    // x: side (-1..1), y: 0 at root .. 1 at tip
layout(location = 1) in vec3 aRoot;     // per instance
layout(location = 2) in vec4 aParams;   // height, facing angle, lean, colour variation
layout(location = 3) in float aHeather;
layout(location = 4) in vec2 aGround;   // ground normal x, z
out vec3 vPos;
out vec3 vNormal;
out vec3 vGround;
out float vT;
out float vVar;
out float vHeather;
void main() {
  float d = length(aRoot.xz - uCam.xz);
  float h = aParams.x * (1.0 - smoothstep(16.0, 42.0, d));
  float t = aBlade.y;
  vec2 face = vec2(cos(aParams.y), sin(aParams.y));
  vec3 side = vec3(face.y, 0.0, -face.x);

  // Wind: a steady breeze plus gusts rolling across the hill.
  float gust = vnoise(aRoot.xz * 0.06 + vec2(uTime * 0.55, uTime * 0.2));
  float sway = sin(uTime * 2.1 + aRoot.x * 0.35 + aRoot.z * 0.21) * 0.12;
  vec2 wind = normalize(vec2(-0.55, 0.85)) * (0.15 + 0.65 * gust + sway);
  vec2 lean = face * (aParams.z - 0.3) * 0.5 + wind;
  float bend = t * t;

  float width = 0.022 * (1.0 - t * 0.8) * (0.75 + 0.5 * aParams.w);
  vec3 p = aRoot + side * aBlade.x * width;
  p.y += t * h * (1.0 - 0.25 * bend * length(lean));
  p.xz += lean * bend * h * 0.7;

  vPos = p;
  vNormal = normalize(vec3(face.x, 0.6, face.y) + vec3(lean.x, 0.0, lean.y) * 0.4);
  vGround = vec3(aGround.x, sqrt(max(1.0 - dot(aGround, aGround), 0.0)), aGround.y);
  vT = t;
  vVar = aParams.w;
  vHeather = aHeather;
  gl_Position = logDepth(uViewProj * vec4(p, 1.0));
}`;

export const grassFS = FS_HEADER + /* glsl */ `
in vec3 vPos;
in vec3 vNormal;
in vec3 vGround;
in float vT;
in float vVar;
in float vHeather;
void main() {
  vec3 toP = vPos - uCam;
  float dist = length(toP);
  vec3 V = toP / dist;
  vec3 N = normalize(vNormal);
  if (dot(N, V) > 0.0) N = -N; // blades are two-sided

  vec3 base = mix(vec3(0.018, 0.062, 0.022), vec3(0.042, 0.155, 0.038), vVar);
  vec3 tip = mix(vec3(0.075, 0.215, 0.050), vec3(0.150, 0.245, 0.060), vVar * vVar * vVar);
  vec3 albedo = mix(base, tip, vT);
  albedo = mix(albedo, mix(vec3(0.20, 0.07, 0.17), vec3(0.32, 0.12, 0.28), vT), vHeather * 0.35);

  float ao = mix(0.35, 1.0, vT);
  float ndl = mix(max(dot(vGround, uSun), 0.0), max(dot(N, uSun), 0.0) * 0.6 + 0.2, 0.35);
  vec3 col = albedo * SUN_COLOR * ndl * ao;
  col += albedo * SKY_LIGHT * ao;
  // Light shining through the blade when it's between us and the sun.
  float trans = pow(max(dot(V, uSun), 0.0), 3.0);
  col += albedo * vec3(0.8, 1.0, 0.3) * trans * 0.9 * vT * SUNNY;

  outColor = encode(haze(col, uCam, V, dist));
}`;

// ---------------------------------------------------------------- seagulls ---
// A few gulls circling over the cove. One tiny mesh (8 triangles) drawn once
// per gull; everything about each gull (where it circles, how high, how fast,
// when it flaps) comes from a hash of its instance number, and the flight,
// banking and wingbeat are computed here, so there's no per-frame CPU work.
//
// Mesh vertices (aV): x = across the wings (-1 left .. 1 right, x0.72 m),
// y = along the body (+ forward), z = 0 body/wing root, 1 elbow, 2 wingtip.
export const gullVS = VS_HEADER + /* glsl */ `
layout(location = 0) in vec3 aV;
uniform float uGullHeading; // the camera's central view direction (yaw, radians)
out vec3 vPos;
out float vPart;

float ghash(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }

void main() {
  float id = float(gl_InstanceID);
  float h1 = ghash(id), h2 = ghash(id + 7.1), h3 = ghash(id + 13.3);
  float h4 = ghash(id + 19.7), h5 = ghash(id + 23.9), h6 = ghash(id + 31.1);

  // Each gull circles a point out in front of the viewer, over the water.
  float bearing = uGullHeading + (h1 - 0.5) * 0.9;
  float dist = mix(35.0, 170.0, h2 * h2);
  vec3 centre = vec3(uCam.x + sin(bearing) * dist, 0.0, uCam.z - cos(bearing) * dist);
  // A little below eye level, so they show against the cove and mist.
  centre.y = max(uCam.y + mix(-14.0, 6.0, h4), 10.0);
  float radius = mix(14.0, 45.0, h3);
  float speed = mix(7.5, 10.5, h5);                 // m/s
  float turn = (h6 < 0.5 ? -1.0 : 1.0) * speed / radius;
  float a = h1 * 6.2832 + uTime * turn;

  vec3 pos = centre + vec3(cos(a), 0.0, sin(a)) * radius;
  pos.y += sin(uTime * 0.35 + id * 1.7) * 2.5;      // drift up and down on the breeze
  vec3 fwd = normalize(vec3(-sin(a), 0.0, cos(a)) * sign(turn));
  vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
  // Bank into the turn: tan(bank) = v^2 / (g r).
  float bank = atan(speed * speed / (9.81 * radius)) * sign(turn);
  vec3 up0 = cross(right, fwd);
  right = right * cos(bank) + up0 * sin(bank);
  vec3 up = cross(right, fwd);

  // Mostly gliding, with a short burst of wingbeats every 6-10 seconds.
  float cycle = mix(6.0, 10.0, h3);
  float tc = mod(uTime + h2 * cycle, cycle);
  float env = smoothstep(0.0, 0.3, tc) * (1.0 - smoothstep(1.6, 2.0, tc));
  float flap = sin(uTime * 18.0 + id) * env;

  // Gliding gulls hold their wings in a shallow M: elbows up, tips down.
  float lift = aV.z > 1.5 ? -0.03 + flap * 0.42 : aV.z > 0.5 ? 0.07 + flap * 0.16 : 0.0;
  float scale = 1.5; // a touch larger than life, so they read at a distance
  vec3 local = vec3(aV.x * 0.72, lift, aV.y) * scale;
  vec3 p = pos + right * local.x + up * local.y + fwd * local.z;

  vPos = p;
  vPart = aV.z;
  gl_Position = logDepth(uViewProj * vec4(p, 1.0));
}`;

export const gullFS = FS_HEADER + /* glsl */ `
in vec3 vPos;
in float vPart;
void main() {
  vec3 toP = vPos - uCam;
  float dist = length(toP);
  vec3 V = toP / dist;
  // Flat shading from the triangle itself, facing the viewer.
  vec3 N = normalize(cross(dFdx(vPos), dFdy(vPos)));
  if (dot(N, V) > 0.0) N = -N;

  // White body, pale grey wings, dark wingtips (like a herring gull).
  vec3 albedo = vPart < 0.5 ? vec3(0.80) : vPart < 1.6 ? vec3(0.62, 0.64, 0.66) : vec3(0.05);
  float ndl = max(dot(N, uSun), 0.0);
  vec3 col = albedo * (SUN_COLOR * ndl * 0.8 + SKY_LIGHT * 1.1);
  outColor = encode(haze(col, uCam, V, dist));
}`;

// -------------------------------------------------------------------- sky ---

// One triangle covering the screen. Used by the sky and the post passes.
export const fullscreenVS = `#version 300 es
precision highp float;
out vec2 vNdc;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  vNdc = p;
  gl_Position = vec4(p, 1.0, 1.0); // depth 1.0: only drawn where nothing else is
}`;
export const skyVS = fullscreenVS;

// How far the sky counts as (metres), for fog and mist.
const SKY_DIST = /* glsl */ `const float SKY_DIST = 30000.0;`;

export const skyFS = FS_HEADER + SKY_DIST + /* glsl */ `
in vec2 vNdc;
uniform mat4 uInvViewProj;
void main() {
  vec4 w = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 rd = normalize(w.xyz / w.w - uCam);
  vec3 col = addClouds(skyColor(rd), rd);
  outColor = encode(haze(col, uCam, rd, SKY_DIST));
}`;

// ------------------------------------------------------------------- mist ---
// Ray-marches the mist at reduced resolution, reading the distance to the
// scene from the depth buffer.
//
// Each surface was already fogged: C = col * (1 - f) + fog * f. The full
// result with mist (scattered light s, transmittance m) would be
//   mix(col * m + s, fog, f)  =  C * m + (s * (1 - f) + fog * f * (1 - m))
// so this pass outputs rgb = the bracketed term and a = m, and compositeFS
// applies them as C * a + rgb. No need to know col.

export const mistFS = FS_HEADER + SKY_DIST + /* glsl */ `
in vec2 vNdc;
uniform mat4 uInvViewProj;
uniform vec3 uFwd;       // camera forward
uniform sampler2D tDepth; // the scene's log depth (nearest filtering)

void main() {
  vec4 w = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 rd = normalize(w.xyz / w.w - uCam);
  float d = texture(tDepth, vNdc * 0.5 + 0.5).r;
  // Undo logDepth: d = log2(1 + view depth) * uLogFar.
  float t = d >= 1.0 ? SKY_DIST : (exp2(d / uLogFar) - 1.0) / max(dot(rd, uFwd), 1e-3);
  vec4 m = mist(uCam, rd, t);
  float f = fogAmount(uCam, rd, t);
  outColor = vec4(m.rgb * (1.0 - f) + fogColor(rd) * f * (1.0 - m.a), m.a);
}`;

// -------------------------------------------------------------- composite ---
// Full resolution: adds the low-resolution mist to the scene, then grades it
// (finalize) onto the canvas. The mist is upsampled using depth, so a texel
// of mist from the far sky doesn't bleed over a near cliff edge.

export const compositeFS = FS_HEADER + /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tMist;
uniform vec2 uMistRes;

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec3 col = decode(texelFetch(tColor, px, 0).rgb);
  float d0 = texelFetch(tDepth, px, 0).r;

  // The 2x2 mist texels around this pixel, weighted bilinearly and by how
  // close the depth each one was computed at is to this pixel's depth.
  vec2 lp = gl_FragCoord.xy * uMistRes / uRes - 0.5;
  vec2 base = floor(lp), fr = lp - base;
  ivec2 hi = ivec2(uMistRes) - 1;
  vec4 sum = vec4(0.0);
  float wsum = 0.0;
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      ivec2 q = clamp(ivec2(base) + ivec2(i, j), ivec2(0), hi);
      float dq = texture(tDepth, (vec2(q) + 0.5) / uMistRes).r; // what mistFS read
      vec2 b = mix(1.0 - fr, fr, vec2(i, j));
      float w = b.x * b.y * (exp(-abs(dq - d0) * 400.0) + 1e-4);
      sum += texelFetch(tMist, q, 0) * w;
      wsum += w;
    }
  }
  vec4 m = sum / wsum;
  outColor = finalize(col * m.a + m.rgb);
}`;

/** Fill in the compile-time options (see OPTIONS) in a shader's source. */
export function withDefines(source, { mistSteps = 16, hdr = true } = {}) {
  return source.replace(OPTIONS, `#define MIST_STEPS ${Math.max(1, Math.round(mistSteps))}\n#define HDR ${hdr ? 1 : 0}\n`);
}
