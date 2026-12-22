#!/bin/bash

# Exit on error
set -euo pipefail

TIMESTAMP=$(date +"%Y-%m-%d %H:%M:%S")
echo "[${TIMESTAMP}] Starting Vercel build process..."

# Install dependencies using pnpm (project uses pnpm)
echo "[${TIMESTAMP}] Installing dependencies..."
pnpm install --frozen-lockfile

# Generate Prisma client with the pinned CLI in node_modules.
# `npx prisma` can download the newest major when the local binary is missing,
# and Prisma 7 rejects `url` in schema.prisma (P1012).
echo "[${TIMESTAMP}] Generating Prisma client..."
./node_modules/.bin/prisma generate

if [[ "${VERCEL_ENV:-}" == "preview" && -z "${DATABASE_URL:-}" ]]; then
  echo "Read-only preview, skipping database setup."
else
  # Run migrations (skip if fails)
  echo "[${TIMESTAMP}] Running database migrations..."
  NODE_ENV=production ./node_modules/.bin/prisma migrate deploy || echo "[${TIMESTAMP}] Migrations skipped."

  # Seed the database with products — opt-in only. Seeding writes catalog
  # rows, so it must never run implicitly against a shared/production DB.
  if [[ "${SEED_ON_BUILD:-false}" == "true" ]]; then
    echo "[${TIMESTAMP}] Seeding database with products (SEED_ON_BUILD=true)..."
    NODE_ENV=production ./node_modules/.bin/prisma db seed || echo "[${TIMESTAMP}] Seeding failed or skipped."
  else
    echo "[${TIMESTAMP}] Skipping database seed (set SEED_ON_BUILD=true to enable)."
  fi
fi

# Build Next.js app
echo "[${TIMESTAMP}] Building Next.js app..."
pnpm run build

# Postbuild
if grep -q "postbuild" package.json; then
  echo "[${TIMESTAMP}] Running postbuild script..."
  pnpm run postbuild
fi

if [ ! -d ".next" ]; then
  echo "❌ Build failed: .next directory not found!"
  exit 1
fi

echo "[${TIMESTAMP}] ✅ Build completed successfully!"
