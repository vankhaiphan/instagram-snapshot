import { vi } from "vitest"

// Stand-in for `webextension-polyfill` in tests (installed by setup.ts). Only
// the parts of the WebExtension API this extension touches are present, each
// as a vi.fn() that tests can program and inspect.

type StorageQuery = string | string[] | Record<string, unknown> | null

/** Turns any accepted `get` argument into the list of keys it asks for. */
function requestedKeys(query: string | string[] | Record<string, unknown>): string[] {
  if (typeof query === "string") return [query]
  if (Array.isArray(query)) return query
  return Object.keys(query)
}

/** An in-memory `storage.local`/`storage.session` lookalike, plus a `reset` hook for tests. */
function fakeStorageArea() {
  const data = new Map<string, unknown>()

  return {
    get: vi.fn(async (query?: StorageQuery) => {
      const keys = query == null ? [...data.keys()] : requestedKeys(query)
      return Object.fromEntries(keys.filter(key => data.has(key)).map(key => [key, data.get(key)]))
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(items)) data.set(key, value)
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      for (const key of [keys].flat()) data.delete(key)
    }),
    clear: vi.fn(async () => {
      data.clear()
    }),
    reset: () => data.clear(),
  }
}

/** `{ addListener }` for an event the code under test only subscribes to. */
const eventStub = () => ({ addListener: vi.fn() })

const fakeSession = fakeStorageArea()
const fakeLocal = fakeStorageArea()

export const mockBrowser = {
  storage: {
    session: fakeSession,
    local: fakeLocal,
  },
  runtime: {
    onInstalled: eventStub(),
    onStartup: eventStub(),
    onMessage: eventStub(),
    sendMessage: vi.fn(),
    openOptionsPage: vi.fn(),
    getURL: vi.fn((resource: string) => `chrome-extension://test-extension-id/${resource}`),
  },
  i18n: {
    getUILanguage: vi.fn(() => "en-US"),
  },
  alarms: {
    onAlarm: eventStub(),
    create: vi.fn(),
    clear: vi.fn(),
  },
  notifications: { create: vi.fn() },
  action: {
    setBadgeText: vi.fn(),
    setBadgeBackgroundColor: vi.fn(),
  },
  tabs: {
    query: vi.fn(),
    sendMessage: vi.fn(),
  },
  declarativeNetRequest: { updateDynamicRules: vi.fn() },
  downloads: { download: vi.fn() },
}

/** Empties both storage areas and wipes every mock's recorded calls. Call it from `beforeEach`. */
export function resetMockBrowser(): void {
  fakeSession.reset()
  fakeLocal.reset()
  vi.clearAllMocks()
}
