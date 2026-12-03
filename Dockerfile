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
ARG BUILD_SHA=dev
ARG BUILD_DATE

ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL
ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
ENV BUILD_SHA=$BUILD_SHA
ENV BUILD_DATE=$BUILD_DATE
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_OPTIONS="--max-old-space-size=4096"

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
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    intel-media-va-driver-non-free \
    libva-drm2 \
    libva2 \
    vainfo \
    curl \
    # Dépendances pour sharp (optimisation images Next.js)
    libvips-dev \
    && rm -rf /var/lib/apt/lists/*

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
