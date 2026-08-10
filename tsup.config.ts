import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/server.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  clean: true,
  sourcemap: true,
  splitting: false,
  banner: { js: "#!/usr/bin/env node" },
  noExternal: ["@modelcontextprotocol/sdk", "@vectorize-io/hindsight-client", "zod"],
});
