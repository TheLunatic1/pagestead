# Contributing to Pagestead

Thank you for contributing to **Pagestead**!

## Development prerequisites

- [Bun](https://bun.sh) 1.5 or newer
- [Git](https://git-scm.com)
- A current stable [Rust](https://rustup.rs) toolchain with the `wasm32-unknown-unknown` target

## Local setup and workflow

1. Clone the repository and install:
   ```bash
   git clone https://github.com/TheLunatic1/pagestead.git
   cd pagestead
   bun install
   bun run setup
   ```
2. Start a site, in a folder outside this one:
   ```bash
   bun run dev ../my-site
   ```
3. Before you open a pull request, run the type check, the linter and the tests:
   ```bash
   bun run check
   ```
4. If you changed the Studio or the canvas, run the browser tests too:
   ```bash
   bunx playwright install chromium
   bun run e2e --project=chromium
   ```

[`docs/TESTING.md`](docs/TESTING.md) says what to try by hand. [`AGENTS.md`](AGENTS.md) explains how the code is laid out and which principles do not bend.

## Guidelines

- A document changes only through a registered command (`packages/commands`).
- The site format is people's data. A change to it must still read the old format and include a test that proves it.
- Add or update tests for new behaviour. Failure paths need tests as much as the happy path.
- Blocks in the built-in library use the site's tokens, need no script and are accessible; the tests check it.
- If you add a dependency, run `bun scripts/licenses.ts` to update [`THIRD-PARTY-LICENSES.txt`](THIRD-PARTY-LICENSES.txt).
- Keep claims checkable: describe what the code does, and do not describe unfinished work as done.
- Report security problems privately as described in [`SECURITY.md`](SECURITY.md), not in a public issue or pull request.

## License

By contributing you agree that your contribution is licensed under the [Apache License 2.0](LICENSE), as section 5 of that licence describes.
