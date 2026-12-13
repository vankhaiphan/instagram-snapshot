// Entry point of the full-page dashboard (dashboard.html). The root component
// is wrapped so a render crash shows a reload prompt rather than a blank tab.
import "../assets/style.css"
import { createApp } from "vue"
import { createPinia } from "pinia"
import { i18n } from "../i18n"
import { withErrorBoundary } from "../utils/error-boundary"
import Dashboard from "./Dashboard.vue"

const dashboardRoot = withErrorBoundary(Dashboard)

createApp(dashboardRoot).use(createPinia()).use(i18n).mount("#app")
