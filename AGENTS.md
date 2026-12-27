# Pagestead

An open-source, local-first website builder and CMS. People edit a site visually, in code,
or through an AI agent; the site is a Git repo of readable files; it deploys to any host.
Packages are `@pagestead/*`, the command-line tool is `pagestead`.

Current stage: phases 0 (skeleton) to 7 (ecosystem) are built. A managed cloud (phase 8) is not planned for now.

The names of files and settings in a site (`cms.config.json`, `.cms/`, `cms:` keys, `CMS_*`) are the format, not the brand: they stay.

## Principles that do not bend

1. **One command layer.** Nothing changes a document except through a registered command
   (`packages/commands`). Studio actions, REST, MCP tools and the CLI all call the same commands.
2. **What you edit is what ships.** One renderer and one style compiler draw both the canvas
   and the published page.
3. **The repo is the site.** Pages are HTML and CSS files, React is TSX, in a normal Git repo.
   A fresh clone rebuilds the site.
4. **Deploy anywhere.** Output is standard web artifacts; no feature depends on one host.
5. **No framework JavaScript by default** on published pages.
6. **Mouse first.** Every building task can be done by dragging and clicking alone.
7. **Untrusted code is sandboxed**: the canvas, plugins, AI-written code.
8. **Versioned formats.** The contracts below change only with a migration and a fixture.

## Layout

```
packages/schema     document types, change format (zod). Frozen contract.
packages/doc        apply, invert, validate, tree helpers, diff
packages/commands   defineCommand, CommandRegistry, the core commands
packages/source     site files (HTML, CSS) <-> Document
packages/css        Document styles -> CSS text
packages/renderer   React renderer: canvas mode and server render
packages/git        Git operations for a site repo
packages/ai         the assistant: providers, tools, loop, undo of a reply
apps/engine         the server: database, sync, files, site runtime, MCP, CLI
apps/editor         the Studio (React + Vite)
apps/canvas         the page preview that runs inside a sandboxed frame
apps/desktop        Tauri shell
crates/wasm-kit     Rust toolbox compiled to WebAssembly
templates/          starter site repos
packs/              the packs the marketplace began with
website/            the product's own website, a site in this format
e2e/                Playwright tests
```

## The model in one minute

- `Document` (`packages/schema/src/document.ts`) is flat tables keyed by id: `site`, `pages`,
  `nodes`, `styleSources`, `styles`, `breakpoints`, `tokens`, `components`, `collections`,
  `entries`.
- `site` holds exactly one record, id `site`: `{name, settings, customCss: {classes?, tokens?},
  config}`. `config` is the unknown keys of `cms.config.json`. Changed with `site.update`
  (permission `admin`).
- A `Node` has `parentId`, a fractional `order` among siblings, a `kind`
  (`element`, `text`, `comment`, `code-component`, ...), `tag`, `text`, `props`, `bindings`,
  `classes`. Each page has one root node: an element with tag `body` and `parentId: null`.
- Ids are runs of `A-Za-z0-9_-` joined by dots, at most 40 characters, never the name of a
  member every object has (`__proto__`, `constructor`, ...). A node and a class never share
  an id. Read a table with `getRecord` (`@pagestead/doc`) when the key comes from outside.
- Text and comment nodes get the id `<parent id>.<order key>` when they are created
  (`leafNodeId`), and keep it for life. That is what lets page files hold bare text.
  A `comment` node renders nothing and is a real `<!-- -->` in the page file.
- Styles are one record per CSS declaration: `{sourceId, breakpointId, state, property, value}`.
  `sourceId` is a node id (its local style) or a class id. The record id is derived with
  `styleDeclId`, which gives last-writer-wins per property.
- Breakpoints: `base` (no query), `tablet` (max-width 991), `mobile` (max-width 767) by default.
- A `Change` is `put`, `patch` or `del` on one record. `apply(doc, changes)` never throws and
  never mutates its input. `invert(doc, changes)` gives the undo.
- `CommandRegistry.execute(name, input, {doc, actor, permissions})` validates, authorizes, runs,
  checks every invariant, and returns `{doc, transaction, inverse, result}`.
- `CommandRegistry.executeBatch(steps, options)` runs several commands as ONE transaction
  (`command: "batch"`, `steps: [names]`) with one inverse, all or nothing. A step's input may
  use an earlier result as `{"$ref": "steps[N].result.path"}`. Over sync it is
  `SyncClient.dispatchBatch` / `DocServer.executeBatch`, and one undo step. Anything a user
  sees as one action must be one command or one batch.
