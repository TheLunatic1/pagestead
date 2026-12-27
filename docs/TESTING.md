# Trying the product by hand

Commands are for PowerShell on Windows, typed in the root of this repository. Keep trial
sites outside the repository; the examples use a folder beside it (`..\my-site`).

You need [Bun](https://bun.sh), Git, and [Rust](https://rustup.rs) (only to build).

## Set up

```powershell
bun install
bun run setup
```

`bun run setup` builds the parts Git does not carry. Run it again after pulling changes: it
rebuilds only what is out of date. `bun run setup --force` rebuilds everything.

## Start a site

```powershell
bun run dev ../my-site
```

An empty or missing folder gets a small starter site. The command prints a **Site** address
and a **Studio** link. Open the Studio link: it signs you in and works once, so start the
command again for a new one. Stop it with Ctrl+C. If port 4321 is taken, add `--port 4400`.

The site is ordinary files in that folder. Edit `pages/index.page.html` in any editor while
the Studio is open and the canvas follows.

## What to try in the Studio

| Area | Try |
| --- | --- |
| Top bar | Switch page, desktop, tablet and phone, zoom, undo, **Preview** (and "Open in a tab"), **Save version** |
| New site (page-with-plus icon) | Pick a template. It is made in a new folder beside the open site |
| Add (left) | Drag a section between two others, or click to insert it. Change a tile's variant. Search |
| Layers and Pages (left, below) | Drag to reorder. Add a page, open its settings, set it as home |
| Versions (left, below) | See the saved versions. Connect a remote to publish or pull |
| Canvas | Double-click text to edit it. Drag the handles to resize, the bars to change spacing. Right-click for the menu. Drop an image file on the page |
| Placing (Free, in the bar above the page) | Drag buttons and text anywhere in a section. Pink lines and a label ("Middle right") show what it snaps to; hold Ctrl for no snapping, Alt to drag a copy. Everything else stays put. **Layout** makes a drop join the row or column instead |
| Section height | Move the mouse to the bottom edge of a section until a line appears, and drag it up or down. It never gets shorter than what is in it |
| Fonts | Select a text and open the font name in the bar above it. Search, and pick one: it is downloaded into the site and used at once |
| Shape | Select a picture or a box and drag the dots in its corners to round it (Alt: one corner). The shape button in the bar has square, soft, round, pill and circle, the border and the shadow |
| Motion | Select anything and open the motion button (the wind) in the bar: how it appears, whether it keeps moving, what it does under the mouse. It plays once when picked; Preview shows the real thing |
| Smaller screens | Put a logo and three links beside each other, then look at tablet and phone: they keep apart, and stay a row |
| Something in the way | On a tablet, drag one thing onto another: an orange "!" appears. Click it and the thing moves clear |
| Fonts in the Inspector | Select a text: the font in the Inspector opens the same list as the one in the bar, with every font you can add |
| Colours | Select a button: **Fill** and **Text** in the bar above it are two separate colours. The same are at the top of the inspector, with the border |
| Inspector (right) | Change styles. Choose a state such as `:hover`, or a smaller screen, and change them there only |
| Theme (right) | Apply a preset, change a colour, switch to dark, restyle every heading under Elements, add a font |
| Classes (right) | Make a class, put it on several elements, change it once |
| Command menu | Ctrl+K. Press `?` for the keyboard shortcuts |

Things worth checking:

- Everything you do is undone by one Ctrl+Z.
- What you place by hand becomes a tidy stack on the phone size.
- A style set on the phone size leaves the desktop size alone.
- The Preview looks like the canvas.
- Fonts you add appear in `public/fonts/`, images in `public/uploads/`.

Adding a font from the catalogue needs the internet, once. The published site does not.

## The AI

Press **Ask AI** at the top. The first time it asks which AI to use:

- **Anthropic, OpenAI, Google Gemini or OpenRouter**: paste an API key. "Get a key" opens the page
  where the provider gives you one. Providers charge for use.
- **Ollama or LM Studio**: a model on your own computer, no key. Pick one that can use tools, and
  give it a large context window.

The key is kept in the site's `.cms/ai.json`, which is never saved to Git, published or sent to the
browser. On a server, set `CMS_AI_PROVIDER` and `CMS_AI_KEY` instead.

1. **Build a whole website**: fill in what it is for and send. Watch the pages appear.
2. Drag a section from the page, or a row from the layers, into the chat, and say what to change.
   Or type `@` and a name, or select something: the selection always goes along.
3. Attach a picture ("make it look like this") or a text file ("use this menu").
4. Press **Undo these changes** under a reply: all it did is taken back.
5. Switch to **Ask**: it answers and can change nothing.

It cannot publish, save versions, add scripts or change who may sign in.

## Code

1. Press **Code** at the top. **+** beside Components makes a React component; save it, and it is in
   the Add panel under Code.
2. **+** beside Server functions makes `/api/<name>`; the address is a link above the text. "Secrets
   and log" holds keys and shows what the function prints.
3. Ask the AI for "a tip calculator". It writes a component, and the chat shows **Read it**. Until you
   allow it, only the editor shows it; open the site in another tab to see that it is not there.
4. Select something, press the wind icon on its bar and try **While scrolling**. In the Theme panel,
   **Between pages** sets how one page gives way to the next. Look at both in Preview.
5. `pagestead build my-site --target react --out my-site-react`, then `npm install` and `npm run dev` there:
   the same site as a React project.
6. `pagestead build my-site --target vercel --out .` (or `--target static --with netlify`, `cloudflare`, `aws`)
   takes the server functions along.

## An agent on this computer

With an agent such as Codex or Gemini CLI installed, open the AI panel and pick it by name: no key is
needed, it uses its own sign-in. What it wants to do outside the site is asked in the chat.

## For AI search

Open `/llms.txt` on the site, and `/index.md`: a list of the pages, and each page as Markdown.

## Drafts and agents

- **Drafts** in the top bar: type a name, **Create**, then **Work in it**. A bar says that you are in
  a draft. Change things, press **Compare**: the site and the draft side by side, scrolling together,
  at three widths. **Put on the site** saves it as one version; **Take it back** undoes that.
- Change the same heading in a draft and on the site, then put the draft on the site: it asks which
  one stays.
- The menu with the dots has a preview link to send to somebody, and **Send to Git host**, which
  pushes the draft as a branch and, for GitHub, gives a link that opens the pull request.
- **Site settings, AI agents**: give a name, **Connect**, and copy the line for your tool. Then ask
  it for something: "Build a five-page site for a bakery in Porto. Work in a draft and look at every
  page before you hand it in." When it is done, **Drafts** shows a number.
- **Site settings, Brief for AI**: what every AI should know about this site.
- The assistant can look at its own pages when Chrome or Edge is installed: ask it to check the page
  on a phone. Models reached through the older chat format get the findings but not the picture.

## Content

1. Press **Content** at the top left and pick **Posts**. Leave "Make a page for each
   entry" on.
2. Make two or three posts. The address follows the title until a post is published. Add a
   cover, a date and some text, and switch each to **Published**.
3. Press the eye at the top right of a post: its page opens, with the post in it. Double-click
   the title and type: the post itself changes. "Showing" picks another post.
4. Press **Design**, open the home page, and drag **List of Posts** from the Add panel. Select
   something in a card: a change shows on every card. "Content" in the Inspector chooses which
   field it shows; select the list itself for order, number and filter.
5. The sliders beside a collection's name open its fields.
6. In the site's folder, `collections/posts.json` and `content/posts/*.md` are what you made.
   Edit one in a text editor and the Studio follows.
7. Make a second collection with **Blog**: it comes with Authors and Tags. Add an author, a tag
   and a post that has both, and publish all three. The author's page lists what they wrote.

## Images, forms and other programs

1. Drag a large photo from your computer onto the page. **Content**, then **Images**, shows all
   photos, where each is used, and its description. In the browser's network panel, the Preview
   on a small window loads a small copy.
2. Drag **Form** from the Add panel, open the Preview, and send it. The message is under
   **Messages** in the Content screen. To be told by email, set `CMS_SMTP_URL` and `CMS_MAIL_FROM`
   before starting, and put an address in the form's section of the Inspector.
3. In a collection's fields, tick "Let other programs read this collection" and open
   `/_content/posts.json` on the address of the site.
4. Site settings (the gear): the site's address, redirects, static hosting, and **Tell other
   programs**, which calls an address when something happens. An address on your own computer is
   refused unless `$env:CMS_ALLOW_PRIVATE_HOOKS = "1"` was set before starting.

## Site apps

Members, orders, statistics and mail belong to the public server. Run one with the Studio in it:

```powershell
bun apps/engine/src/main.ts start ../my-site --studio --port 4500
```

Open the Studio with the printed token. Everything below is in **Content**, at the bottom left.

1. **Store**: press "Open a store". Visit `/shop`, put something in the cart, and look at `/cart`. To
   order without cards, tick "Orders can also be paid later" under "How it sells". For cards, use a
   test key of Stripe (`sk_test_...`).
2. **Members**: drag a form from the group Members of the Add panel onto a page. In another page's
   settings, choose who can see it, and open that page in a private window.
3. **Languages**: add one, translate a few words, and open `/<code>/`.
4. **Newsletter** and **Automations** need `CMS_SMTP_URL` and `CMS_MAIL_FROM` to send.
5. The chart icon at the top: visits, and what is wrong with the site.
6. Site settings, **Cookie consent**: with a YouTube video on a page, it waits for a yes.

## Bring things in, give things away

1. **Content**, the plus, **Import from WordPress**: choose an export file of WordPress. Posts go into a
   blog, pages become pages, and the old addresses lead to the new ones.
2. Right-click a section on the canvas, **Add to library**. In the Add panel, **My library**, press
   **Marketplace and packs** (under the Add panel), then **Share**, and download it as a pack. Install it in another site.
3. In the same place, download the whole site as a template. **New site**, **From a file or a link**,
   starts another one from it.

## Static hosting from a branch

Site settings, **Static hosting**: tick the box and publish. The repo gets a branch `published`
that holds the finished site. At Vercel, Netlify, Render, Cloudflare Pages or GitHub Pages, choose
that branch and no build command.

## People and roles

1. Click the person icon at the top right, then **People**. Make your own account.
2. Invite an address as **Editor** and copy the link. Open it in a private window: that is
   the other person. On your own computer the link works only there.
3. As the editor, double-click words to change them. Nothing can be dragged, added or
   restyled, and the panel at the right shows only text, pictures and links.
4. Back in your window, change their role to **Designer**: their Studio starts again with
   everything on it. **Remove** signs them out at once.

To forget all accounts of a trial site, stop it and delete `.cms/people.db` in its folder.

## Following a Git repo

A server keeps itself in step with a repo. To see it here, with a folder as the remote:

```powershell
git clone --bare ../my-site ../my-site.git
bun apps/engine/src/main.ts start ../my-server --repo ../my-site.git --studio --port 4500
```

Push a change to `my-site.git` and it is on http://127.0.0.1:4500 within a minute. Save a
version in its Studio (sign in with the printed token) and it is in the repo.

## Templates

The New site dialog shows all of them. To open one directly, copy it first, so that the
original stays clean:

```powershell
Copy-Item -Recurse templates/saas ../my-saas
bun run dev ../my-saas
```

The others are `agency`, `blog`, `docs`, `links`, `portfolio`, `restaurant`, `store` and
`blank`.

## Components demo

```powershell
Copy-Item -Recurse templates/components-demo ../my-components
bun run dev ../my-components
```

The page uses two React components from `code/components/`. Click the counter in Preview.
Edit `Counter.tsx` while the Studio is open and the canvas refreshes.

## Check and build a site

```powershell
bun apps/engine/src/main.ts check ../my-site
bun apps/engine/src/main.ts build ../my-site --target static --out ../my-site-out
bunx serve ../my-site-out
```

`check` reads the files and prints every problem with its file and line. `build` writes
plain web files for any host. `serve` is a small web server from npm, downloaded the first
time; opening the files directly does not work, because their addresses start at `/`.

## The single executable

```powershell
bun run build:engine
./apps/engine/dist/pagestead.exe dev ../my-site
```

One file with the Studio inside. It runs on a machine without Bun.

## Desktop app

```powershell
bun run desktop:dev
bun run desktop:build
```

The first opens the app from source. The second makes the installers, in
`target/release/bundle/nsis/` (`.exe`) and `target/release/bundle/msi/` (`.msi`). They are
not signed, so Windows warns before running them. The first build takes several minutes.

## Linux

Windows cannot build the Linux app. There are two ways:

- On a Linux machine with Docker, or in WSL: `bash apps/desktop/scripts/build-linux-in-docker.sh`.
  The AppImage, the `.deb` and the `pagestead` executable land in `apps/desktop/dist-linux/`.
- On GitHub: start the workflow `.github/workflows/desktop.yml` by hand (Actions tab), or push
  a `v*` tag. It builds Windows, Linux and macOS and keeps
  the results as artifacts of the run.

The Linux executable alone can be built from Windows:

```powershell
bun apps/engine/build.ts --target bun-linux-x64
```

## Automated tests

The browser tests need Chromium once: `bunx playwright install chromium`.

| Command | What it covers |
| --- | --- |
| `bun run check` | Types, formatting, all unit tests |
| `bun run test` | The unit tests alone |
| `bunx vitest run packages/library` | The unit tests of one package |
| `cargo test --workspace` | The Rust code |
| `bunx playwright test --project=chromium` | The Studio in a real browser |
| `bunx playwright test --project=chromium exit-phase1` | One file: a whole site built with the mouse |
| `bun run e2e:parity` | Canvas and published page compared pixel by pixel |
| `bunx playwright test -c playwright.library.config.ts` | Every library section and template, with pictures in `e2e/.library-out/` |

Run `bun run setup` before the browser tests: some of them use the built Studio. They start
their own server on port 5199. If something else uses it, choose another:

```powershell
$env:E2E_PORT = "5211"; bunx playwright test --project=chromium
```

Tests that take pictures of the Studio write them to `e2e/editor/screenshots/`.
