// Post-build step for `make build-firefox`: rewrites the manifest that Vite
// wrote into dist/ so Firefox will load the same bundle. Run from the repo root.
import { readFileSync, writeFileSync } from "fs"

const BUILT_MANIFEST = "./dist/manifest.json"
const JSON_INDENT = 2

// Firefox identifies the add-on by this gecko id rather than by a public key.
const firefoxSettings = {
  gecko: {
    id: "instagram-snapshot@local",
    strict_min_version: "142.0",
    data_collection_permissions: { required: ["none"] },
  },
}

/** Applies every Firefox-specific change to the parsed manifest, in place. */
function adaptForFirefox(manifest) {
  // Firefox runs the background as an event page, so the worker file becomes a script list.
  const background = manifest.background
  const workerFile = background?.service_worker
  if (workerFile) {
    background.scripts = [workerFile]
    delete background.service_worker
  }

  // `use_dynamic_url` is a Chromium-only field on web-accessible resources.
  for (const resourceGroup of manifest.web_accessible_resources ?? []) {
    delete resourceGroup.use_dynamic_url
  }

  // The public `key` only exists to fix the Chromium extension id; the gecko id replaces it.
  delete manifest.key

  manifest.browser_specific_settings = firefoxSettings
}

const builtManifest = JSON.parse(readFileSync(BUILT_MANIFEST, "utf8"))
adaptForFirefox(builtManifest)
writeFileSync(BUILT_MANIFEST, JSON.stringify(builtManifest, null, JSON_INDENT))
console.log("Firefox manifest written to dist/.")
