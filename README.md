<div align="center">

<img src="apps/desktop/src-tauri/icons/128x128@2x.png" alt="Pagestead logo" width="112" />

# Pagestead

**A website builder and CMS that runs on your computer. Build by dragging, in code or with AI; your site is a folder of readable files that goes on any host.**

*Made by [TheLunatic1 (Salman Toha)](https://github.com/TheLunatic1)* · Apache-2.0

<img src="website/public/uploads/studio.webp" alt="The Pagestead Studio" width="880" />

</div>

---

## What it does

- **Drag and drop:** put anything anywhere in a section, with guides, snapping and a layout for tablets and phones made for you.
- **Real files:** pages are HTML and CSS, components are React, all in a normal Git repo. Edit them in any program and the canvas follows.
- **Content:** collections, entries, lists, languages, images, forms and search.
- **Site apps:** a store with Stripe, members, a newsletter, automations and statistics without cookies.
- **AI:** a built-in assistant with your own key or a local model, the coding agent you already use, or any MCP client. Agents can work in a draft that you look at and merge.
- **Any host:** static files, a server in Docker, or functions for Vercel, Netlify, Cloudflare and AWS.

## Start

You need [Bun](https://bun.sh), Git and [Rust](https://rustup.rs) with the `wasm32-unknown-unknown` target.

```bash
git clone https://github.com/TheLunatic1/pagestead.git
cd pagestead
bun install
bun run setup
bun run dev ../my-site
```

Open the Studio link it prints. [`docs/TESTING.md`](docs/TESTING.md) has more to try, and `bun run build:engine` makes a single executable.

So far Pagestead is tested on Windows, and the server also in Docker on Linux. The desktop app has not been tested on macOS. Builds are not code-signed.

## Put a site online

```bash
pagestead build my-site --target static --out dist     # any static host
pagestead build my-site --target server --out server   # Dockerfile, Compose file and the steps
```

A server keeps accounts, messages and orders in the site's `.cms` folder, or in Postgres with `CMS_DATABASE_URL`.

## Privacy

There is no account, no analytics and no crash reporting. The program goes online for what you ask of it: the marketplace, fonts, npm packages, the AI service you connect, your Git remote, and Stripe and your mail server if you set them up. The [privacy page](https://pagestead.nratlabs.com/privacy) covers the website too.

## Contributing and license

Contributions, bug reports and pull requests are welcome: see [`CONTRIBUTING.md`](CONTRIBUTING.md), [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) and [`AGENTS.md`](AGENTS.md). Report security problems privately; see [`SECURITY.md`](SECURITY.md).

Pagestead is licensed under the [Apache License 2.0](LICENSE); see [`NOTICE`](NOTICE). Third-party components are under their own licences, listed in [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md). The sites you make with it are yours.
