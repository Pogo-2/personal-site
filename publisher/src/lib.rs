//! Builds the blog from Markdown into static files served from S3.
//!
//! Input (`content/`):
//! ```text
//! content/
//!   subjects.toml                         site info + one [[subject]] per section
//!   <subject>/<YYYY-MM-DD-slug>.md        a post: TOML front matter + Markdown
//!   <subject>/<YYYY-MM-DD-slug>/...       optional assets (images) for that post
//! ```
//!
//! Output (uploaded to the content bucket):
//! ```text
//! index.json                              every post's metadata, newest first
//! subjects.json                           the subjects, in order, with post counts
//! subjects/<subject>/index.json           one subject's posts, newest first
//! posts/<subject>/<slug>.json             one post: metadata + rendered HTML
//! feeds/all.xml, feeds/<subject>.xml      RSS 2.0
//! assets/<subject>/<slug>/...             the post's images and files
//! ```
//!
//! Markdown is rendered here, at publish time, so the site needs no Markdown
//! library. Raw HTML in posts is escaped (shown as text), so a post can never
//! inject markup or scripts into the page.

use std::collections::HashSet;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};

use pulldown_cmark::{CowStr, Event, Options, Parser, Tag, TagEnd, html};
use serde::{Deserialize, Serialize};

/// Marks a folder as publisher output, so it's safe to clear on the next build.
const OUTPUT_MARKER: &str = ".publisher-output";
const WORDS_PER_MINUTE: usize = 200;
const SUMMARY_CHARS: usize = 220;

// ---- Input -----------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct SubjectsFile {
    site: Site,
    #[serde(default)]
    subject: Vec<Subject>,
}

/// Used for the RSS feeds.
#[derive(Debug, Clone, Deserialize)]
pub struct Site {
    pub title: String,
    /// The public site, e.g. `https://bengermany.com` (post links point here).
    pub link: String,
    #[serde(default)]
    pub description: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Subject {
    pub slug: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    /// CSS colour used as the subject's accent.
    #[serde(default = "default_color")]
    pub color: String,
    /// Sort order (lowest first).
    #[serde(default)]
    pub order: i32,
}

fn default_color() -> String {
    "#cfe7a6".into()
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct FrontMatter {
    title: String,
    date: toml::value::Datetime,
    summary: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    draft: bool,
    // Book reviews.
    book: Option<String>,
    author: Option<String>,
    rating: Option<u8>,
}

// ---- Output ----------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct BookInfo {
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rating: Option<u8>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PostMeta {
    pub subject: String,
    pub slug: String,
    pub title: String,
    /// `YYYY-MM-DD`
    pub date: String,
    pub summary: String,
    pub tags: Vec<String>,
    pub reading_minutes: usize,
    /// Only ever true in local previews built with `include_drafts`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub draft: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub book: Option<BookInfo>,
    /// Path of the full post, relative to the content base URL.
    pub path: String,
}

#[derive(Debug, Serialize)]
struct PostFile<'a> {
    #[serde(flatten)]
    meta: &'a PostMeta,
    html: &'a str,
}

#[derive(Debug, Serialize)]
struct SubjectSummary<'a> {
    #[serde(flatten)]
    subject: &'a Subject,
    count: usize,
    feed: String,
}

/// What a build produced, for the CLI to report.
#[derive(Debug, Default)]
pub struct Report {
    pub posts: usize,
    pub drafts: usize,
    pub subjects: usize,
    pub assets: usize,
}

// ---- Build -----------------------------------------------------------------