- Custom CSS ships: `compileSheets` / `compileCss` (`packages/css`) put the site's custom CSS
  after the tokens and after the classes, and a page's (`page.meta["cms:css"]`) after that
  page's local rules, in canvas and publish alike.
- Sync: the Engine tells each client its undo and redo depth (`client.canUndo`, `canRedo`),
  and `client.onChanges` reports the exact changes behind every move of the view.
- A client's undo and redo steps can be kept and given back: `Connection.exportHistory()`
  and `DocServer.connect(principal, send, { history })` (`HistorySnapshot`, plain JSON). Only
  for a host that stored the snapshot itself, beside the document it belongs to; the in-page
  demo does, so a reload keeps undo.
- Site settings live in `site.settings` and are edited in the Studio's Site settings dialog
  (`apps/editor/src/SiteSettings.tsx`; add a section there). `settings.agentCredit`
  (`{enabled, name, email}`, off by default) decides whether "Save version" adds a
  `Co-authored-by:` line for AI agents (`@pagestead/git`, `agent-credit.ts`).
- Pages: `page.create`, `page.update` (`{id, path?, title?, meta}`; a `null` meta value removes
  the key), `page.duplicate`, `page.remove` (never the last page), `page.reorder`,
  `page.arrange`, `page.setHome` (the two pages trade paths) in `packages/commands/src/pages.ts`.
  Page settings are meta keys: `description`, `lang`, `canonical`, `robots`, `og:image`,
  `cms:head`, `cms:css`, and `cms:order` for the order (`pageOrder`). `settings.favicon` is
  the site icon. The Studio edits them in `apps/editor/src/shell/PageDialogs.tsx`.
- Breakpoints: `breakpoint.add`, `breakpoint.update`, `breakpoint.remove` (`moveStylesTo`
  keeps the styles at another breakpoint, otherwise they go with it, in the same transaction)
  in `packages/commands/src/breakpoints.ts`.
