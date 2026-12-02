//! Procedural Scottish clifftop scene, compiled to WebAssembly.
//!
//! The CPU-heavy work happens here: evaluating the terrain, ray-marching sun
//! shadows, computing normals and scattering grass. JavaScript then uploads the
//! resulting buffers to WebGL and does the shading.
//!
//! The interface is plain `extern "C"` functions (no wasm-bindgen), so the
//! build needs nothing but `cargo`. Buffers are returned as pointers into wasm
//! memory, and JavaScript reads them with typed-array views.
//!
//! Typical call order from JavaScript:
//! 1. `scene_init(cols, rows, angle_min, angle_max)`
//! 2. `scene_build_rows(start, end)` repeatedly, until all rows are done
//!    (it's chunked so the page can show a progress bar)
//! 3. `scene_finish()`
//! 4. Read `scene_vertices_ptr/len`, `scene_indices_ptr/len`, etc.

pub mod noise;
pub mod terrain;

use std::sync::Mutex;

use terrain::{Lod, height, smoothstep, vegetation};

/// Floats per terrain vertex:
/// position (3), normal (3), cliff, heather, bracken, ambient occlusion, sun shadow.
pub const VERTEX_FLOATS: usize = 11;
/// Bytes per terrain vertex in the compact GPU format built by `scene_finish`:
/// * 0..12  position, 3 x f32
/// * 12..20 normal x, y, z and sun shadow, 4 x i16 (normalized, -1..1)
/// * 20..24 cliff, heather, bracken, ambient occlusion, 4 x u8 (normalized, 0..1)
pub const PACKED_VERTEX_BYTES: usize = 24;
/// Floats per grass blade: position (3), height, facing angle, lean, colour
/// variation, heather, ground normal x and z.
pub const GRASS_FLOATS: usize = 10;

/// Direction *toward* the sun: low in the sky, ahead and to the right.
pub const SUN_DIR: [f32; 3] = {
    // azimuth 36 deg right of forward, elevation 13 deg
    let (sa, ca) = (0.587_785, 0.809_017);
    let (se, ce) = (0.224_951, 0.974_370);
    [sa * ce, se, -ca * ce]
};

const EYE_HEIGHT: f32 = 1.7;
const NEAR_RADIUS: f32 = 0.4;
const FAR_RADIUS: f32 = 14_000.0;

struct Scene {
    cols: usize,
    rows: usize,
    /// The wedge of directions the grid covers, in radians from straight
    /// ahead (positive is to the right).
    angles: (f32, f32),
    camera: [f32; 3],
    vertices: Vec<f32>,
    /// `vertices` in the compact format uploaded to the GPU.
    packed: Vec<u8>,
    indices: Vec<u32>,
    grass: Vec<f32>,
    shore: Vec<u8>,
}

static SCENE: Mutex<Option<Scene>> = Mutex::new(None);

fn with_scene<R>(f: impl FnOnce(&mut Scene) -> R) -> R {
    let mut guard = SCENE.lock().unwrap();
    f(guard.as_mut().expect("scene_init must be called first"))
}

/// Where on the ground the vertex at grid (col, row) sits.
///
/// The mesh is a polar grid centred on the viewer, covering only the wedge of
/// directions the camera can ever see. It's dense close up and coarse far
/// away, so detail lands where it's visible.
fn grid_xz(s: &Scene, col: usize, row: usize) -> (f32, f32) {
    let (camera, cols, rows) = (s.camera, s.cols, s.rows);
    let a = s.angles.0 + (s.angles.1 - s.angles.0) * col as f32 / (cols - 1) as f32;
    let t = row as f32 / (rows - 1) as f32;
    let r = NEAR_RADIUS + (FAR_RADIUS - NEAR_RADIUS) * t.powf(2.4);
    (camera[0] + r * a.sin(), camera[2] - r * a.cos())
}