/// Build `content` into `out`. `base_url` is where `out` will be served from
/// (used for image URLs). `include_drafts` is for local previews only: drafts
/// are then included, marked `"draft": true`. All problems are collected and
/// returned together.
pub fn build(
    content: &Path,
    out: &Path,
    base_url: &str,
    include_drafts: bool,
) -> Result<Report, Vec<String>> {
    let base_url = base_url.trim_end_matches('/');
    let mut errors = Vec::new();

    let subjects_path = content.join("subjects.toml");
    let subjects_file: SubjectsFile = match fs::read_to_string(&subjects_path)
        .map_err(|e| e.to_string())
        .and_then(|s| toml::from_str(&s).map_err(|e| e.to_string()))
    {
        Ok(f) => f,
        Err(e) => return Err(vec![format!("{}: {e}", subjects_path.display())]),
    };
    let mut subjects = subjects_file.subject;
    subjects.sort_by(|a, b| a.order.cmp(&b.order).then(a.name.cmp(&b.name)));
    let site = subjects_file.site;

    let mut seen = HashSet::new();
    for s in &subjects {
        if !valid_slug(&s.slug) {
            errors.push(format!(
                "subjects.toml: subject slug {:?} must be lowercase letters, digits and hyphens",
                s.slug
            ));
        }
        if !seen.insert(s.slug.clone()) {
            errors.push(format!(
                "subjects.toml: subject {:?} is listed twice",
                s.slug
            ));
        }
    }

    let mut report = Report {
        subjects: subjects.len(),
        ..Report::default()
    };
    let mut posts: Vec<(PostMeta, String, PathBuf)> = Vec::new();
    let mut slugs = HashSet::new();

    for subject in &subjects {
        let dir = content.join(&subject.slug);
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        let mut files: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().is_some_and(|x| x == "md"))
            .collect();
        files.sort();
        for file in files {
            match read_post(&file, subject, base_url, include_drafts) {
                Ok(None) => report.drafts += 1,
                Ok(Some((meta, html))) => {
                    if !slugs.insert((meta.subject.clone(), meta.slug.clone())) {
                        errors.push(format!(
                            "{}: another post in {:?} already has the slug {:?}",
                            file.display(),
                            meta.subject,
                            meta.slug
                        ));
                        continue;
                    }
                    let assets = file.with_extension("");
                    posts.push((meta, html, assets));
                }
                Err(e) => errors.push(format!("{}: {e}", file.display())),
            }
        }
    }

    // Folders that aren't a known subject are almost certainly a typo.
    if let Ok(entries) = fs::read_dir(content) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if entry.path().is_dir() && !name.starts_with('.') && !seen.contains(&name) {
                errors.push(format!("content/{name}/: not a subject in subjects.toml (add it there, or rename the folder)"));
            }
        }
    }

    if !errors.is_empty() {
        return Err(errors);
    }

    // Newest first; ties by title for a stable order.
    posts.sort_by(|a, b| b.0.date.cmp(&a.0.date).then(a.0.title.cmp(&b.0.title)));
    report.posts = posts.len();

    write_output(out, base_url, &site, &subjects, &posts, &mut report).map_err(|e| vec![e])?;
    Ok(report)
}

fn write_output(
    out: &Path,
    base_url: &str,
    site: &Site,
    subjects: &[Subject],
    posts: &[(PostMeta, String, PathBuf)],
    report: &mut Report,
) -> Result<(), String> {
    prepare_out_dir(out)?;
    let write = |rel: &str, body: &str| -> Result<(), String> {
        let path = out.join(rel);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
        }
        fs::write(&path, body).map_err(|e| format!("{}: {e}", path.display()))
    };

    let all: Vec<&PostMeta> = posts.iter().map(|(m, _, _)| m).collect();
    write("index.json", &json(&serde_json::json!({ "posts": all })))?;

    let summaries: Vec<SubjectSummary> = subjects
        .iter()
        .map(|s| SubjectSummary {
            subject: s,
            count: all.iter().filter(|m| m.subject == s.slug).count(),
            feed: format!("feeds/{}.xml", s.slug),
        })
        .collect();
    write(
        "subjects.json",
        &json(&serde_json::json!({ "subjects": summaries })),
    )?;

    for s in subjects {
        let mine: Vec<&PostMeta> = all
            .iter()
            .copied()
            .filter(|m| m.subject == s.slug)
            .collect();
        write(
            &format!("subjects/{}/index.json", s.slug),
            &json(&serde_json::json!({ "subject": s, "posts": mine })),
        )?;
        let feed = format!("feeds/{}.xml", s.slug);
        write(
            &feed,
            &rss(site, Some(s), &mine, &format!("{base_url}/{feed}")),
        )?;
    }
    write(
        "feeds/all.xml",
        &rss(site, None, &all, &format!("{base_url}/feeds/all.xml")),
    )?;

    for (meta, html, assets) in posts {
        write(&meta.path, &json(&PostFile { meta, html }))?;
        if assets.is_dir() {
            report.assets += copy_dir(
                assets,
                &out.join("assets").join(&meta.subject).join(&meta.slug),
            )?;
        }
    }
    Ok(())
}