- The stage (`apps/editor/src/panels/Stage.tsx`) zooms and pans a scroll container; the
  canvas hears the zoom as `{type: "stage", scale}` and reports gestures made inside the
  frame as `stageInput`. Side by side, one frame is the active one (the session's bridge);
  the rest are mirrors kept in step by `apps/editor/src/shell/frames.ts`.
- Code components refresh in place on the canvas and keep their state when their hooks did
  not change (`apps/canvas/src/components.tsx`, "Refresh"); otherwise they are mounted anew.
- Direct manipulation lives in `apps/canvas/src/runtime.tsx` (gestures, overlay in an open
  shadow root) and `apps/editor/src/canvas-actions.ts` (what the Studio does with them). A
  gesture previews through `StyleSheets.setDirect` and ends as one `drop` or `styles`
  message, which becomes one batch. The selection is a list (`selectedIds()`); the first is
  the primary one.
- Placing by hand is the default ("Free" in the stage bar; "Layout" keeps the ordering drops;
  `canvasState.free`, localStorage `cms.placement`). A drop freezes the innermost container
  under it that holds the box: it becomes free and every child is pinned where it is seen
  (`apps/canvas/src/place.ts`). The `drop`, `fileDrop` and `externalDrop` messages carry that
  as `freeze`, or as `wrap` for a new section on the bare page, and
  `apps/editor/src/placement.ts` turns it into the steps of one batch. On phones
  (`stackBreakpoint`) the same steps stack the container in reading order. Nothing but the
  dragged thing may move: `e2e/editor/free-placement.spec.ts` checks it on library sections.
- Positions are measured in `placeRect` (`apps/canvas/src/hit.ts`): the content box across, the
  whole padding box down. A free container has no vertical padding of its own; freezing moves it into
  the children's offsets, and `apps/editor/src/placement.ts` gives it back to the phone's stack.
- What an arrangement becomes on smaller screens is `apps/editor/src/narrow.ts`, from the sizes a drop
  carries (`FreeSizes`; aligning, copying and "make free" carry them too): on a tablet, things that would collide are moved apart; on a phone a low bar
  stays a row that wraps, anything else stacks in reading order. What somebody arranged there by hand
  is kept. The "!" on something that overlaps or sticks out is a button: `tidyRect`
  (`packages/canvas-protocol/src/free.ts`) moves it clear, at the screen size being edited.
- Page transitions are the setting `pageTransition` (`theme.setPageTransition`, `PAGE_TRANSITIONS`), CSS only.
- Motion: `MOTIONS` (`packages/css/src/motion.ts`), used as `animation-name: cms-<key>` with ordinary
  longhands; keyframes are only in published CSS, only those used, and not for reduced motion. The
  canvas plays one on request (`playMotion`) and leaves `translate`/`scale` out of `:hover` and `:active` rules (never `:checked`: a switch is drawn with it), so
  that nothing moves from under the mouse. The menu is `apps/editor/src/panels/MotionMenu.tsx`.
- A container is resized with `min-height`, never `height`, and gives up its own padding before it
  stops at its content (`growthOf` in `runtime.tsx`). The bottom edge of every page section is a
  handle (`edge:<id>`).
- The floating toolbar and the Inspector write through the same `useStyle`, so both change the same
  class or variant. A new control on the bar must use it too, never `style.set` on the node.
- Free position: a container with the prop `data-free` is a one-cell grid; each child sits in
  that cell with `margin-top` in px and `margin-left`/`margin-right` in % of the container
  (`packages/canvas-protocol/src/free.ts`). Never absolute coordinates.
- Clipboard: `packages/canvas-protocol/src/clipboard.ts`. A copy is JSON in a
  `data-cms-clipboard` attribute beside readable HTML; foreign HTML goes through `importHtml`
  (`@pagestead/mcp/import-html`), the same path as `insert_html`.
- `node.wrap` and `node.unwrap` are in `packages/commands/src/structure.ts`.
- Components designed in the Studio: a `Component` record (`{id, name, rootNodeId, props,
  variants, slots}`, table `components`) and a master, which is ordinary nodes whose `pageId`
  is the component's id. `rootNodeId` is a `body` frame holding exactly one element. An instance
  is a node of kind `component` with tag `x-<id>`: props are its values, `variant` its variants,
  its children `slot` nodes. Nothing is copied: canvas and publish both draw the master in
  place (`InstanceView`, `packages/renderer`). A prop lands where a master node has the binding
  `props.<name>`; a `color` prop is the CSS variable `--<name>`. A variant's styles have the
  source `<node id>.<variant id>` (`variantSourceId`): find the node of any style source with
  `styleOwner`, and a node's page or component with `scopeRootId` / `masterOf` (`@pagestead/doc`),
  never by assuming `node.pageId` is a page.
- `component.*` and `instance.*` commands are in `packages/commands/src/components.ts`. In the
  Studio `ui.pageId` is the component's id while its master is edited (`editComponent`,
  `leaveComponent`, `ui.returnPageId`, `ui.variantEdit`); the panels are in
  `apps/editor/src/components/`. On the canvas a drawn master element has `data-c` (its style
  sources) and only what an instance owns has `data-n`. Button, Badge, Card and Header are
  starter components (`packages/library/src/components.ts`), made in the site on first use.
- Tokens: `{kind, name, value, modes}`; kinds `color`, `font`, `font-size`, `spacing`,
  `radius`, `shadow`, `size`, `other`. `modes.dark` is the dark value. Commands in
  `packages/commands/src/tokens.ts`: `token.create`, `token.update`, `token.rename` (rewrites
  every `var(--old)`, one transaction), `token.remove` (`inUse: "refuse" | "detach"`),
  `token.reorder`, `token.group`, `token.reset`, `theme.applyPreset`. The presets and the
  default token names are `packages/commands/src/presets.ts`; keep the names stable.
  `color-accent-text` is the accent for words and links (made from `color-accent`, readable on
  the page); `color-accent` itself is for fills, borders and decorative icons.
- Dark mode: `compileTokens` writes `:root`, a `prefers-color-scheme: dark` block for
  `:root:not([data-theme])` (unless `settings.darkMode` is `"manual"`, `theme.setDarkMode`),
  `[data-theme="dark"]` and `[data-theme="light"]`. The canvas previews a mode with the
  `themeMode` message, which sets `data-theme` on its root and nothing in the document.
- A style source is a `class` or a `tag`. A `tag` source is the base style of a bare element
  (`name` is the element, id `tag-<name>`), set with `baseStyle.set` / `baseStyle.reset`
  (`packages/commands/src/theme.ts`), written to `styles/classes.css` as a type selector
  before the classes. A node's `classes` lists only `class` sources.
