//! For each compass direction from the viewer, is any sea visible, and how far away?
use scene::terrain::{Lod, height};
fn main() {
    let eye = height(0.0, 0.0, Lod::Full).h + 1.7;
    println!("eye {eye:.0} m");
    for deg in (-90..=180).step_by(15) {
        let a = (deg as f32).to_radians();
        let (sx, sz) = (a.sin(), -a.cos());
        let mut horizon = f32::NEG_INFINITY;
        let mut seen = None;
        let mut r = 5.0;
        while r < 9000.0 {
            let h = height(sx * r, sz * r, Lod::Coarse).h;
            let ang = (h.max(0.0) - eye) / r;
            if h < 0.0 && ang > horizon && seen.is_none() {
                seen = Some(r);
            }
            horizon = horizon.max(ang);
            r *= 1.02;
        }
        println!(
            "{deg:>4} deg: {}",
            seen.map_or("-".into(), |r| format!("sea visible from {r:.0} m"))
        );
    }
}