fn json<T: Serialize>(value: &T) -> String {
    serde_json::to_string_pretty(value).expect("plain data always serializes")
}

/// Clear `out` before a build, but only if it's empty or a previous build's
/// output: never wipe a folder that just happens to be passed by mistake.
fn prepare_out_dir(out: &Path) -> Result<(), String> {
    if out.exists() {
        let is_ours = out.join(OUTPUT_MARKER).exists();
        let is_empty = fs::read_dir(out)
            .map(|mut d| d.next().is_none())
            .unwrap_or(false);
        if !is_ours && !is_empty {
            return Err(format!(
                "{} already exists and isn't publisher output; refusing to overwrite it",
                out.display()
            ));
        }
        fs::remove_dir_all(out).map_err(|e| format!("{}: {e}", out.display()))?;
    }
    fs::create_dir_all(out).map_err(|e| format!("{}: {e}", out.display()))?;
    fs::write(
        out.join(OUTPUT_MARKER),
        "Built by the publisher crate; safe to delete.\n",
    )
    .map_err(|e| e.to_string())
}

fn copy_dir(from: &Path, to: &Path) -> Result<usize, String> {
    fs::create_dir_all(to).map_err(|e| format!("{}: {e}", to.display()))?;
    let mut count = 0;
    for entry in fs::read_dir(from)
        .map_err(|e| format!("{}: {e}", from.display()))?
        .flatten()
    {
        let path = entry.path();
        let target = to.join(entry.file_name());
        if path.is_dir() {
            count += copy_dir(&path, &target)?;
        } else {
            fs::copy(&path, &target).map_err(|e| format!("{}: {e}", path.display()))?;
            count += 1;
        }
    }
    Ok(count)
}

// ---- Posts -----------------------------------------------------------------

/// Read one post. `Ok(None)` for drafts (unless `include_drafts`).
fn read_post(
    file: &Path,
    subject: &Subject,
    base_url: &str,
    include_drafts: bool,
) -> Result<Option<(PostMeta, String)>, String> {
    let text = fs::read_to_string(file).map_err(|e| e.to_string())?;
    let (front, body) = split_front_matter(&text)?;
    let fm: FrontMatter = toml::from_str(front).map_err(|e| format!("front matter: {e}"))?;
    if fm.draft && !include_drafts {
        return Ok(None);
    }
    if fm.title.trim().is_empty() {
        return Err("front matter: title is empty".into());
    }
    let date = match fm.date.date {
        Some(d) if fm.date.time.is_none() => format!("{:04}-{:02}-{:02}", d.year, d.month, d.day),
        _ => return Err("front matter: date must be a plain date like 2026-12-05".into()),
    };
    if let Some(r) = fm.rating
        && !(1..=5).contains(&r)
    {
        return Err("front matter: rating must be 1 to 5".into());
    }

    let stem = file
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    let slug = slug_from_stem(stem);
    if !valid_slug(&slug) {
        return Err(format!(
            "file name must be lowercase letters, digits and hyphens (got slug {slug:?})"
        ));
    }

    let asset_base = format!("{base_url}/assets/{}/{slug}", subject.slug);
    let rendered = render_markdown(body, &asset_base);

    let summary = match fm.summary {
        Some(s) if !s.trim().is_empty() => s.trim().to_string(),
        _ => truncate_words(&rendered.first_paragraph, SUMMARY_CHARS),
    };
    let book = fm.book.map(|title| BookInfo {
        title,
        author: fm.author,
        rating: fm.rating,
    });

    let meta = PostMeta {
        path: format!("posts/{}/{slug}.json", subject.slug),
        subject: subject.slug.clone(),
        slug,
        title: fm.title.trim().to_string(),
        date,
        summary,
        tags: fm.tags,
        reading_minutes: rendered.words.div_ceil(WORDS_PER_MINUTE).max(1),
        draft: fm.draft,
        book,
    };
    Ok(Some((meta, rendered.html)))
}

