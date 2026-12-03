//! `cargo run -p publisher -- <content dir> <output dir> --base-url <url>`
//!
//! Builds the blog's Markdown posts into the files served from the content
//! bucket. See lib.rs for the formats.

use std::path::PathBuf;
use std::process::ExitCode;

const USAGE: &str = "usage: publisher <content dir> <output dir> --base-url <url where the output is served> [--include-drafts]";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut positional = Vec::new();
    let mut base_url = None;
    let mut include_drafts = false;
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--base-url" => base_url = iter.next().cloned(),
            // Local previews only; the publish workflow never passes this.
            "--include-drafts" => include_drafts = true,
            "-h" | "--help" => {
                println!("{USAGE}");
                return ExitCode::SUCCESS;
            }
            _ => positional.push(PathBuf::from(arg)),
        }
    }
    let ([content, out], Some(base_url)) = (positional.as_slice(), base_url) else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };

    match publisher::build(content, out, &base_url, include_drafts) {
        Ok(r) => {
            println!(
                "Published {} post(s) in {} subject(s) to {} ({} draft(s) skipped, {} asset file(s)).",
                r.posts,
                r.subjects,
                out.display(),
                r.drafts,
                r.assets
            );
            ExitCode::SUCCESS
        }
        Err(errors) => {
            eprintln!("The blog has {} problem(s):", errors.len());
            for e in errors {
                eprintln!("  - {e}");
            }
            ExitCode::FAILURE
        }
    }
}