/// Soft shadow toward the sun, 0 (fully shadowed) to 1 (fully lit).
fn sun_shadow(x: f32, y: f32, z: f32) -> f32 {
    let [sx, sy, sz] = SUN_DIR;
    let mut res: f32 = 1.0;
    let mut t = 2.0;
    for _ in 0..72 {
        let (qx, qy, qz) = (x + sx * t, y + sy * t, z + sz * t);
        if qy > 900.0 || t > 6000.0 {
            break;
        }
        let dh = qy - height(qx, qz, Lod::Coarse).h;
        res = res.min(10.0 * dh / t);
        if res < 0.0 {
            return 0.0;
        }
        t += (dh * 0.4).max(1.5 + t * 0.03);
    }
    smoothstep(0.0, 1.0, res)
}

/// Cheap ambient occlusion: hollows are darker, ridges brighter.
fn ambient_occlusion(x: f32, z: f32, h: f32) -> f32 {
    let r = 14.0;
    let avg = (height(x + r, z, Lod::Coarse).h
        + height(x - r, z, Lod::Coarse).h
        + height(x, z + r, Lod::Coarse).h
        + height(x, z - r, Lod::Coarse).h)
        * 0.25;
    (1.0 + (h - avg) * 0.05).clamp(0.45, 1.0)
}

/// Set up an empty scene with a `cols` x `rows` terrain grid covering the
/// directions `angle_min..angle_max` (radians from straight ahead, positive to
/// the right). Returns the number of rows, for driving `scene_build_rows`.
#[unsafe(no_mangle)]
pub extern "C" fn scene_init(cols: u32, rows: u32, angle_min: f32, angle_max: f32) -> u32 {
    let (cols, rows) = (cols.max(2) as usize, rows.max(2) as usize);
    let ground = height(0.0, 0.0, Lod::Full).h;
    let camera = [0.0, ground + EYE_HEIGHT, 0.0];
    *SCENE.lock().unwrap() = Some(Scene {
        cols,
        rows,
        angles: (angle_min, angle_max),
        camera,
        vertices: vec![0.0; cols * rows * VERTEX_FLOATS],
        packed: Vec::new(),
        indices: Vec::new(),
        grass: Vec::new(),
        shore: Vec::new(),
    });
    rows as u32
}

/// Compute positions, materials and shadows for rows `start..end`.
///
/// Shadows and ambient occlusion are the expensive part, and they vary
/// smoothly, so they are only computed on every other row and column.
/// `scene_finish` fills in the rest by interpolation. Rows may be built in any
/// order, or by several wasm instances (e.g. Web Workers) and copied together
/// into one instance's vertex buffer before `scene_finish`.
#[unsafe(no_mangle)]
pub extern "C" fn scene_build_rows(start: u32, end: u32) {
    with_scene(|s| {
        let end = (end as usize).min(s.rows);
        for row in start as usize..end {
            for col in 0..s.cols {
                let (x, z) = grid_xz(s, col, row);
                let sample = height(x, z, Lod::Full);
                let (heather, bracken) = vegetation(x, z, sample.h);
                let dist = (x - s.camera[0]).hypot(z - s.camera[2]);
                let (shadow, ao) = if row % 2 == 0 && col % 2 == 0 {
                    // Shadows beyond ~9 km are lost in the haze anyway.
                    let shadow = if dist < 9000.0 {
                        sun_shadow(x, sample.h + 0.6, z)
                    } else {
                        1.0
                    };
                    (shadow, ambient_occlusion(x, z, sample.h))
                } else {
                    (-1.0, -1.0) // filled in by scene_finish
                };

                let v = &mut s.vertices[(row * s.cols + col) * VERTEX_FLOATS..][..VERTEX_FLOATS];
                v[0] = x;
                v[1] = sample.h;
                v[2] = z;
                // v[3..6] = normal, filled in by scene_finish
                v[6] = sample.cliff;
                v[7] = heather;
                v[8] = bracken;
                v[9] = ao;
                v[10] = shadow;
            }
        }
    });
}

