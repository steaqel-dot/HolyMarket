import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" lets the build be served from any path (GitHub Pages, CDN, etc.).
export default defineConfig({
  base: "./",
  plugins: [react()],
  build: { target: "es2020", sourcemap: false },
});
