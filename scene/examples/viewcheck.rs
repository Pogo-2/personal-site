//! Heights around and behind the viewer, and the skyline elevation angle per
//! direction (higher = taller on screen). Quick sanity check after edits.
use scene::terrain::{Lod, height};
fn main() {
    let eye = height(0.0, 0.0, Lod::Full).h + 1.7;
    println!("eye {eye:.0} m");
    for d in [100.0f32, 0.0, -50.0, -150.0, -300.0] {
        print!("d={d:>5}: ");
        for x in [-200.0f32, -100.0, 0.0, 100.0, 200.0] {
            print!("{:>5.0}", height(x, -d, Lod::Full).h);
        }
        println!();
    }
    println!("skyline elevation (deg) and distance of the highest point, by bearing:");
    for deg in (-50..=80).step_by(10) {
        let a = (deg as f32).to_radians();
        let (mut best, mut at) = (f32::NEG_INFINITY, 0.0);
        let mut r = 20.0;
        while r < 12000.0 {
            let e = ((height(a.sin() * r, -a.cos() * r, Lod::Coarse).h.max(0.0) - eye) / r)
                .atan()
                .to_degrees();
            if e > best {
                best = e;
                at = r;
            }
            r *= 1.03;
        }
        println!("{deg:>4}: {best:>5.1} deg at {at:>5.0} m");
    }
}
