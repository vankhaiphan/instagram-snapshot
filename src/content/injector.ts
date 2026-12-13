import { createApp } from "vue"
import { createPinia } from "pinia"
import overlayCss from "../assets/style.css?inline"
import ContentMasterLayer from "./ContentMasterLayer.vue"
import { useUIStore } from "../stores/ui.store"
import { i18n } from "../i18n"
import { createLogger } from "../utils/logger"

const logger = createLogger("Injector")

/** Element id of the overlay host; also how a second injection on the same page is detected. */
const OVERLAY_HOST_ID = "isnap-host"
/** Largest 32-bit z-index, so Instagram's own layers never cover the overlay. */
const TOPMOST_LAYER = "2147483647"

type UIStore = ReturnType<typeof useUIStore>

/**
 * A full-viewport host that lets clicks pass through to the page. Only the
 * overlay's own cards opt back into pointer events.
 */
function buildHost(): HTMLDivElement {
  const host = document.createElement("div")
  host.id = OVERLAY_HOST_ID
  Object.assign(host.style, { position: "fixed", inset: "0", pointerEvents: "none", zIndex: TOPMOST_LAYER })
  return host
}

/** Fills a shadow root with the app stylesheet plus an empty container for Vue, and returns that container. */
function prepareShadowRoot(shadow: ShadowRoot): HTMLDivElement {
  const sheet = document.createElement("style")
  sheet.textContent = overlayCss

  const container = document.createElement("div")
  Object.assign(container.style, { width: "100%", height: "100%", pointerEvents: "none" })

  shadow.append(sheet, container)
  return container
}

/**
 * Puts the progress/toast overlay on the page inside a shadow root, so neither
 * Instagram's CSS nor ours leaks across. This happens at most once per page:
 * a later call returns undefined. On success it returns the overlay's UI store,
 * which content.ts uses to drive what the overlay shows.
 */
export function setupOverlay(): UIStore | undefined {
  if (document.getElementById(OVERLAY_HOST_ID) !== null) return undefined

  const host = buildHost()
  const container = prepareShadowRoot(host.attachShadow({ mode: "open" }))

  const overlayPinia = createPinia()
  const overlayApp = createApp(ContentMasterLayer).use(overlayPinia).use(i18n)
  const store = useUIStore(overlayPinia)
  overlayApp.mount(container)

  document.body.appendChild(host)
  logger.debug("Overlay mounted")
  return store
}
