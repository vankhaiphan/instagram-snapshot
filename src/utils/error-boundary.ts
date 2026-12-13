import { h, render, type Component, type ComponentOptions, type VNode } from "vue"
import { createLogger } from "./logger"

const logger = createLogger("ErrorBoundary")

/** The minimal screen shown in place of a crashed page: a message and a reload button. */
function crashNotice(): VNode {
  const reloadButton = h(
    "button",
    { class: "px-4 py-2 rounded-lg bg-gray-100 text-gray-700", onClick: () => window.location.reload() },
    "Reload",
  )
  return h("div", { class: "p-6 text-center" }, [
    h("p", { class: "text-red-600 font-semibold mb-3" }, "Something went wrong."),
    reloadButton,
  ])
}

/**
 * Returns a copy of `component` that catches errors thrown while rendering
 * its tree. The error is logged and the page shows a reload prompt, rather
 * than going blank.
 */
export function withErrorBoundary(component: Component): ComponentOptions {
  const guarded: ComponentOptions = {
    ...(component as ComponentOptions),
    errorCaptured(error: unknown, instance, info: string) {
      logger.error("Component error", error, info)

      const mountedEl = (instance as { $el?: Element } | null)?.$el
      if (mountedEl instanceof Element) {
        render(crashNotice(), mountedEl.parentElement ?? mountedEl)
      }

      // Stop the error from propagating any further.
      return false
    },
  }
  return guarded
}