/// Split `+++\n<toml>\n+++\n<markdown>`.
fn split_front_matter(text: &str) -> Result<(&str, &str), String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let rest = text
        .strip_prefix("+++\r\n")
        .or_else(|| text.strip_prefix("+++\n"))
        .ok_or(
            "must start with front matter: a line with +++, the TOML fields, then another +++",
        )?;
    let end = rest
        .find("\n+++")
        .ok_or("front matter isn't closed with a +++ line")?;
    let body = rest[end + 4..].trim_start_matches(['\r', '\n']);
    // With Windows line endings the TOML ends in a stray \r before "\n+++".
    Ok((rest[..end].trim_end_matches('\r'), body))
}

/// `2026-12-05-on-attention` → `on-attention` (the date prefix is optional).
fn slug_from_stem(stem: &str) -> String {
    let b = stem.as_bytes();
    let dated = b.len() > 11
        && b[..10].iter().enumerate().all(|(i, c)| {
            if i == 4 || i == 7 {
                *c == b'-'
            } else {
                c.is_ascii_digit()
            }
        })
        && b[10] == b'-';
    if dated {
        stem[11..].to_string()
    } else {
        stem.to_string()
    }
}

fn valid_slug(s: &str) -> bool {
    !s.is_empty()
        && !s.starts_with('-')
        && !s.ends_with('-')
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

pub struct Rendered {
    pub html: String,
    pub words: usize,
    pub first_paragraph: String,
}

/// Markdown → HTML. Raw HTML is escaped; relative image and link targets are
/// made absolute under `asset_base` (the post's asset folder).
pub fn render_markdown(markdown: &str, asset_base: &str) -> Rendered {
    let options = Options::ENABLE_TABLES
        | Options::ENABLE_FOOTNOTES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_SMART_PUNCTUATION;

    let mut words = 0;
    let mut first_paragraph = String::new();
    let mut in_first = false;
    let mut first_done = false;

    let events = Parser::new_ext(markdown, options).map(|event| match event {
        // Raw HTML becomes plain text: shown, never interpreted.
        Event::Html(s) | Event::InlineHtml(s) => Event::Text(s),
        Event::Start(Tag::Image {
            link_type,
            dest_url,
            title,
            id,
        }) => Event::Start(Tag::Image {
            link_type,
            dest_url: absolutize(dest_url, asset_base),
            title,
            id,
        }),
        Event::Start(Tag::Link {
            link_type,
            dest_url,
            title,
            id,
        }) => Event::Start(Tag::Link {
            link_type,
            dest_url: absolutize(dest_url, asset_base),
            title,
            id,
        }),
        other => other,
    });

    // Gather word count and the first paragraph's text as we go.
    let events: Vec<Event> = events
        .inspect(|e| match e {
            Event::Start(Tag::Paragraph) if !first_done => in_first = true,
            Event::End(TagEnd::Paragraph) if in_first => {
                in_first = false;
                first_done = true;
            }
            Event::Text(t) | Event::Code(t) => {
                words += t.split_whitespace().count();
                if in_first {
                    first_paragraph.push_str(t);
                }
            }
            Event::SoftBreak | Event::HardBreak if in_first => first_paragraph.push(' '),
            _ => {}
        })
        .collect();
    let events = anchor_headings(events);

    let mut out = String::new();
    html::push_html(&mut out, events.into_iter());
    Rendered {
        html: out,
        words,
        first_paragraph,
    }
}

/// Give every heading an `id` made from its text (unique within the post),
/// and a small "#" link to it, so readers can link to one section. An id
/// written in the Markdown (`## Title {#custom}`) is kept as is.
fn anchor_headings(events: Vec<Event<'_>>) -> Vec<Event<'_>> {
    let mut used = HashSet::new();
    let mut out = Vec::with_capacity(events.len());
    let mut i = 0;
    while i < events.len() {
        if let Event::Start(Tag::Heading {
            level,
            id,
            classes,
            attrs,
        }) = &events[i]
        {
            // The heading's text, up to its end tag.
            let end = events[i..]
                .iter()
                .position(|e| matches!(e, Event::End(TagEnd::Heading(_))))
                .map_or(events.len(), |n| i + n);
            let text: String = events[i + 1..end]
                .iter()
                .filter_map(|e| match e {
                    Event::Text(t) | Event::Code(t) => Some(t.as_ref()),
                    _ => None,
                })
                .collect();
            let base = id
                .as_ref()
                .map_or_else(|| heading_slug(&text), |s| s.to_string());
            let mut slug = base.clone();
            let mut n = 2;
            while !used.insert(slug.clone()) {
                slug = format!("{base}-{n}");
                n += 1;
            }
            out.push(Event::Start(Tag::Heading {
                level: *level,
                id: Some(CowStr::from(slug.clone())),
                classes: classes.clone(),
                attrs: attrs.clone(),
            }));
            out.extend(events[i + 1..end].iter().cloned());
            out.push(Event::InlineHtml(CowStr::from(format!(
                r##" <a class="heading-anchor" href="#{slug}" aria-label="Link to this section">#</a>"##
            ))));
            i = end;
            continue;
        }
        out.push(events[i].clone());
        i += 1;
    }
    out
}

/// "Hardening: what “works” doesn’t cover" → "hardening-what-works-doesnt-cover".
fn heading_slug(text: &str) -> String {
    let mut slug = String::new();
    for c in text.chars().flat_map(char::to_lowercase) {
        if c.is_alphanumeric() {
            slug.push(c);
        } else if (c.is_whitespace() || matches!(c, '-' | '_' | '/'))
            && !slug.is_empty()
            && !slug.ends_with('-')
        {
            slug.push('-');
        }
        // Punctuation (quotes, colons, apostrophes) is dropped.
    }
    let slug = slug.trim_end_matches('-').to_string();
    if slug.is_empty() {
        "section".into()
    } else {
        slug
    }
}

/// Relative URLs (images or files next to the post) → absolute asset URLs.
/// Absolute URLs, `#anchors`, `mailto:` and site paths (`/...`) are left alone.
fn absolutize<'a>(url: CowStr<'a>, asset_base: &str) -> CowStr<'a> {
    let u = url.as_ref();
    let is_relative = !u.is_empty()
        && !u.starts_with('#')
        && !u.starts_with('/')
        && !u.contains("://")
        && !u.starts_with("mailto:");
    if is_relative {
        CowStr::from(format!("{asset_base}/{}", u.trim_start_matches("./")))
    } else {
        url
    }
}

