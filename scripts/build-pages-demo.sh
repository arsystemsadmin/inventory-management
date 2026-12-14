#!/usr/bin/env bash
# Builds the public demo site for Cloudflare Pages (demo.binventory.arsystems.dev).
# Pages "advanced mode": static files + a bundled _worker.js in dist/.
set -euo pipefail
cp .env.demo .env.production.local
npx opennextjs-cloudflare build
rm -rf dist .wrangler-bundle
npx wrangler deploy --dry-run --env demo --outdir .wrangler-bundle
mkdir -p dist
cp -R .open-next/assets/. dist/
cp .wrangler-bundle/worker.js dist/_worker.js
# Pages re-bundles _worker.js with an older wrangler that only accepts
# Node built-ins written as "node:xyz".
node -e '
const fs = require("fs"), f = "dist/_worker.js";
const mods = require("module").builtinModules.filter((m) => !m.startsWith("_") && !m.includes(":"));
const re = new RegExp(`(from\\s*|import\\(|require\\()"(${mods.join("|").replace(/\//g, "\\/")})"`, "g");
fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(re, (_, a, m) => `${a}"node:${m}"`));
'
# Static files skip the worker; everything else goes through it.
cat > dist/_routes.json <<'JSON'
{ "version": 1, "include": ["/*"], "exclude": ["/_next/static/*", "/icons/*", "/favicon.ico", "/sw.js", "/offline.html", "/*.svg"] }
JSON
rm -rf .wrangler-bundle
echo "Pages output ready in dist/"
