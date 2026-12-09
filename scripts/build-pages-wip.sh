#!/usr/bin/env bash
# Builds the test site for Cloudflare Pages (wip.binventory.arsystems.dev).
# Pages "advanced mode": static files + a bundled _worker.js in dist-pages/.
set -euo pipefail
cp .env.wip .env.production.local
npx opennextjs-cloudflare build
rm -rf dist-pages .wrangler-bundle
npx wrangler deploy --dry-run --env wip --outdir .wrangler-bundle
mkdir -p dist-pages
cp -R .open-next/assets/. dist-pages/
cp .wrangler-bundle/worker.js dist-pages/_worker.js
# Static files skip the worker; everything else goes through it.
cat > dist-pages/_routes.json <<'JSON'
{ "version": 1, "include": ["/*"], "exclude": ["/_next/static/*", "/icons/*", "/favicon.ico", "/sw.js", "/offline.html", "/*.svg"] }
JSON
rm -rf .wrangler-bundle
echo "Pages output ready in dist-pages/"
