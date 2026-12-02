//! The landscape itself: an analytic height function shaped like a Skye
//! escarpment (think the Quiraing), plus material masks.
//!
//! World units are metres. `y` is up. The viewer stands near the origin and
//! looks toward `-z`; inside these functions `d = -z` is "distance ahead".

use crate::noise::{fbm, ridged};

/// How much small-scale detail to evaluate. `Coarse` is used for shadow rays
/// and ambient occlusion, where tiny bumps don't matter and speed does.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Lod {
    Coarse,
    Full,
}

pub struct Sample {
    /// Height above sea level.
    pub h: f32,
    /// 0..1, how much this point is part of a cliff face (bare rock).
    pub cliff: f32,
}

#[inline]
pub fn smoothstep(e0: f32, e1: f32, x: f32) -> f32 {
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Smooth maximum: like `max` but with a rounded join of width `k`.
#[inline]
fn smax(a: f32, b: f32, k: f32) -> f32 {
    let h = (0.5 + 0.5 * (a - b) / k).clamp(0.0, 1.0);
    b + (a - b) * h + k * h * (1.0 - h)
}

#[inline]
fn softplus(x: f32, s: f32) -> f32 {
    let v = x / s;
    if v > 20.0 {
        x
    } else {
        s * (1.0 + v.exp()).ln()
    }
}

/// The Quiraing-style rock pinnacle in front of the escarpment. Switched off
/// so the escarpment reads as one clean plateau cliff; set to `true` to bring
/// it back.
const PINNACLE: bool = false;
// The pinnacle is a fin of rock running from its tip (nearest the viewer)
// back to where it joins the escarpment.
const FIN_TIP: (f32, f32) = (90.0, 1000.0);
/// How far out the open coastline runs (bigger = further away, to the right).
const COAST: f32 = 2500.0;
/// The bay: centre (x, d) and radii (x, d), in metres.
/// It reaches into the plateau, so the plateau ends in a sheer wall straight
/// into the sea.
const BAY: (f32, f32, f32, f32) = (1700.0, 1250.0, 1600.0, 500.0);
const FIN_BASE: (f32, f32) = (-130.0, 1500.0);

pub fn height(x: f32, z: f32, lod: Lod) -> Sample {
    let d = -z;

    // Warp the coordinates a little so nothing looks ruler-straight. The warp
    // is pinned to zero at the viewer so the hilltop stays where they stand.
    let wx = x + 140.0 * (fbm(x * 0.0007, d * 0.0007, 3, 11) - fbm(0.0, 0.0, 3, 11));
    let wd = d + 140.0 * (fbm(x * 0.0007 + 5.2, d * 0.0007 + 1.3, 3, 12) - fbm(5.2, 1.3, 3, 12));

    // --- 1. The viewer stands right at the edge of a flat hilltop. In front,
    // the hillside falls away into a valley. The slope is concave (steep at
    // the top, flattening out), so the whole hillside is visible instead of
    // hiding behind its own brow.
    let mut h = 115.0 + 190.0 * (-wd.max(0.0) / 400.0).exp();
    // A big grassy shoulder rising on the left of the foreground.
    h += 95.0 * smoothstep(-60.0, -750.0, wx) * (1.0 - smoothstep(100.0, 1200.0, wd));
    // Broad, rounded swells: big smooth hills with soft hollows between, the
    // way Scottish hill ground rolls. Few octaves, so no small lumpy noise.
    // Smoothed out right around the viewer so their hilltop stays level.
    let near_viewer = (-(x * x + d * d) / (260.0 * 260.0)).exp();
    let swell = 50.0 * fbm(wx * 0.0010, wd * 0.0010, 3, 3)
        + 16.0 * fbm(wx * 0.0024 + 3.1, wd * 0.0024, 2, 4);
    h += swell * (1.0 - near_viewer);

    // --- 2. The escarpment: a long talus slope up to a sheer cliff and a
    // high, flat-topped plateau (think St John's Head). It runs on to the
    // right, out over the bay and the coast.
    let esc_line = 1480.0 + 170.0 * (x * 0.0011 + 1.0).sin() + 90.0 * fbm(x * 0.0025, 0.5, 3, 21);
    let s = d - esc_line;
    let esc_fade = 1.0 - smoothstep(2400.0, 3800.0, x);
    let face_noise = 16.0 * fbm(x * 0.008, d * 0.008, 3, 31);
    let talus = 100.0 * smoothstep(-780.0, 0.0, s);
    let cliff_t = smoothstep(-14.0, 26.0, s + face_noise);
    // The top is gently rolling moorland, nearly level near the edge.
    let plateau =
        (150.0 + 30.0 * fbm(x * 0.0012, d * 0.0012, 3, 41) * smoothstep(0.0, 400.0, s)) * cliff_t;
    h += esc_fade * (talus + plateau);
    let mut cliff = esc_fade * 4.0 * cliff_t * (1.0 - cliff_t);

    // --- 3. The pinnacle fin (off by default, see PINNACLE). Steep on its
    // left (the face toward the viewer), a gentle grassy slope on its right.
    if PINNACLE {
        let (dx, dd) = (FIN_BASE.0 - FIN_TIP.0, FIN_BASE.1 - FIN_TIP.1);
        let len = (dx * dx + dd * dd).sqrt();
        let (ux, ud) = (dx / len, dd / len);
        let (rx, rd) = (x - FIN_TIP.0, d - FIN_TIP.1);
        let u = (rx * ux + rd * ud) / len; // 0 at the tip, 1 at the base
        let p = rx * ud - rd * ux; // signed distance across the fin
        let uc = u.clamp(0.0, 1.0);
        let crest = 292.0 - 48.0 * smoothstep(0.12, 0.42, uc) + 80.0 * smoothstep(0.5, 1.0, uc);
        let past_tip = (-u).max(0.0) * len;
        let past_base = (u - 1.0).max(0.0) * len;
        let side = if p < 0.0 { 3.2 * -p } else { 0.62 * p };
        let fin_noise = 14.0 * fbm(x * 0.02, d * 0.02, 3, 51);
        let fin = crest - side - 2.6 * past_tip - 0.8 * past_base + fin_noise;
        let before_fin = h;
        h = smax(h, fin, 18.0);
        let fin_w = smoothstep(-6.0, 6.0, fin - before_fin);
        let fin_steep = smoothstep(4.0, -8.0, p).max(smoothstep(0.0, 12.0, past_tip));
        cliff = cliff.max(fin_w * fin_steep);
    }

    // --- 4. Ranges of rounded hills behind: ridge after ridge, each further
    // away and a little taller, so they stack up into the mist like layers.
    // Left and centre only; to the right the land opens to the sea.
    let range_fade = 1.0 - smoothstep(-500.0, 2600.0, x);
    if range_fade > 0.0 {
        let mut ranges: f32 = 0.0;
        for (i, &(centre, width, height)) in [
            (3200.0f32, 650.0f32, 280.0f32),
            (5000.0, 900.0, 560.0),
            (7600.0, 1300.0, 920.0),
        ]
        .iter()
        .enumerate()
        {
            let seed = 61 + i as u32 * 10;
            let c = centre + 450.0 * fbm(x * 0.0004, 0.3 + i as f32, 2, seed);
            let across = (d - c) / width;
            // Rounded (bell-shaped) cross-section, summits and cols along it.
            let crest =
                height * (0.55 + 0.6 * fbm(x * 0.0008 + i as f32 * 4.1, d * 0.0003, 3, seed + 1));
            ranges = ranges.max(crest * (-across * across).exp());
        }
        h += range_fade * ranges;
    }

    // --- 5. Sea cliffs. The green hills run right up to the edge and drop
    // straight into the sea. There's open sea to the right, and a bay that
    // cuts in under the escarpment, so its cliff face (which looks toward
    // the viewer) rises straight out of the water. `k` is roughly the
    // distance out to sea (negative on land).
    let along = d * 0.78 - x * 0.22;
    let wobble = 150.0 * fbm(along * 0.0016, 2.7, 3, 131) + 35.0 * fbm(along * 0.008, 5.1, 2, 132);
    let k_open = x * 0.78 + d * 0.22 - COAST + wobble;
    let (bx, bd) = ((x - BAY.0) / BAY.2, (d - BAY.1) / BAY.3);
    let k_bay = (1.0 - (bx * bx + bd * bd).sqrt()) * BAY.3
        + 70.0 * fbm(x * 0.0022, 1.7, 3, 134) // bays and buttresses along the wall
        + 26.0 * (ridged(x * 0.010, 0.3, 3, 135) - 0.5) // ribs and gullies down the face
        + 22.0 * fbm(x * 0.006, d * 0.006, 2, 133); // ragged shoreline
    let k = k_open.max(k_bay);
    // The land tilts down a little toward the edge...
    h -= 0.06 * softplus(k + 400.0, 200.0);
    // ...then down to the water. How sheer that is depends on where you are
    // along the coast: at the bay's western end, where it meets the hillside,
    // the land runs down to the shore as a smooth grassy slope; moving east
    // it steepens into the full cliff. No hard corner where the two meet.
    // (Only the far, north-western corner of the bay; the near shore keeps
    // its cliffs.)
    let sheer = 1.0 - (1.0 - smoothstep(380.0, 1050.0, x)) * smoothstep(1250.0, 1550.0, d);
    let slope_width = 12.0 + 330.0 * (1.0 - sheer);
    let drop = smoothstep(-slope_width, 22.0, k);
    // A narrow beach of boulders at the foot of the cliff...
    let beach = 1.8 + 1.4 * fbm(x * 0.05, d * 0.05, 2, 136);
    h += (beach - h) * drop;
    // ...then shallow water that deepens offshore.
    let offshore = smoothstep(30.0, 60.0, k);
    let sea_floor = -4.0 - 0.07 * (k - 40.0).max(0.0);
    h += (sea_floor - h) * offshore;
    cliff = cliff.max(sheer * smoothstep(-16.0, -4.0, k) * (1.0 - smoothstep(24.0, 34.0, k)));

    // --- 6. Small-scale relief: gentle, so slopes stay smooth and rolling.
    h += 2.5 * fbm(x * 0.008, d * 0.008, 2, 71);
    if lod == Lod::Full {
        // Tussocks and hummocks on the grass.
        h += 0.9 * fbm(x * 0.08, d * 0.08, 3, 81);
        // Broken, blocky rock on cliff faces.
        h += cliff * 3.0 * (ridged(x * 0.03, d * 0.03, 4, 91) - 0.45);
    }

    Sample {
        h,
        cliff: cliff.clamp(0.0, 1.0),
    }
}

/// Patches of heather (purple) and bracken (rust-brown) on the grass.
pub fn vegetation(x: f32, z: f32, h: f32) -> (f32, f32) {
    let d = -z;
    let heather = smoothstep(0.16, 0.42, fbm(x * 0.008, d * 0.008, 4, 101));
    let bracken = smoothstep(0.24, 0.46, fbm(x * 0.0045 + 7.0, d * 0.0045, 4, 111))
        * smoothstep(290.0, 140.0, h)
        * (1.0 - heather);
    (heather, bracken)
}
