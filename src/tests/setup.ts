import "fake-indexeddb/auto"
import { vi } from "vitest"
import { mockBrowser } from "./mock-browser"

vi.mock("webextension-polyfill", () => ({ default: mockBrowser }))
