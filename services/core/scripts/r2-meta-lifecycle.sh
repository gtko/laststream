#!/usr/bin/env bash
set -euo pipefail

BUCKET="${META_BUCKET:-lastaddon-meta}"

npx wrangler r2 bucket lifecycle add "$BUCKET" expire-meta-v2 meta/v2/ --expire-days 365
npx wrangler r2 bucket lifecycle add "$BUCKET" expire-meta-v1-movie meta/movie/ --expire-days 60
npx wrangler r2 bucket lifecycle add "$BUCKET" expire-meta-v1-series meta/series/ --expire-days 60
npx wrangler r2 bucket lifecycle add "$BUCKET" expire-cache-v2 cache/v2/ --expire-days 90

npx wrangler r2 bucket lifecycle list "$BUCKET"
