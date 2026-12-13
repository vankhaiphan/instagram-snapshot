// Single import point for the WebExtension API, so every context (and the test
// setup, which mocks "webextension-polyfill") goes through the same object.
import webExtensionApi from "webextension-polyfill"

export const browser = webExtensionApi
