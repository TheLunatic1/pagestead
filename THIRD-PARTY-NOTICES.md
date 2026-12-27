# Third-Party Notices

Pagestead itself is licensed under the Apache License 2.0 (see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE)). Its builds also contain the third-party components below, each under its own licence. Nothing here is legal advice.

## npm packages and Rust crates

Every package that Pagestead's apps depend on, with its licence text, is in [`THIRD-PARTY-LICENSES.txt`](THIRD-PARTY-LICENSES.txt). That file is made by `bun scripts/licenses.ts` from what is installed. For Rust it lists the crates of every platform and those used only while building, so it names more than any one build contains.

Almost all are under the MIT, Apache-2.0, BSD or ISC licences. Five crates (`cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext`, `selectors`) are under the Mozilla Public License 2.0. They are used unmodified; their source is on [crates.io](https://crates.io).

## Bun

- **What:** the JavaScript runtime. The `pagestead` executable contains a copy of it.
- **Upstream:** <https://github.com/oven-sh/bun>
- **Licence:** MIT. Bun statically links JavaScriptCore and other WebKit code, which is under the LGPL-2, and further libraries listed at <https://bun.com/docs/project/licensing>, where Bun also explains how to relink it with a changed JavaScriptCore.

## Geist and Geist Mono (fonts)

- **What:** the typefaces of the Studio and of the website.
- **Upstream:** <https://github.com/vercel/geist-font>
- **Licence:** SIL Open Font License 1.1. The text is in [`website/public/fonts/OFL.txt`](website/public/fonts/OFL.txt).

## Lucide (icons)

- **Upstream:** <https://github.com/lucide-icons/lucide>
- **Licence:** ISC; icons that came from the Feather project are under MIT.

## Fonts you add to a site

Fonts chosen in the Studio are downloaded from the [Fontsource](https://fontsource.org) packages into your site's folder. Each has its own open licence, which the Studio records in the site's settings.

## Names

The names and marks of other companies' products and services belong to their owners.