/// Fill in the skipped shadow/AO values, compute normals from neighbouring
/// vertices and build the triangle indices.
#[unsafe(no_mangle)]
pub extern "C" fn scene_finish() {
    with_scene(|s| {
        let (cols, rows) = (s.cols, s.rows);

        // Shadow (index 10) and AO (index 9) were computed on even rows and
        // columns only. Interpolate odd columns, then odd rows.
        for attr in [9, 10] {
            let at = |c: usize, r: usize| (r * cols + c) * VERTEX_FLOATS + attr;
            for r in (0..rows).step_by(2) {
                for c in (1..cols).step_by(2) {
                    let left = s.vertices[at(c - 1, r)];
                    let right = if c + 1 < cols {
                        s.vertices[at(c + 1, r)]
                    } else {
                        left
                    };
                    s.vertices[at(c, r)] = 0.5 * (left + right);
                }
            }
            for r in (1..rows).step_by(2) {
                for c in 0..cols {
                    let up = s.vertices[at(c, r - 1)];
                    let down = if r + 1 < rows {
                        s.vertices[at(c, r + 1)]
                    } else {
                        up
                    };
                    s.vertices[at(c, r)] = 0.5 * (up + down);
                }
            }
        }

        let pos = |v: &[f32], c: usize, r: usize| {
            let i = (r * cols + c) * VERTEX_FLOATS;
            [v[i], v[i + 1], v[i + 2]]
        };
        let mut normals = vec![0.0f32; cols * rows * 3];
        for r in 0..rows {
            for c in 0..cols {
                let a = pos(&s.vertices, c.saturating_sub(1), r);
                let b = pos(&s.vertices, (c + 1).min(cols - 1), r);
                let e = pos(&s.vertices, c, r.saturating_sub(1));
                let f = pos(&s.vertices, c, (r + 1).min(rows - 1));
                let t1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
                let t2 = [f[0] - e[0], f[1] - e[1], f[2] - e[2]];
                let mut n = [
                    t1[1] * t2[2] - t1[2] * t2[1],
                    t1[2] * t2[0] - t1[0] * t2[2],
                    t1[0] * t2[1] - t1[1] * t2[0],
                ];
                if n[1] < 0.0 {
                    n = [-n[0], -n[1], -n[2]];
                }
                let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-12);
                let o = (r * cols + c) * 3;
                normals[o] = n[0] / l;
                normals[o + 1] = n[1] / l;
                normals[o + 2] = n[2] / l;
            }
        }
        for i in 0..cols * rows {
            s.vertices[i * VERTEX_FLOATS + 3..i * VERTEX_FLOATS + 6]
                .copy_from_slice(&normals[i * 3..i * 3 + 3]);
        }

        s.packed = pack_vertices(&s.vertices);

        s.indices = Vec::with_capacity((cols - 1) * (rows - 1) * 6);
        for r in 0..rows - 1 {
            for c in 0..cols - 1 {
                let i0 = (r * cols + c) as u32;
                let i1 = i0 + 1;
                let i2 = i0 + cols as u32;
                let i3 = i2 + 1;
                s.indices.extend_from_slice(&[i0, i2, i1, i1, i2, i3]);
            }
        }
    });
}