- Classes (`packages/commands/src/classes.ts`): `class.create`, `class.rename`,
  `class.duplicate`, `class.remove` (`inUse: "detach" | "refuse"`), `class.reorder`. The order
  of the stylesheet is `classOrder` (`@pagestead/css`): the order classes have on elements first,
  then `settings.classOrder`, then name.
- Fonts are self-hosted: the Engine puts files in the site's `public/fonts/`
  (`apps/engine/src/fonts.ts`, `/_api/fonts`), `font.add` / `font.remove` record the family
  in `settings.fonts`, and `compileFonts` writes the `@font-face` rules. Never a remote URL.
- Uploaded images go to the site's `public/uploads/` and are served at `/uploads/<name>`
  (`apps/engine/src/media.ts`): `POST /_api/media/upload?name=` (the body is the file;
  `design.write`), `GET /_api/media`, `DELETE /_api/media/files/<name>`. The type comes from
  the bytes (PNG, JPEG, WebP, GIF, AVIF, SVG; 10 MB, SVG 2 MB), the stored name is made by the
  Engine, and an SVG is stored sanitized (`sanitizeSvg`, `@pagestead/wasm-kit`). Not part of the
  document: a page refers to a file by its URL. Only these routes and the font upload take
  a body above the API's 2 MB.
- A file dropped on the canvas reaches the Studio as bytes over the bridge (`fileDrop`); the
  Studio uploads it and inserts the `img` (`apps/editor/src/media.ts`). The canvas frame
  holds no credentials and never talks to the Engine. The demo has no Engine and embeds nothing.
- `styleSources` holds classes and tag sources. Read it through `classSources`,
  `classSource` and `tagSources` (`@pagestead/doc`) wherever "the classes" are meant.
- Design settings (`packages/css/src/design.ts` has the keys and readers): `fonts`,
  `darkMode`, `classOrder`, `tokenOrder`, `tokenGroups`, `themePreset`. The Studio edits all of
  the above in the Theme and Classes panels (`apps/editor/src/theme/`).

- Content: a `Collection` (`{id, name, singular?, fields, titleField?, sort?}`) and its entries
  (`{id, collectionId, slug, status: "draft" | "published", values}`). Only published entries
  are on the site. Commands in `packages/commands/src/content.ts`: `collection.*`, `entry.*`,
  `page.setCollection`, `node.bind`. Read them with `queryEntries`, `entryData`, `entryTitle`,
  `entryPage` (`packages/doc/src/content.ts`), never by walking the tables.
- A list is a node of kind `collection-list` with props `collection`, `sort`, `where`, `limit`,
  `offset`, `except` (`listQuery`) and exactly one child, the design, drawn once per entry. A
  page with a `collectionId` and one `[parameter]` in its path is drawn once per entry. Inside
  either, `{entry.title}` in text (`{word}` without a dot is just text) and bindings such as `src: "entry.cover"` read the entry;
  the binding `cms:html` shows rich text and `cms:if` hides what is empty. `entryScope` says
  which collection applies at a node.
- A list can depend on the entry it is drawn in (that of the page, or of a list around it): a
  filter with `entry` in place of `value` reads what it looks for there, `"id"` being that entry
  itself, and `except: true` leaves it out. Always give `listQuery` the entry around the list.
  The Studio's Blog preset (`blogSteps`, `apps/editor/src/content/design.ts`) is built on it.
- Content for other programs (`packages/doc/src/content-api.ts`): a collection is closed until
  `collection.update {open: true}` (`settings.openCollections`). Then `/_content/<id>.json` gives
  its published entries to anybody, on the server and as a file of a static build.
  `/_api/content/<id>` needs a token and gives any collection, with `?drafts=1`. `createContent`
  (`@pagestead/sdk/content`) reads either; `pagestead types` writes TypeScript types for it.
- On the canvas every copy has the same `data-n` and a `data-entry` with the entry's id. Text
  edited on the page goes to the entry when the element shows one text field and nothing else
  (`editedField`, `packages/canvas-protocol/src/rules.ts`). `ui.previewEntry` is the entry an
  entry page is designed with.
