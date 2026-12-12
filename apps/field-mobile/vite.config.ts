import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * `VITE_IS_NATIVE_ANDROID` is replaced at build time with a boolean literal
 * (not a runtime env lookup). When building the Android bundle with
 * `VITE_IS_NATIVE_ANDROID=true`, the compiler folds `!import.meta.env...`
 * guards to a compile-time `false` and dead-code-eliminates every billing
 * branch — the Android build therefore contains zero billing code.
 */
const isNativeAndroid = process.env.VITE_IS_NATIVE_ANDROID === "true";

export default defineConfig({
  plugins: [react()],
  define: {
    "import.meta.env.VITE_IS_NATIVE_ANDROID": JSON.stringify(isNativeAndroid),
  },
  server: { port: 5174 },
  preview: { port: 5174 },
});