/// Convert full-precision vertices to the compact GPU format (see
/// `PACKED_VERTEX_BYTES`). Little-endian, as WebGL reads it.
fn pack_vertices(vertices: &[f32]) -> Vec<u8> {
    let snorm = |v: f32| ((v.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes();
    let unorm = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    let mut out = Vec::with_capacity(vertices.len() / VERTEX_FLOATS * PACKED_VERTEX_BYTES);
    for v in vertices.as_chunks::<VERTEX_FLOATS>().0 {
        for &p in &v[0..3] {
            out.extend_from_slice(&p.to_le_bytes());
        }
        for &n in &[v[3], v[4], v[5], v[10]] {
            out.extend_from_slice(&snorm(n));
        }
        out.extend_from_slice(&[unorm(v[6]), unorm(v[7]), unorm(v[8]), unorm(v[9])]);
    }
    out
}

/// Scatter `count` grass blades on the grass close to the viewer, within the
/// same wedge of directions as the terrain grid.
/// Returns the number of blades actually placed.
#[unsafe(no_mangle)]
pub extern "C" fn scene_scatter_grass(count: u32, seed: u32) -> u32 {
    with_scene(|s| {
        let mut rng = Rng(seed.max(1));
        s.grass = Vec::with_capacity(count as usize * GRASS_FLOATS);
        let mut placed = 0;
        let mut attempts = 0;
        while placed < count && attempts < count * 4 {
            attempts += 1;
            // Uniform density by area. Blades closer than ~2 m are below the
            // bottom of the view, so none are placed there.
            let r = (4.0 + (42.0f32.powi(2) - 4.0) * rng.next()).sqrt();
            let a = s.angles.0 + (s.angles.1 - s.angles.0) * rng.next();
            let x = s.camera[0] + r * a.sin();
            let z = s.camera[2] - r * a.cos();
            let sample = height(x, z, Lod::Full);
            if sample.cliff > 0.3 || sample.h < 1.0 {
                continue;
            }
            let (heather, bracken) = vegetation(x, z, sample.h);
            let tall = 1.0 + bracken * 0.6 - heather * 0.45;
            // Ground normal, so blades can be lit like the slope they grow on.
            let e = 0.6;
            let gx = (height(x + e, z, Lod::Full).h - height(x - e, z, Lod::Full).h) / (2.0 * e);
            let gz = (height(x, z + e, Lod::Full).h - height(x, z - e, Lod::Full).h) / (2.0 * e);
            let inv = 1.0 / (gx * gx + gz * gz + 1.0).sqrt();
            s.grass.extend_from_slice(&[
                x,
                sample.h - 0.03,
                z,
                (0.30 + 0.50 * rng.next() * rng.next()) * tall,
                rng.next() * std::f32::consts::TAU,
                rng.next(),
                rng.next(),
                heather,
                -gx * inv,
                -gz * inv,
            ]);
            placed += 1;
        }
        placed
    })
}

/// Top-down map of the land around the coast, used by the sea shader for
/// shallow-water colour and surf. `res` x `res` bytes; each byte is
/// `clamp((h + 40) / 80)` over the area described by `scene_shore_bounds`.
#[unsafe(no_mangle)]
pub extern "C" fn scene_build_shore(res: u32) {
    with_scene(|s| {
        let res = res.max(2) as usize;
        let [x0, z0, size] = SHORE_BOUNDS;
        s.shore = vec![0; res * res];
        for j in 0..res {
            for i in 0..res {
                let x = x0 + size * (i as f32 + 0.5) / res as f32;
                let z = z0 + size * (j as f32 + 0.5) / res as f32;
                let h = height(x, z, Lod::Coarse).h;
                s.shore[j * res + i] = (((h + 40.0) / 80.0).clamp(0.0, 1.0) * 255.0) as u8;
            }
        }
    });
}

/// min x, min z, size (metres) of the square covered by the shore map.
const SHORE_BOUNDS: [f32; 3] = [-1000.0, -7000.0, 8000.0];

// --- Accessors for JavaScript -------------------------------------------------

#[unsafe(no_mangle)]
pub extern "C" fn scene_vertices_ptr() -> *const f32 {
    with_scene(|s| s.vertices.as_ptr())
}
#[unsafe(no_mangle)]
pub extern "C" fn scene_vertices_len() -> u32 {
    with_scene(|s| s.vertices.len() as u32)
}
/// The vertices in the compact GPU format, valid after `scene_finish`.
#[unsafe(no_mangle)]
pub extern "C" fn scene_packed_ptr() -> *const u8 {
    with_scene(|s| s.packed.as_ptr())
}
#[unsafe(no_mangle)]
pub extern "C" fn scene_packed_len() -> u32 {
    with_scene(|s| s.packed.len() as u32)
}
#[unsafe(no_mangle)]
pub extern "C" fn scene_indices_ptr() -> *const u32 {
    with_scene(|s| s.indices.as_ptr())
}
#[unsafe(no_mangle)]
pub extern "C" fn scene_indices_len() -> u32 {
    with_scene(|s| s.indices.len() as u32)
}
#[unsafe(no_mangle)]
pub extern "C" fn scene_grass_ptr() -> *const f32 {
    with_scene(|s| s.grass.as_ptr())
}
#[unsafe(no_mangle)]
pub extern "C" fn scene_grass_len() -> u32 {
    with_scene(|s| s.grass.len() as u32)
}
#[unsafe(no_mangle)]
pub extern "C" fn scene_shore_ptr() -> *const u8 {
    with_scene(|s| s.shore.as_ptr())
}
#[unsafe(no_mangle)]
pub extern "C" fn scene_shore_bound(i: u32) -> f32 {
    SHORE_BOUNDS[i as usize % 3]
}
#[unsafe(no_mangle)]
pub extern "C" fn scene_camera(i: u32) -> f32 {
    with_scene(|s| s.camera[i as usize % 3])
}
#[unsafe(no_mangle)]
pub extern "C" fn scene_sun(i: u32) -> f32 {
    SUN_DIR[i as usize % 3]
}
/// Terrain height at any point, for JavaScript (e.g. keeping the camera above ground).
#[unsafe(no_mangle)]
pub extern "C" fn scene_height(x: f32, z: f32) -> f32 {
    height(x, z, Lod::Full).h
}

/// Tiny deterministic random number generator (xorshift).
struct Rng(u32);
impl Rng {
    fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        (self.0 >> 8) as f32 / (1u32 << 24) as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_a_small_scene() {
        let rows = scene_init(32, 24, -1.0, 1.0);
        scene_build_rows(0, rows);
        scene_finish();
        assert_eq!(scene_vertices_len() as usize, 32 * 24 * VERTEX_FLOATS);
        assert_eq!(scene_indices_len() as usize, 31 * 23 * 6);
        let placed = scene_scatter_grass(100, 7);
        assert!(placed > 50, "placed {placed}");
        with_scene(|s| {
            assert!(s.vertices.iter().all(|v| v.is_finite()));
            // Every shadow/AO placeholder was filled in.
            assert!(
                s.vertices
                    .chunks(VERTEX_FLOATS)
                    .all(|v| v[9] >= 0.0 && v[10] >= 0.0)
            );
            assert!(s.camera[1] > 200.0, "camera height {}", s.camera[1]);

            // The packed copy decodes back to (nearly) the same values.
            assert_eq!(s.packed.len(), 32 * 24 * PACKED_VERTEX_BYTES);
            for (v, p) in s
                .vertices
                .chunks(VERTEX_FLOATS)
                .zip(s.packed.chunks(PACKED_VERTEX_BYTES))
            {
                let f = |i: usize| f32::from_le_bytes(p[i..i + 4].try_into().unwrap());
                let sn = |i: usize| i16::from_le_bytes([p[i], p[i + 1]]) as f32 / 32767.0;
                let un = |i: usize| p[i] as f32 / 255.0;
                assert_eq!([f(0), f(4), f(8)], [v[0], v[1], v[2]]);
                for (got, want) in [sn(12), sn(14), sn(16), sn(18)]
                    .iter()
                    .zip([v[3], v[4], v[5], v[10]])
                {
                    assert!((got - want).abs() < 1e-4, "{got} vs {want}");
                }
                for (got, want) in [un(20), un(21), un(22), un(23)].iter().zip(&v[6..10]) {
                    assert!((got - want).abs() < 0.003, "{got} vs {want}");
                }
            }
        });
    }
}
