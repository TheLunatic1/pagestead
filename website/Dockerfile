# The product's own website, for a host that builds from this repo (render.yaml).
# Build it from the root of the repo:  docker build -f website/Dockerfile .

# The Rust toolbox. A stage of its own, so it is built again only when it changes.
FROM oven/bun:1.5.0-debian AS bun
FROM rust:1-bookworm AS toolbox
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN rustup target add wasm32-unknown-unknown
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates crates
COPY apps/desktop/src-tauri apps/desktop/src-tauri
RUN bun crates/wasm-kit/build.ts

# The Studio, its demo, the packs, and the program with all of it inside.
FROM oven/bun:1.5.0-debian AS build
WORKDIR /src
COPY . .
COPY --from=toolbox /src/packages/wasm-kit/pkg packages/wasm-kit/pkg
RUN bun install --frozen-lockfile
RUN bun run --cwd apps/canvas build && bun run --cwd apps/editor build
RUN bun scripts/try-demo.ts && bun scripts/packs.ts
RUN bun apps/engine/src/main.ts build website --target server --out /out

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install --yes --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN useradd --system --uid 10001 --home-dir /app --shell /usr/sbin/nologin cms
WORKDIR /app
COPY --from=build --chown=cms /out/pagestead /app/pagestead
COPY --from=build --chown=cms /out/site /app/site
COPY website/start.sh /app/start.sh
RUN chmod 755 /app/pagestead /app/start.sh
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["/app/start.sh"]
