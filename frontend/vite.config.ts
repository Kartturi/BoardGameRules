/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// CONCEPT: [System Design] Dev Reverse Proxy vs Cross-Origin Build Config
// Proxying /api and /health to the FastAPI backend during local development mirrors how
// Nginx reverse-proxies /api in containerized deployments, avoiding hardcoded hostnames
// while still allowing VITE_API_BASE_URL overrides for cross-origin environments.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:8080",
        changeOrigin: true,
      },
      "/health": {
        target: "http://localhost:8080",
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    globals: false,
    css: false,
  },
});