fn truncate_words(text: &str, max: usize) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= max {
        return text;
    }
    let mut out = String::new();
    for word in text.split(' ') {
        if out.chars().count() + word.chars().count() + 1 > max {
            break;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    out.push('…');
    out
}

// ---- RSS -------------------------------------------------------------------

/// An RSS 2.0 feed of `posts` (newest first). `self_url` is where the feed
/// itself is served, for the `atom:link rel="self"` that feed readers and
/// validators look for.
fn rss(site: &Site, subject: Option<&Subject>, posts: &[&PostMeta], self_url: &str) -> String {
    let link = site.link.trim_end_matches('/');
    let (title, description, page) = match subject {
        Some(s) => (
            format!("{} · {}", site.title, s.name),
            s.description.clone(),
            // The subject's plain page (scripts/build-pages.py) exists once it
            // has posts; until then, the interactive one.
            if posts.is_empty() {
                format!("{link}/#/blog/{}", s.slug)
            } else {
                format!("{link}/blog/{}/", s.slug)
            },
        ),
        None => (
            site.title.clone(),
            site.description.clone(),
            format!("{link}/blog/"),
        ),
    };
    let mut x = String::new();
    x.push_str(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
         <rss version=\"2.0\" xmlns:atom=\"http://www.w3.org/2005/Atom\">\n<channel>\n",
    );
    let _ = writeln!(x, "  <title>{}</title>", xml_escape(&title));
    let _ = writeln!(x, "  <link>{}</link>", xml_escape(&page));
    let _ = writeln!(
        x,
        "  <description>{}</description>",
        xml_escape(&description)
    );
    let _ = writeln!(x, "  <language>en</language>");
    let _ = writeln!(
        x,
        "  <atom:link href=\"{}\" rel=\"self\" type=\"application/rss+xml\"/>",
        xml_escape(self_url)
    );
    // The newest post's date, so the feed only changes when its content does.
    if let Some(newest) = posts.iter().map(|p| p.date.as_str()).max() {
        let _ = writeln!(x, "  <lastBuildDate>{}</lastBuildDate>", rfc822(newest));
    }
    for p in posts {
        // The plain page the site's image build makes for each post (see
        // scripts/build-pages.py): readable anywhere, with its own preview.
        let url = format!("{link}/blog/{}/{}/", p.subject, p.slug);
        // The id stays the interactive URL posts were first published with,
        // so feed readers don't show every post again as new.
        let guid = format!("{link}/#/blog/{}/{}", p.subject, p.slug);
        x.push_str("  <item>\n");
        let _ = writeln!(x, "    <title>{}</title>", xml_escape(&p.title));
        let _ = writeln!(x, "    <link>{}</link>", xml_escape(&url));
        let _ = writeln!(
            x,
            "    <guid isPermaLink=\"false\">{}</guid>",
            xml_escape(&guid)
        );
        let _ = writeln!(x, "    <pubDate>{}</pubDate>", rfc822(&p.date));
        let _ = writeln!(x, "    <category>{}</category>", xml_escape(&p.subject));
        let _ = writeln!(
            x,
            "    <description>{}</description>",
            xml_escape(&p.summary)
        );
        x.push_str("  </item>\n");
    }
    x.push_str("</channel>\n</rss>\n");
    x
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

/// `2026-12-05` → `Sat, 05 Dec 2026 00:00:00 +0000`
fn rfc822(date: &str) -> String {
    let parts: Vec<u32> = date.split('-').filter_map(|p| p.parse().ok()).collect();
    let [y, m, d] = parts[..] else {
        return String::new();
    };
    // Sakamoto's day-of-week algorithm (0 = Sunday).
    const T: [u32; 12] = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
    let yy = if m < 3 { y - 1 } else { y };
    let dow = (yy + yy / 4 - yy / 100 + yy / 400 + T[(m - 1) as usize] + d) % 7;
    const DAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const MONTHS: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    format!(
        "{}, {d:02} {} {y} 00:00:00 +0000",
        DAYS[dow as usize],
        MONTHS[(m - 1) as usize]
    )
}

// ---- Tests -----------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headings_get_unique_ids_and_a_link() {
        let r = render_markdown(
            "## Hardening: what “works” doesn’t cover

text

## The `loop`

## The loop
",
            "/a",
        );
        assert!(
            r.html
                .contains(r#"<h2 id="hardening-what-works-doesnt-cover">"#),
            "{}",
            r.html
        );
        assert!(r.html.contains(
            r##"<a class="heading-anchor" href="#hardening-what-works-doesnt-cover" aria-label="Link to this section">#</a></h2>"##
        ));
        assert!(r.html.contains(r#"<h2 id="the-loop">"#));
        assert!(r.html.contains(r#"<h2 id="the-loop-2">"#));
        assert_eq!(
            heading_slug("“Quotes” & 100% / ünïcode"),
            "quotes-100-ünïcode"
        );
        assert_eq!(heading_slug("!!!"), "section");
        // The "#" link isn't counted as a word.
        assert_eq!(
            render_markdown(
                "## One two
",
                "/a"
            )
            .words,
            2
        );
    }

    /// A fresh, empty temporary folder for one test.
    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("publisher-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    const SUBJECTS: &str = r##"
[site]
title = "Test Site"
link = "https://example.com"
description = "Writing"

[[subject]]
slug = "philosophy"
name = "Philosophy"
order = 1

[[subject]]
slug = "book-reviews"
name = "Book reviews"
order = 2
"##;

    fn write_post(content: &Path, subject: &str, file: &str, body: &str) {
        let dir = content.join(subject);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(file), body).unwrap();
    }

    #[test]
    fn builds_posts_indexes_and_feeds() {
        let root = temp_dir("build");
        let content = root.join("content");
        fs::create_dir_all(&content).unwrap();
        fs::write(content.join("subjects.toml"), SUBJECTS).unwrap();
        write_post(
            &content,
            "philosophy",
            "2026-12-05-on-attention.md",
            "+++\ntitle = \"On attention\"\ndate = 2026-12-05\n+++\nFirst paragraph here.\n\nSecond.\n",
        );
        write_post(
            &content,
            "philosophy",
            "2026-12-01-older.md",
            "+++\ntitle = \"Older\"\ndate = 2026-12-01\nsummary = \"Given summary\"\n+++\nBody\n",
        );
        write_post(
            &content,
            "philosophy",
            "2026-12-09-draft.md",
            "+++\ntitle = \"Draft\"\ndate = 2026-12-09\ndraft = true\n+++\nNot yet\n",
        );
        write_post(
            &content,
            "book-reviews",
            "2026-12-20-meditations.md",
            "+++\ntitle = \"Meditations\"\ndate = 2026-12-20\nbook = \"Meditations\"\nauthor = \"Marcus Aurelius\"\nrating = 4\n+++\n![cover](cover.jpg)\n",
        );
        fs::create_dir_all(content.join("book-reviews/2026-12-20-meditations")).unwrap();
        fs::write(
            content.join("book-reviews/2026-12-20-meditations/cover.jpg"),
            b"jpg",
        )
        .unwrap();

        let out = root.join("out");
        let report = build(&content, &out, "https://cdn.example.com/", false).unwrap();
        assert_eq!(
            (report.posts, report.drafts, report.subjects, report.assets),
            (3, 1, 2, 1)
        );

        let index: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(out.join("index.json")).unwrap()).unwrap();
        let titles: Vec<&str> = index["posts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["title"].as_str().unwrap())
            .collect();
        assert_eq!(
            titles,
            ["Meditations", "On attention", "Older"],
            "newest first, drafts skipped"
        );
        assert_eq!(index["posts"][1]["slug"], "on-attention");
        assert_eq!(index["posts"][1]["summary"], "First paragraph here.");
        assert_eq!(index["posts"][2]["summary"], "Given summary");
        assert_eq!(index["posts"][0]["book"]["rating"], 4);

        let post: serde_json::Value = serde_json::from_str(
            &fs::read_to_string(out.join("posts/book-reviews/meditations.json")).unwrap(),
        )
        .unwrap();
        assert!(
            post["html"].as_str().unwrap().contains(
                "src=\"https://cdn.example.com/assets/book-reviews/meditations/cover.jpg\""
            )
        );
        assert!(
            out.join("assets/book-reviews/meditations/cover.jpg")
                .exists()
        );

        let subjects: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(out.join("subjects.json")).unwrap()).unwrap();
        assert_eq!(subjects["subjects"][0]["slug"], "philosophy");
        assert_eq!(subjects["subjects"][0]["count"], 2);
        assert!(out.join("subjects/book-reviews/index.json").exists());

        let feed = fs::read_to_string(out.join("feeds/philosophy.xml")).unwrap();
        assert!(feed.contains("<link>https://example.com/blog/philosophy/on-attention/</link>"));
        assert!(feed.contains(
            "<guid isPermaLink=\"false\">https://example.com/#/blog/philosophy/on-attention</guid>"
        ));
        assert!(feed.contains("<pubDate>Sat, 05 Dec 2026 00:00:00 +0000</pubDate>"));
        assert!(feed.contains(
            "<atom:link href=\"https://cdn.example.com/feeds/philosophy.xml\" rel=\"self\""
        ));
        assert!(feed.contains("<link>https://example.com/blog/philosophy/</link>"));
        assert!(feed.contains("<lastBuildDate>Sat, 05 Dec 2026 00:00:00 +0000</lastBuildDate>"));
        assert!(
            !feed.contains("Meditations"),
            "a subject's feed only has its own posts"
        );

        // Rebuilding over previous output is allowed.
        build(&content, &out, "https://cdn.example.com", false).unwrap();

        // Local preview: drafts included and marked.
        let preview = build(&content, &out, "https://cdn.example.com", true).unwrap();
        assert_eq!((preview.posts, preview.drafts), (4, 0));
        let index = fs::read_to_string(out.join("index.json")).unwrap();
        assert_eq!(index.matches("\"draft\": true").count(), 1, "{index}");
    }

    #[test]
    fn raw_html_is_escaped() {
        let r = render_markdown(
            "Hi <script>alert(1)</script>\n\n<div onclick=\"x\">block</div>\n",
            "https://x",
        );
        assert!(!r.html.contains("<script>"), "{}", r.html);
        assert!(!r.html.contains("<div"), "{}", r.html);
        assert!(r.html.contains("&lt;script&gt;"), "{}", r.html);
    }

    #[test]
    fn urls_are_made_absolute_only_when_relative() {
        let r = render_markdown(
            "![a](./a.png) ![b](https://other/b.png) [c](#top) [d](/#/about) [e](notes.pdf) [f](mailto:x@y)",
            "https://cdn/assets/s/p",
        );
        assert!(r.html.contains("src=\"https://cdn/assets/s/p/a.png\""));
        assert!(r.html.contains("src=\"https://other/b.png\""));
        assert!(r.html.contains("href=\"#top\""));
        assert!(r.html.contains("href=\"/#/about\""));
        assert!(r.html.contains("href=\"https://cdn/assets/s/p/notes.pdf\""));
        assert!(r.html.contains("href=\"mailto:x@y\""));
    }

    #[test]
    fn reports_every_problem() {
        let root = temp_dir("errors");
        let content = root.join("content");
        fs::create_dir_all(&content).unwrap();
        fs::write(content.join("subjects.toml"), SUBJECTS).unwrap();
        write_post(&content, "philosophy", "no-front-matter.md", "Just text\n");
        write_post(
            &content,
            "philosophy",
            "Bad_Name.md",
            "+++\ntitle = \"x\"\ndate = 2026-01-01\n+++\n",
        );
        write_post(
            &content,
            "philosophy",
            "2026-01-01-same.md",
            "+++\ntitle = \"a\"\ndate = 2026-01-01\n+++\n",
        );
        write_post(
            &content,
            "philosophy",
            "2026-02-01-same.md",
            "+++\ntitle = \"b\"\ndate = 2026-02-01\n+++\n",
        );
        write_post(
            &content,
            "philosophy",
            "timed.md",
            "+++\ntitle = \"t\"\ndate = 2026-01-01T10:00:00Z\n+++\n",
        );
        write_post(
            &content,
            "philosophy",
            "typo.md",
            "+++\ntitel = \"t\"\ndate = 2026-01-01\n+++\n",
        );
        write_post(
            &content,
            "book-reviews",
            "stars.md",
            "+++\ntitle = \"s\"\ndate = 2026-01-01\nrating = 9\n+++\n",
        );
        write_post(
            &content,
            "unknown-subject",
            "x.md",
            "+++\ntitle = \"x\"\ndate = 2026-01-01\n+++\n",
        );

        let errors = build(&content, &root.join("out"), "https://x", false).unwrap_err();
        let all = errors.join("\n");
        for expect in [
            "must start with front matter",
            "lowercase",
            "already has the slug",
            "plain date",
            "titel",
            "rating must be 1 to 5",
            "unknown-subject",
        ] {
            assert!(all.contains(expect), "missing {expect:?} in:\n{all}");
        }
        assert!(
            !root.join("out").exists(),
            "nothing written when there are errors"
        );
    }

    #[test]
    fn refuses_to_overwrite_unrelated_folders() {
        let root = temp_dir("overwrite");
        let content = root.join("content");
        fs::create_dir_all(&content).unwrap();
        fs::write(content.join("subjects.toml"), SUBJECTS).unwrap();
        let precious = root.join("precious");
        fs::create_dir_all(&precious).unwrap();
        fs::write(precious.join("keep.txt"), "important").unwrap();
        let errors = build(&content, &precious, "https://x", false).unwrap_err();
        assert!(errors[0].contains("refusing to overwrite"));
        assert!(precious.join("keep.txt").exists());
    }

    #[test]
    fn slugs_dates_and_escaping() {
        assert_eq!(slug_from_stem("2026-12-05-on-attention"), "on-attention");
        assert_eq!(slug_from_stem("no-date"), "no-date");
        assert_eq!(rfc822("2026-12-01"), "Tue, 01 Dec 2026 00:00:00 +0000");
        assert_eq!(rfc822("2024-02-29"), "Thu, 29 Feb 2024 00:00:00 +0000");
        assert_eq!(
            xml_escape("a & <b> \"c\""),
            "a &amp; &lt;b&gt; &quot;c&quot;"
        );
        assert_eq!(truncate_words("one two three four", 9), "one two…");
    }

    #[test]
    fn windows_line_endings() {
        let (toml, body) =
            split_front_matter("+++\r\ntitle = \"t\"\r\ndate = 2026-01-01\r\n+++\r\nBody\r\n")
                .unwrap();
        assert_eq!(toml, "title = \"t\"\r\ndate = 2026-01-01");
        assert_eq!(body, "Body\r\n");
        let fm: FrontMatter = toml::from_str(toml).unwrap();
        assert_eq!(fm.title, "t");
    }
}