- People: accounts are `apps/engine/src/people.ts` (Better Auth, `.cms/people.db`, never in
  the repo), their routes `people-routes.ts` (`/_auth/login|setup|join|logout`, `/_api/people`),
  the script-free pages `sign-in-pages.ts`. No sign-up: the owner token makes the first account,
  invitations the rest. Roles (`ROLES`) are sets of permissions: owner and admin `*`; designer
  read, design, content, code, publish; editor `design.read` and `content.write`; viewer read.
  A person's changes and versions carry their name.
- What a person may do is decided by the command's `permission`, in the Engine. The Studio only
  hides what would be refused: `can` / `useCan` (`apps/editor/src/access/access.ts`), and the
  canvas message `mode` (`design`, `content`, `view`). `content.write` commands: `entry.*`,
  `node.setText`, `node.editText`, `node.setContent` (src and alt of an image, href of a link),
  `instance.setProp`. A new command that only fills in content belongs there; anything that can
  run code or change layout does not.
- The Content screen and everything about content in the Studio is `apps/editor/src/content/`.

## The AI assistant

- `packages/ai` is the agent loop (`runChat`) and one small `fetch` adapter per wire format; the
  providers are data in `src/providers.ts`. Its tools are the MCP ones (`siteTools`, `@pagestead/mcp`) plus a
  few of its own (`assistantTools`); a new tool for every agent belongs in `packages/mcp`.
- The Engine's half is `ai-routes.ts` (`/_api/ai`, `/chat` as an event stream, `/undo`) and
  `ai-settings.ts`. The provider's key is in `.cms/ai.json` or `CMS_AI_KEY` / `CMS_AI_PROVIDER` /
  `CMS_AI_MODEL` / `CMS_AI_URL` (the environment wins); no answer, log or error may contain it.
- The Studio's half is `apps/editor/src/ai/` (`state.ts` has the chat, `AiPanel.tsx` draws it). Things
  reach it with `askAi(ids)` (`App.tsx`), "@", or a drag: what is dragged on the canvas is reported
  while outside it (`dragOutside`, `dropOutside`), and above the chat nothing on the page changes.
- It has the permissions of the person who asks, never more. `guard.ts` refuses what no permission
  covers: scripts, publishing addresses, form recipients, opening a collection. "Ask" mode gets only
  tools marked `readOnly`.
- A `ChangeTrail` records a reply's changes; `/undo` takes them back as one transaction, or changes
  nothing when any of them was edited since. It is in memory, so a restart forgets it.

- An agent that is installed on the computer can answer in the chat instead (`apps/engine/src/local-agents.ts`):
  the Engine starts it, speaks the Agent Client Protocol with it over stdio and gives it the site's
  tools at `/_agent/mcp` with a token for that chat. Only `pagestead dev` on this machine, only for an admin,
  and never with the Engine's `CMS_*` environment. What it wants to do beyond the site's tools is a
  `question` in the chat. `CMS_AGENT_COMMAND` adds one that is not in the list.
- `bun run evals` (`apps/engine/evals`) has an AI do fixed tasks and measures the result. It spends the
  key or the sign-in of whoever runs it: never run it as part of the checks.

## Drafts and agents

- A draft (`apps/engine/src/drafts.ts`) is a Git work tree of the site under `.cms/drafts/<id>`, on
  the branch `draft/<id>`, opened as a second `Site`. Its id works wherever a site id does
  (`?site=<id>`), so the Studio, commands, MCP and the assistant need nothing special in one. Only the
  default site has drafts; the list is `.cms/drafts.json`.
- Merging is not a Git merge: `diff(base, draft)` is applied to the live document as one transaction
  and saved as one version, files outside the document are copied. The same thing changed differently
  on both sides is a conflict, settled with `keep: "draft" | "site"`. The last merge can be taken back.
- `/_draft/<key>/...` shows a draft to whoever has the address, `/_draft/<key>/~site/...` the site
  beside it. Addresses in the page are moved under that path by `withinDraft` (`draft-routes.ts`).
- Keys for outside agents are `apps/engine/src/agents.ts` (`.cms/agents.json`, hashes only), with the
  access `read`, `drafts` or `live`. An agent kept to drafts has `draftsOnly` on its principal: on the
  site itself it only reads (`onSite` in `app.ts`), and nothing an agent has can merge.
- Tools that wait for something (`look_at_page`, the draft tools) are `packages/mcp/src/work-tools.ts`.
  Every site tool takes a `draft` id when the host has drafts. `look_at_page` opens the page in the
  Chrome, Edge or Chromium of the machine (`apps/engine/src/look.ts`); what it measures is
  `look-page.ts`, which is sent into the page as text and may use nothing from outside its function.
