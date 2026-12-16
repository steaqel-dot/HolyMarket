import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" lets the build be served from any path (GitHub Pages, CDN, etc.).
export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    target: "es2020",
    sourcemap: false,
    // holi.html: standalone playground for the 3D mascot (src/holi); the app itself is index.html
    rollupOptions: { input: { main: "index.html", holi: "holi.html" } },
  },
});
