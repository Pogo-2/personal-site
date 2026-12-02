//! Rough native timing of each generation stage: `cargo run -p scene --release --example timing`
use scene::terrain::{Lod, height};
use std::time::Instant;

fn main() {
    let n = 200_000;
    let t = Instant::now();
    let mut acc = 0.0;
    for i in 0..n {
        acc += height(i as f32 * 0.37, -(i as f32) * 0.05, Lod::Full).h;
    }
    println!(
        "full height:   {:>6.0} ns/call",
        t.elapsed().as_nanos() as f64 / n as f64
    );
    let t = Instant::now();
    for i in 0..n {
        acc += height(i as f32 * 0.37, -(i as f32) * 0.05, Lod::Coarse).h;
    }
    println!(
        "coarse height: {:>6.0} ns/call",
        t.elapsed().as_nanos() as f64 / n as f64
    );

    let t = Instant::now();
    let rows = scene::scene_init(400, 640, -0.95, 1.35);
    scene::scene_build_rows(0, rows);
    println!("build rows:    {:>6.0} ms", t.elapsed().as_millis());
    let t = Instant::now();
    scene::scene_finish();
    scene::scene_scatter_grass(80_000, 1337);
    scene::scene_build_shore(512);
    println!(
        "finish+grass+shore: {:>6.0} ms  ({acc})",
        t.elapsed().as_millis()
    );
}