- `settings.brief` is what the people of the site want every AI to know. It is part of the MCP
  instructions and of the assistant's prompt (`siteBrief`).
- The Studio's half is `apps/editor/src/drafts/`.

## Code of the site

- The Studio's code editor is `apps/editor/src/code/`, its routes `apps/engine/src/code-routes.ts`
  (`/_api/code`): files under `code/`, npm packages (admin; install scripts never run).
- Server functions (`apps/engine/src/functions/`): `code/functions/contact.ts` answers at `/api/contact`,
  `schedule` + `scheduled` run on time (UTC), `on` + `event` on site events. They run in a process of
  their own (`host.ts`) with only what `FunctionContext` (`@pagestead/sdk/functions`) gives them; secrets are in
  `.cms/functions/secrets.json` or named in `CMS_FUNCTION_ENV`. `core.ts` is put into bundles as text, so
  it may use nothing from outside `createFunctions`.
- They run only when an admin allowed exactly those file hashes. `pagestead start` trusts what came with it.
- Code by an AI (`write_code`, `packages/mcp/src/code-tools.ts`, `apps/engine/src/agent-code.ts`) is held
  in `.cms/held.json` (`components/untrusted.ts`): the canvas shows a component, but it is never evaluated in
  the Engine nor on published pages until a person allows it. Whoever writes code files for an agent calls
  `changeHeld` before the file is there. Every build of site code uses the plugin `untrustedCode`, which
  refuses macros: Bun would run them while it bundles.
- `pagestead build` takes the functions along for Vercel, and with `--with netlify,cloudflare,aws`
  (`build/functions.ts`). There they read the content as it was built; `store`, `email` and changing content
  need the Engine. `--target react` writes a Vite project (`build/react.ts`) from the published pages.
- npm packages (`packages.ts`) are listed in the site's `package.json` and never in its repo: `installPackages`
  gets the missing ones, without install scripts, when a site is opened, started, built or pulled. Bun's bundler
  remembers what it did not find; whatever puts a package there calls `lookAgain`.
- `site.onCodeChange(listener)` tells of changes under `code/`.

## The site on the web

- `packages/doc/src/web.ts` reads the settings, `packages/commands/src/web.ts` changes them:
  `siteUrl`, `redirects` (also made when a page or an entry moves), `hideFromSearch`, feeds,
  `staticBranch`. Hosts get redirects in their own format (`apps/engine/src/build/redirects.ts`).
- `llms.txt` and a Markdown copy of every page (`/about.md`, `/index.md`) are made from the published
  HTML (`apps/engine/src/page-markdown.ts`), on the server and in a build. Not for `noindex` pages or a
  hidden site, and a file of the same name in `public/` wins.
- Images: names, sizes and alt texts of the library are in `packages/doc/src/media.ts`; the dialog
  is `apps/editor/src/media/`. Published pages offer smaller WebP copies of uploaded photos at
  `/_img/<width>/<file>.webp` (`packages/doc/src/images.ts`, `packages/renderer/src/images.ts`,
  made by `apps/engine/src/images.ts`, kept in `.cms/img/`). A copy must never change the layout:
  `e2e/editor/image-sizes.spec.ts` compares the boxes.
- Forms: a `<form>` of the page works by itself. Its settings are `packages/doc/src/forms.ts`,
  what visitors send goes to `/_forms/<id>` (`apps/engine/src/form-routes.ts`) and into
  `.cms/forms.db` (`form-inbox.ts`), never into the repo; mail is `mail.ts` (`CMS_SMTP_URL`). The
  Studio's half is `apps/editor/src/forms/`.
- Static hosting: with `settings.staticBranch` every publish also builds the last saved version
  and pushes the output to that branch (`apps/engine/src/static-branch.ts`).
- Webhooks (`apps/engine/src/webhooks.ts`, `/_api/webhooks`, permission `admin`): signed calls for
  the events `content`, `form`, `version` and `publish`. Kept in `.cms/webhooks.json`. Addresses
  inside the server's network are refused unless `CMS_ALLOW_PRIVATE_HOOKS=1`.
- Every address under `/_` is the Engine's. `app.ts` ends them with a catch-all, so a new route has
  to be registered before "The site itself".

## Site apps

