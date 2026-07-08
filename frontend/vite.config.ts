import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// `define: { global: ... }` + el polyfill de Buffer en main.tsx cubren lo que
// @solana/web3.js espera de un entorno Node — el gotcha clásico de Vite+Solana.
export default defineConfig({
  plugins: [react()],
  define: {
    global: "globalThis",
  },
});
