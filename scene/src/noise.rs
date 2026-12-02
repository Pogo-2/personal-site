//! Small, dependency-free 2D noise functions.

#[inline]
fn hash(x: i32, y: i32, seed: u32) -> f32 {
    let mut h = (x as u32).wrapping_mul(0x8da6_b343)
        ^ (y as u32).wrapping_mul(0xd816_3841)
        ^ seed.wrapping_mul(0xcb1a_b31f);
    h ^= h >> 13;
    h = h.wrapping_mul(0x5bd1_e995);
    h ^= h >> 15;
    h as f32 * (1.0 / u32::MAX as f32)
}

/// Value noise in roughly [-1, 1] with a smooth (quintic) falloff.
#[inline]
pub fn value(x: f32, y: f32, seed: u32) -> f32 {
    let xf = x.floor();
    let yf = y.floor();
    let (xi, yi) = (xf as i32, yf as i32);
    let (fx, fy) = (x - xf, y - yf);
    let ux = fx * fx * fx * (fx * (fx * 6.0 - 15.0) + 10.0);
    let uy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0);

    let a = hash(xi, yi, seed);
    let b = hash(xi + 1, yi, seed);
    let c = hash(xi, yi + 1, seed);
    let d = hash(xi + 1, yi + 1, seed);
    let v = a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    v * 2.0 - 1.0
}

/// Fractal noise: several octaves of value noise, each rotated to hide grid
/// artifacts. Output is roughly [-1, 1].
pub fn fbm(mut x: f32, mut y: f32, octaves: u32, seed: u32) -> f32 {
    let mut sum = 0.0;
    let mut amp = 0.5;
    let mut norm = 0.0;
    for i in 0..octaves {
        sum += amp * value(x, y, seed.wrapping_add(i * 1013));
        norm += amp;
        amp *= 0.5;
        let (nx, ny) = (0.8 * x - 0.6 * y, 0.6 * x + 0.8 * y);
        x = nx * 2.03;
        y = ny * 2.03;
    }
    sum / norm
}

/// Ridged noise in [0, 1]: sharp crests, good for rock and mountain ridges.
pub fn ridged(mut x: f32, mut y: f32, octaves: u32, seed: u32) -> f32 {
    let mut sum = 0.0;
    let mut amp = 0.5;
    let mut norm = 0.0;
    let mut weight = 1.0;
    for i in 0..octaves {
        let n = 1.0 - value(x, y, seed.wrapping_add(i * 7919)).abs();
        let n = n * n * weight;
        weight = n.clamp(0.0, 1.0);
        sum += amp * n;
        norm += amp;
        amp *= 0.5;
        let (nx, ny) = (0.8 * x - 0.6 * y, 0.6 * x + 0.8 * y);
        x = nx * 2.1;
        y = ny * 2.1;
    }
    sum / norm
}
