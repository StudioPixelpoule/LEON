# -----------------------------------------------------------------------------
# DOCKERFILE MULTI-STAGE - Build complet pour CI/CD
# Stage 1: Build Next.js
# Stage 2: Runtime optimisé avec FFmpeg
# -----------------------------------------------------------------------------

# ============================================
# STAGE 1: Builder - Compilation Next.js
# ============================================
FROM node:20-alpine AS builder

WORKDIR /app

# Variables de build (passées par GitHub Actions)
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
# Where errors go (deploy.yml passes the NEXT_PUBLIC_SENTRY_DSN secret): written
# into the browser, server and middleware code by `next build`, like Supabase's
ARG NEXT_PUBLIC_SENTRY_DSN
ARG BUILD_SHA=dev
ARG BUILD_DATE

ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL
ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
ENV NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN
ENV BUILD_SHA=$BUILD_SHA
ENV BUILD_DATE=$BUILD_DATE
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_OPTIONS="--max-old-space-size=4096"
# Error reporting to Sentry: only this image sends (lib/sentry-switch.ts).
# Build stage on purpose: `next build` writes the value into the browser, server
# and middleware code. Any other build (GitHub's tests, a computer) sends nothing.
ENV NEXT_PUBLIC_LEON_SENTRY=on

# Copie des fichiers de dépendances
COPY package*.json ./

# Installation des dépendances
RUN npm ci --ignore-scripts

# Copie du fichier build-info (créé par GitHub Actions, invalide le cache)
COPY build-info.json ./

# Copie du code source
COPY . .

# Build Next.js en mode standalone
RUN npm run build

# ============================================
# STAGE 2: Runner - Image de production
# ============================================
FROM node:20-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
ENV PCLOUD_LOCAL_PATH=/leon/media/films
ENV HLS_TEMP_DIR=/tmp/leon-hls
ENV TRANSCODED_DIR=/leon/transcoded
# Background work (SÉCURITÉ-TESTS): folder watch, conversions, fillings, clean-ups,
# enrichments and timers start only in this image, i.e. on the NAS. Any server
# started elsewhere (GitHub's tests, a computer) only answers requests.
# Runtime stage only: `next build` above never starts them.
ENV LEON_BACKGROUND_JOBS=on
# Friday digest (COURRIELS-2b): only LEON on the NAS sends it, never a server started elsewhere
# (it also needs LEON_BACKGROUND_JOBS=on)
ENV EMAIL_DIGEST_SCHEDULER=on

# Installation de FFmpeg, drivers VAAPI et dépendances sharp
# The full Intel media driver (intel-media-va-driver-non-free, from Debian's
# non-free component) replaces the free one: it adds GPU image processing
# (VideoProc: scaling on the GPU) and the full encoder, measured on the NAS on
# 2026-12-02. The two packages conflict, so only the non-free one is installed.
# The build fails if the "Components: main" line is not found, rather than
# silently installing without non-free.
RUN grep -q '^Components: main$' /etc/apt/sources.list.d/debian.sources \
    && sed -i 's/^Components: main$/Components: main non-free/' /etc/apt/sources.list.d/debian.sources \
    && grep -q '^Components: main non-free$' /etc/apt/sources.list.d/debian.sources

# Intel OpenCL driver (intel-opencl-icd, from Debian's main component, with the
# ocl-icd loader): HDR tone mapping on the GPU (tonemap_opencl, frames shared
# with VAAPI through hwmap). Probed on the NAS on 2026-12-03: without it,
# OpenCL reports "No such device"; with it, the HD Graphics 500 is found and
# the full GPU chain runs on Dune 2 (4K HDR). See TRANSCODAGE-5 in DECISIONS.md.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    intel-media-va-driver-non-free \
    intel-opencl-icd \
    ocl-icd-libopencl1 \
    libva-drm2 \
    libva2 \
    vainfo \
    curl \
    # Dépendances pour sharp (optimisation images Next.js)
    libvips-dev \
    && rm -rf /var/lib/apt/lists/*

# Fail the build, rather than ship an image that silently converts HDR films on
# the CPU only, if the Intel OpenCL driver is not registered with the loader
# or if FFmpeg lacks a filter of the HDR chains (GPU: hwmap, tonemap_opencl;
# CPU fallback: zscale, tonemap).
RUN test -s /etc/OpenCL/vendors/intel.icd \
    && dpkg-query -W -f='${Status}\n' intel-opencl-icd ocl-icd-libopencl1 | grep -c '^install ok installed$' | grep -qx 2 \
    && ffmpeg -hide_banner -filters > /tmp/ffmpeg-filters.txt \
    && for f in hwmap tonemap_opencl zscale tonemap; do grep -q " $f " /tmp/ffmpeg-filters.txt || { echo "FFmpeg filter missing: $f"; exit 1; }; done \
    && rm /tmp/ffmpeg-filters.txt

# Installer sharp pour l'optimisation d'images Next.js en mode standalone
RUN npm install --os=linux --cpu=x64 sharp

# Création de l'utilisateur non-root
RUN groupadd --gid 1001 leon && \
    useradd --uid 1001 --gid leon --shell /bin/bash --create-home leon

# Création des dossiers nécessaires
RUN mkdir -p /leon/media/films && \
    mkdir -p /leon/transcoded && \
    mkdir -p /tmp/leon-hls && \
    chown -R leon:leon /leon && \
    chown -R leon:leon /tmp/leon-hls

# Copie des fichiers compilés depuis le builder
COPY --from=builder --chown=leon:leon /app/public ./public
COPY --from=builder --chown=leon:leon /app/.next/standalone ./
COPY --from=builder --chown=leon:leon /app/.next/static ./.next/static

# Watchtower pre-update hook (postpones the update while somebody is watching)
COPY --from=builder --chown=leon:leon /app/scripts/pre-update.sh ./scripts/pre-update.sh

# Permissions
RUN chown -R leon:leon /app && chmod 755 /app/scripts/pre-update.sh

# Read by Watchtower when WATCHTOWER_LIFECYCLE_HOOKS=true: the script runs in
# the running container before each update; exit code 75 postpones the update
# to the next poll. Timeout is in minutes (the script itself gives up after 10 s).
LABEL com.centurylinklabs.watchtower.lifecycle.pre-update="/app/scripts/pre-update.sh"
LABEL com.centurylinklabs.watchtower.lifecycle.pre-update-timeout="1"

USER leon

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD curl -f http://localhost:3000/api/health || exit 1

CMD ["node", "server.js"]