- Pages are finished in two places. `completePage` (`apps/engine/src/complete.ts`) does what is the
  same for every visitor and runs inside `renderedPage`, so in builds too: language links, cookie
  consent, prices. `finish.ts` and `finishStore` do what depends on who asks (members, search, the
  cart), per request, and such an answer is never cached. A new feature marks elements with a
  `data-` attribute and is filled in at one of the two; it adds no script when it can do without.
- Only `pagestead start` keeps visitors' data: `Stats`, `Members`, `Newsletter`, `Automations` and `Store` are
  `undefined` in `pagestead dev`, and their Studio screens say so. Each has a file of its own in `.cms/`.
- Statistics (`stats.ts`, `.cms/stats.db`, `/_api/stats`) count without cookies; `settings.analytics`
  turns them off. The audit (`audit.ts`, `/_api/audit`, the tool `check_site`) finds what is broken. Both
  are shown in `apps/editor/src/insights/`.
- Members (`packages/doc/src/members.ts` has the attributes, `members.ts`, `member-routes.ts`, `/_member/`):
  a page with the meta `cms:access` is for members or a group, `data-show` hides an element from others.
  The assistant may set either, but never loosen one. Functions get `member` in their context.
- Search: `search.ts` makes the index from the published pages, `search.json`; a page finds in it.
- Newsletter and automations: `newsletter.ts`, `automations.ts`, `packages/doc/src/automations.ts`; the
  Studio's half is `apps/editor/src/outreach/`.
- Languages (`packages/doc/src/languages.ts`): one design, texts translated beside it. A translation is the
  setting `t:<lang>:<hash of the text>`, kept in `languages/<lang>.json`. `localized(doc, lang)` is the
  document in a language, at `/<lang>/...`. Commands `languages.set`, `translation.set`; tool `list_texts`.
- Cookie consent (`packages/doc/src/consent.ts`): with it on, frames and scripts of other sites wait for a yes.
- Store (`packages/doc/src/store.ts`, `store.ts`, `stripe.ts`, `store-routes.ts`, `/_store/`): the products are the
  entries of one collection. Money is whole minor units everywhere; the price is read on the server when
  somebody pays, never taken from the page. `.cms/store.db` has orders and stock, `.cms/store.json` the
  Stripe keys (or `CMS_STRIPE_KEY`, `CMS_STRIPE_WEBHOOK_SECRET`). The Studio's half is `apps/editor/src/shop/`.

## From elsewhere

- A file is sent to `/_api/files` and kept in memory under a key, then looked at and used by that key
  (`import-routes.ts`). `archive.ts` reads zips and Git repositories; both are strangers' data.
- WordPress: `wordpress-file.ts` reads the export, `wordpress.ts` puts it in as one transaction.
- Packs (`packs.ts`, `cms-pack.json`): library blocks and code to share. What is installed, and the hash of
  each file, is in `cms.packs.json`; a file changed since is never replaced or removed. Code from a pack or
  a template is held like an AI's.
- Templates (`template-files.ts`): a site's files without its owner's settings, for the New site dialog.
- `fetchOutside` is the way to fetch an address that came from data: never into this server's network.

- The marketplace is a list: the open collection `listings` of the product's website (`website/`), read by
  `market.ts` (`/_api/market`, `CMS_MARKET_URL`; empty turns it off) and shown in the Studio's "Marketplace and
  packs" (`apps/editor/src/imports/PacksDialog.tsx`). An entry names a Git repo or a `.zip`, which goes through
  the same look and hold as any other. People submit with the form on `/marketplace`; a person makes the entry.
  Our own packs are `packs/<id>/`; `bun scripts/packs.ts` puts them into `website/public/market/`.

## The website and the demo

- `website/` is a normal site: `bun run dev website`. Its look follows the design references closely; its classes
  that the class format cannot hold are after `/* cms:custom */` in `styles/classes.css`. Say nothing on it that is
  not so: no invented users, reviews or numbers.
- `/try/` there is the Studio's in-page demo as static files, made by `bun scripts/try-demo.ts` (not in Git).
  `?template=<id>` opens it with a template; each keeps its own work in the browser (`apps/editor/src/transport.ts`).
- `render.yaml` and `website/Dockerfile` put it online.
- Pictures of the templates are `PICTURES` (`packages/library/src/templates/pictures.ts`), files in
  `apps/editor/public/pictures/`; a new site gets those its template uses in `public/uploads/`.

## Serving a live site

