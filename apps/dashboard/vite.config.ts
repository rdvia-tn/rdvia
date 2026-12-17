import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Served under /app/ of the landing page's site: one address for the whole product (ADR-0018). The router
  // (src/lib/base.ts) and the asset URLs follow this value.
  base: "/app/",
  plugins: [react(), tailwindcss()],
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  build: {
    sourcemap: true,
    chunkSizeWarningLimit: 600, // the Firebase chunk (Auth + Firestore + Functions, modular) is ~585 kB minified
    rolldownOptions: {
      output: {
        // Long-lived vendor chunks: app releases do not invalidate the cached Firebase and React code.
        codeSplitting: {
          groups: [
            { name: "firebase", test: /node_modules[\\/](?:\.pnpm[\\/])?(?:@firebase|firebase)/ },
            {
              name: "react",
              test: /node_modules[\\/](?:\.pnpm[\\/])?(?:react|react-dom|react-router|scheduler)[@\\/]/,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
