# GitHub and LinkedIn: copy to match the site

Recruiters cross-check the site, LinkedIn and GitHub. The same headline, the
same three proof points and the same availability line everywhere make all
three more convincing. Everything below comes from the resume. Edit it freely.

## LinkedIn

**Headline** (220 characters max):

> Senior Backend Engineer · Python, C#/.NET, Rust · APIs, integrations & workflow automation · Open to contract work

**About:**

> I design and ship backend services, from stakeholder requirements through
> to production support. Seven years in, my deepest experience is in Python
> (FastAPI, Django) and C#/.NET, on PostgreSQL and SQL Server, deployed with
> Docker and Kubernetes on Azure. I also build in Rust (this site's server,
> its WebAssembly landscape, and an end-to-end encrypted voice chat app).
>
> Recent work:
> • Python/FastAPI document-extraction services that cut manual review time by more than 80%
> • Five microservices normalizing requests across OpenAI, Gemini and Anthropic, with load balancing and failover
> • A C# routing engine dispatching ~275 field technicians across six states
> • Led a five-engineer team as Scrum Master and team lead, while still shipping code
>
> I'm available for contract backend work. Resume and projects: https://bengermany.com

**Also:**

- Turn on **Open to work**, choosing *Contract* (and *Remote*, if that's right).
- **Featured** section: add bengermany.com and the resume PDF
  (https://bengermany.com/resume/Benjamin-Germany-Resume.pdf).
- **Contact info**: add the website.
- Skills: pin Python, C#, Rust, FastAPI and PostgreSQL as top skills.

## GitHub

### Profile README

Create a public repo named **`Pogo-2`** (the same as the username) with this
`README.md`. GitHub shows it at the top of your profile.

```markdown
### Hi, I'm Ben 👋

Senior backend engineer in Dallas, TX: Python (FastAPI, Django), C#/.NET and Rust,
APIs, integrations and workflow automation. **Open to contract work.**

- 🌐 [bengermany.com](https://bengermany.com): portfolio, resume and blog
- 💼 [LinkedIn](https://www.linkedin.com/in/ben-germany/)
- ✉️ germanyben64@gmail.com

**Things here worth a look**

- [`personal-site`](https://github.com/Pogo-2/personal-site): my site. A real-time
  landscape generated in Rust/WebAssembly and rendered with WebGL2, deployed with
  Terraform and GitHub Actions to AWS.
- [`rust_http_server`](https://github.com/Pogo-2/rust_http_server): the HTTP
  server that hosts it, written from scratch in Rust.
- `VoiceChat`: end-to-end encrypted group calls over QUIC, in Rust, with a post-quantum hybrid key exchange (X25519 + ML-KEM-768) and a Tauri desktop app.
```

### Profile settings

- **Name:** Ben Germany. **Bio:** "Senior backend engineer · Python, C#/.NET, Rust · open to contract work".
  **Website:** https://bengermany.com. **Location:** Dallas, TX (already set).
- **Pin:** `personal-site`, `rust_http_server`, `VoiceChat` (after renaming its
  crates; see TODO.md), plus anything Python or C# you can share.
- **Archive** old school and robotics repos (`C-_class_work`, `ftcRobot`, `FTC`,
  `My-Examples`, `useless`), or at least unpin them. Archiving keeps them,
  marked read-only.
- Add a one-line **description** to `VoiceChat` and `redfin_Neighborhood_browser`
  (both are blank), and finish the TODO placeholders in the redfin README, or
  make that repo private.
