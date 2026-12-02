//! ASCII top-down map. Camera at 'C', looking up the page (-z). '~' is sea.
use scene::terrain::{Lod, height};
fn main() {
    let ramp = [' ', '.', ':', '-', '=', '+', '*', '#', '%', '@'];
    for j in 0..32 {
        let d = 4400.0 - j as f32 * 150.0;
        let mut line = String::new();
        for i in 0..72 {
            let x = -2600.0 + i as f32 * 80.0;
            if (x.abs() < 40.0) && (d.abs() < 75.0) {
                line.push('C');
                continue;
            }
            let h = height(x, -d, Lod::Coarse).h;
            line.push(if h < 0.0 {
                '~'
            } else {
                ramp[((h / 50.0) as usize).min(9)]
            });
        }
        println!("{d:>6.0} {line}");
    }
}
