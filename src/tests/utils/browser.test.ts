import { beforeEach, describe, expect, it, vi } from "vitest"
import { getActiveTabId, sendMessageToActiveTab, sendMessageToActiveTabWithRetry } from "../../utils/browser"
import { mockBrowser, resetMockBrowser } from "../mock-browser"
import { ActionType, type ExtensionMessage } from "../../constants/actions"

const message: ExtensionMessage = { type: ActionType.GET_USER_INFO, payload: "alice" }

beforeEach(() => {
  resetMockBrowser()
  vi.useRealTimers()
})

describe("getActiveTabId", () => {
  it("returns the active tab's id", async () => {
    mockBrowser.tabs.query.mockResolvedValue([{ id: 42 }])
    await expect(getActiveTabId()).resolves.toBe(42)
  })

  it("returns null when there is no active tab", async () => {
    mockBrowser.tabs.query.mockResolvedValue([])
    await expect(getActiveTabId()).resolves.toBeNull()
  })
})

describe("sendMessageToActiveTab", () => {
  it("sends to the active tab and returns its response", async () => {
    mockBrowser.tabs.query.mockResolvedValue([{ id: 42 }])
    mockBrowser.tabs.sendMessage.mockResolvedValue({ success: true, payload: "123456" })

    const response = await sendMessageToActiveTab(message)

    expect(mockBrowser.tabs.sendMessage).toHaveBeenCalledWith(42, message)
    expect(response).toEqual({ success: true, payload: "123456" })
  })

  it("returns null when there is no active tab, without calling sendMessage", async () => {
    mockBrowser.tabs.query.mockResolvedValue([])
    await expect(sendMessageToActiveTab(message)).resolves.toBeNull()
    expect(mockBrowser.tabs.sendMessage).not.toHaveBeenCalled()
  })
})

describe("sendMessageToActiveTabWithRetry", () => {
  it("returns the response on the first successful attempt", async () => {
    mockBrowser.tabs.query.mockResolvedValue([{ id: 42 }])
    mockBrowser.tabs.sendMessage.mockResolvedValue({ success: true, payload: "123456" })

    const response = await sendMessageToActiveTabWithRetry(message)
    expect(response).toEqual({ success: true, payload: "123456" })
    expect(mockBrowser.tabs.sendMessage).toHaveBeenCalledTimes(1)
  })

  it("retries while the content script isn't ready yet, then succeeds", async () => {
    vi.useFakeTimers()
    mockBrowser.tabs.query.mockResolvedValue([{ id: 42 }])
    mockBrowser.tabs.sendMessage
      .mockRejectedValueOnce(new Error("Could not establish connection"))
      .mockRejectedValueOnce(new Error("Could not establish connection"))
      .mockResolvedValueOnce({ success: true, payload: "123456" })

    const promise = sendMessageToActiveTabWithRetry(message, { maxRetries: 5, retryDelayMs: 100, timeoutMs: 1000 })
    await vi.advanceTimersByTimeAsync(1000)
    const response = await promise

    expect(response).toEqual({ success: true, payload: "123456" })
    expect(mockBrowser.tabs.sendMessage).toHaveBeenCalledTimes(3)
  })

  it("throws after exhausting all retries", async () => {
    vi.useFakeTimers()
    mockBrowser.tabs.query.mockResolvedValue([{ id: 42 }])
    mockBrowser.tabs.sendMessage.mockRejectedValue(new Error("Could not establish connection"))

    const promise = sendMessageToActiveTabWithRetry(message, { maxRetries: 3, retryDelayMs: 50, timeoutMs: 500 })
    const assertion = expect(promise).rejects.toThrow("Could not establish connection")
    await vi.advanceTimersByTimeAsync(2000)
    await assertion

    expect(mockBrowser.tabs.sendMessage).toHaveBeenCalledTimes(3)
  })

  it("treats a falsy response as a failure worth retrying", async () => {
    vi.useFakeTimers()
    mockBrowser.tabs.query.mockResolvedValue([{ id: 42 }])
    mockBrowser.tabs.sendMessage.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ success: true })

    const promise = sendMessageToActiveTabWithRetry(message, { maxRetries: 3, retryDelayMs: 50, timeoutMs: 500 })
    await vi.advanceTimersByTimeAsync(1000)
    const response = await promise

    expect(response).toEqual({ success: true })
  })
})
