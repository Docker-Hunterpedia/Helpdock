# syntax=docker/dockerfile:1
#
# One image, two roles (ARCHITECTURE §3): `APP_ROLE=api` serves HTTP and the
# admin SPA, `APP_ROLE=worker` drains the queues. Same code, same config, one
# entry point.
#
# Build it from the repository root, not from this directory:
#   docker build -f docker/Dockerfile -t helpdock:dev .
#
# Nothing here downloads a binary for a fixed architecture, so `docker buildx
# build --platform linux/amd64,linux/arm64` works without a second recipe.

ARG NODE_IMAGE=node:24-bookworm-slim

# --- deps: the whole workspace's dependencies, cached on the lockfile ---------
FROM ${NODE_IMAGE} AS deps
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CI=1
WORKDIR /repo
RUN corepack enable

# `pnpm fetch` populates the store from the lockfile alone, so every layer below
# it is reused until a dependency actually changes. `package.json` comes with it
# because corepack reads `packageManager` from it to pick the pnpm version.
#
# `trustLockfile` skips pnpm's supply-chain verification of the lockfile, which
# is a network round trip per entry and took sixteen minutes on the first build
# here. It is not skipped anywhere else: a developer's `pnpm install` and the CI
# step that runs before this image is built both verify the very same lockfile,
# and this build resolves nothing of its own. The setting is appended to the
# copy inside the image and never to the file in the repository; `COPY . .`
# below puts the repository's own version back.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# `patchedDependencies` in pnpm-workspace.yaml names files here.
COPY patches ./patches
RUN printf '\ntrustLockfile: true\n' >> pnpm-workspace.yaml && pnpm fetch

COPY . .
RUN pnpm install --frozen-lockfile --offline --trust-lockfile

# --- build: compile every workspace, then prune to what the api runs ----------
FROM deps AS build
WORKDIR /repo

# `apps/helpcenter` is still a placeholder whose `build` is a `tsc` over one
# file; `apps/widget` builds `dist/widget.js`, its lazy chunks and its fonts
# with Vite, and the api serves them (M4-01). The product website is built and
# deployed by pages.yml, not shipped in the image, and the docs it renders are
# not in the build context.
RUN pnpm exec turbo run build --filter='!@helpdock/website'

# `pnpm deploy` writes a self-contained tree: the api's own files plus the
# production dependency graph, with the workspace packages copied in rather than
# symlinked out of the monorepo. pnpm 12 needs no `injectWorkspacePackages` and
# no `--legacy` for it.
RUN pnpm --filter @helpdock/api --prod deploy /out

# --- runtime -----------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime

# ffmpeg normalises voice notes and takes video posters (ARCHITECTURE §9).
# ARCHITECTURE §1 names a static binary; Debian's package is what M0 installs,
# because it is multi-arch without a per-architecture download. Swapping it for
# a pinned static build is an M1 decision, when the media pipeline lands.
RUN apt-get update \
  && apt-get install --no-install-recommends --yes ffmpeg \
  && rm -rf /var/lib/apt/lists/*

# A fixed uid so a bind-mounted volume has predictable ownership.
RUN groupadd --gid 10001 helpdock \
  && useradd --uid 10001 --gid 10001 --create-home --shell /usr/sbin/nologin helpdock

WORKDIR /app
COPY --from=build /out ./
# The admin SPA the api serves at `/` on the admin host (ARCHITECTURE §3).
COPY --from=build /repo/apps/admin/dist ./admin
# The chat widget the api serves at `/widget.js` to customers' sites (M4-01).
COPY --from=build /repo/apps/widget/dist ./widget

ENV NODE_ENV=production \
    ADMIN_DIST_DIR=/app/admin \
    WIDGET_DIST_DIR=/app/widget \
    PORT=3000
# `APP_ROLE` is deliberately not defaulted: Compose sets it per service, and a
# worker that silently started an HTTP listener would be a hard thing to notice.

USER helpdock
EXPOSE 3000

# There is no curl in the slim image, and Node has fetch. A worker has no
# listener, so `docker-compose.yml` disables this check for that service.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health`).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

# `--import` preloads the OpenTelemetry SDK. An instrumentation works by
# replacing the exports of the module it patches, so it has to run before
# anything has imported `http`, `fastify` or `ioredis` (ARCHITECTURE §14).
# Nothing is traced unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set, so this costs a
# module load and nothing else.
ENTRYPOINT ["node", "--import", "./dist/observability/instrumentation.js", "dist/main.js"]

# Last, so a version or a commit change rebuilds only this layer.
ARG HELPDOCK_VERSION=0.0.0
# The commit the image was built from, shown on the admin System page. Without
# it the page says `unknown`, which is true rather than wrong.
ARG HELPDOCK_GIT_SHA=unknown
ENV HELPDOCK_GIT_SHA=${HELPDOCK_GIT_SHA}
LABEL org.opencontainers.image.title="Helpdock" \
      org.opencontainers.image.description="Open-source, self-hosted customer support platform." \
      org.opencontainers.image.source="https://github.com/Docker-Hunterpedia/Helpdock" \
      org.opencontainers.image.documentation="https://github.com/Docker-Hunterpedia/Helpdock/blob/main/docs/guides/install.md" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.version="${HELPDOCK_VERSION}" \
      org.opencontainers.image.revision="${HELPDOCK_GIT_SHA}"
