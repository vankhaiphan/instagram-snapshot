// Entry point of the toolbar popup page (popup.html).
import "../assets/style.css"
import { createApp } from "vue"
import { createPinia } from "pinia"
import { i18n } from "../i18n"
import Popup from "./Popup.vue"

createApp(Popup).use(createPinia()).use(i18n).mount("#app")
