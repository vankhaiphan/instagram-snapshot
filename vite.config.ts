import path from "path"
import { defineConfig } from "vitest/config"
import vue from "@vitejs/plugin-vue"
import tailwindcss from "@tailwindcss/vite"
import Icons from "unplugin-icons/vite"
import IconsResolver from "unplugin-icons/resolver"
import Components from "unplugin-vue-components/vite"
import { crx, ManifestV3Export } from "@crxjs/vite-plugin"
import manifest from "./public/manifest.json" with { type: "json" }

const DEV_PORT = 5173

// Minimum coverage, in percent, applied to every metric.
const COVERAGE_FLOOR = 60

// Vite warns about chunks above 500 kB by default, a figure meant for pages
// served over a network. An extension loads its files from disk, and the lazily
// loaded activity chart (tree-shaken ECharts core, zrender and the line chart)
// already weighs about 512 kB on its own. 600 kB leaves room for that chunk
// while still flagging anything else that grows past it.
const CHUNK_WARNING_KB = 600

const extensionManifest: ManifestV3Export = manifest

// Icons are used as <i-fa6-solid-...> components and resolved on demand.
const iconComponents = Components({
  dts: "src/components.d.ts",
  resolvers: [IconsResolver({ prefix: "i", enabledCollections: ["fa6-solid"] })],
})

export default defineConfig({
  plugins: [
    vue(),
    Icons({ compiler: "vue3", autoInstall: true, defaultClass: "inline-block" }),
    tailwindcss({ optimize: { minify: true } }),
    iconComponents,
    crx({ manifest: extensionManifest }),
  ],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
  server: {
    port: DEV_PORT,
    strictPort: true,
    hmr: { port: DEV_PORT },
    watch: { ignored: ["**/node_modules/**", "**/coverage/**"] },
  },
  build: {
    chunkSizeWarningLimit: CHUNK_WARNING_KB,
    // The popup and dashboard pages; crx picks up the manifest's own entries.
    rollupOptions: {
      input: { popup: "popup.html", dashboard: "dashboard.html" },
    },
  },
  test: {
    environment: "happy-dom",
    globals: true,
    setupFiles: ["./src/tests/setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      exclude: ["node_modules/**", "src/tests/**", "*.config.*", "public/**"],
      thresholds: {
        lines: COVERAGE_FLOOR,
        functions: COVERAGE_FLOOR,
        branches: COVERAGE_FLOOR,
        statements: COVERAGE_FLOOR,
      },
    },
  },
})