`pagestead start` is the public server of a site. `--studio` (`CMS_STUDIO=1`) serves the Studio there,
for people with accounts; pages are then sandboxed only for browsers that carry a session.
`--repo <url>` (`CMS_GIT_URL`) follows a Git repo both ways (`apps/engine/src/follow.ts`): what is
pushed appears on the site, versions saved on the site are pushed, a clash is left for a person.
`CMS_DATABASE_URL` keeps what is in `.cms/` in Postgres (`apps/engine/src/postgres.ts`): the SQLite files stay
what the code works with, triggers note what changed, and a request that changed something is answered when
Postgres has it. A store needs to know nothing of it, but its tables need a primary key. One server at a time:
the last to start takes over. Try it with `CMS_TEST_POSTGRES=<address> bun test postgres`.
`/_hooks/git` takes signed calls from the Git host. Versions are made in one place,
`saveVersion` (`save-version.ts`). `pagestead build --target server` writes the Docker image, Compose
file and DEPLOY.md (`build/docker.ts`).

## Site repo format (what `packages/source` reads and writes)

```
pages/index.page.html      "/"            pages/about.page.html   "/about"
pages/index.page.css       its local styles: [data-n="id"] rules, one @media block per breakpoint
styles/classes.css         class rules      styles/tokens.css   CSS variables
components/<id>.html, .css  components designed in the Studio, used as <x-id>
collections/<id>.json      a collection: its name and fields
languages/<code>.json       the translations into one language
content/<collection>/<slug>.md   an entry: YAML front matter, and its rich text as the body
code/components/*.tsx      React components, used in pages as custom tags (<c-hero3d>)
code/functions/*.ts        server functions, at /api/<name>
library/<id>.json          the site's own library: one saved block per file (see below)
public/uploads/            images added from the Studio, served at /uploads/<name>
cms.packs.json             which packs are installed, and which files are theirs
cms.config.json            site name and settings, breakpoints (Phase 0; becomes cms.config.ts)
.cms/                      never committed: working database, cache
```

Page files are valid HTML. Every element carries `data-n="<node id>"`; it is stripped on publish.
Text and comments are written bare. The full format is `packages/source/FORMAT.md`; the path
constants and helpers come from `@pagestead/source` (`PAGE_DIR`, `CONFIG_FILE`, `isSiteFile`, ...).

`library/` is not part of the document and `packages/source` does not touch it. A library item
is a template, `{version, name, category, createdAt, node}`, that becomes nodes only when it is
inserted with `node.insert`. The Engine reads and writes the files (`apps/engine/src/library.ts`,
`/_api/library`) on every request, so saving one needs no command and the file watcher ignores
the folder. Which built-in items a site hides is a setting (`settings.libraryHidden`), changed
with `site.update`.

The built-in library is `packages/library`: elements and sections as `Spec` trees with local
styles that read only the tokens named in `src/tokens.ts` (the tests enforce it, with
accessibility and the no-script rule). Templates are data in `src/templates/list.ts`;
`buildTemplate` turns one into a document through commands (its plain buttons are instances of
the starter component Button), the Studio's "New site" and
`POST /_api/sites` (`apps/engine/src/new-site.ts`) use it, and `templates/<id>/` is written from
it by `bun packages/library/scripts/templates.ts` (a test fails when the folders fall behind).
Its browser tests have a config of their own: `bunx playwright test -c playwright.library.config.ts`.

## Working rules

- Runtime and package manager: **Bun** (`bun install`, `bun add` inside the package folder).
  Packages export TypeScript source directly (`"exports": {".": "./src/index.ts"}`); there is no
  build step between packages. Imports use the `.ts` extension.
- TypeScript is strict with `noUncheckedIndexedAccess`. No `any` in public APIs.
- Tests: Vitest, beside the code as `*.test.ts`. Use fast-check property tests for anything with
  an algebra (round trips, inverses, convergence). `fc.assert` is asynchronous: always
  `await` it, or a failing property passes.
- Before finishing: `bun run check` (type check, Biome, tests) must pass.
  `bunx biome check --write <path>` fixes formatting.
- Comments say why, not what. No dead code, no TODO stubs that pretend to work.
- Do not edit `packages/schema` casually: it is the contract everything else depends on.
- Windows is a first-class platform: use `node:path`, never hard-code `/` in file-system paths
  (site-relative paths inside the model are always POSIX).
- Commit only when asked.
