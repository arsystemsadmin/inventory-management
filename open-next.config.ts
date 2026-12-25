import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default {
  ...defineCloudflareConfig({}),
  // `npm run build` is the full Pages build (dist/ output), so OpenNext
  // must call the plain Next.js build directly to avoid recursing.
  buildCommand: "npm run build:next",
};
