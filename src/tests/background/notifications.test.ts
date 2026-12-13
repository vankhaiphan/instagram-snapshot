import { beforeEach, describe, expect, it } from "vitest"
import { setDueBadgeCount, showNotification } from "../../background/notifications"
import { mockBrowser, resetMockBrowser } from "../mock-browser"

beforeEach(() => {
  resetMockBrowser()
})

describe("showNotification", () => {
  it("creates a basic notification with the given message", async () => {
    await showNotification("3 tracked profiles are due for a snapshot.")

    expect(mockBrowser.notifications.create).toHaveBeenCalledTimes(1)
    const [, options] = mockBrowser.notifications.create.mock.calls[0]
    expect(options).toMatchObject({
      type: "basic",
      title: "InstagramSnapshot",
      message: "3 tracked profiles are due for a snapshot.",
    })
  })

  it("does not throw if the notifications API rejects", async () => {
    mockBrowser.notifications.create.mockRejectedValueOnce(new Error("permission denied"))
    await expect(showNotification("hello")).resolves.toBeUndefined()
  })
})

describe("setDueBadgeCount", () => {
  it("sets the badge text to the count when > 0", async () => {
    await setDueBadgeCount(3)
    expect(mockBrowser.action.setBadgeText).toHaveBeenCalledWith({ text: "3" })
    expect(mockBrowser.action.setBadgeBackgroundColor).toHaveBeenCalled()
  })

  it("clears the badge text when count is 0", async () => {
    await setDueBadgeCount(0)
    expect(mockBrowser.action.setBadgeText).toHaveBeenCalledWith({ text: "" })
    expect(mockBrowser.action.setBadgeBackgroundColor).not.toHaveBeenCalled()
  })

  it("does not throw if the action API rejects", async () => {
    mockBrowser.action.setBadgeText.mockRejectedValueOnce(new Error("no action context"))
    await expect(setDueBadgeCount(1)).resolves.toBeUndefined()
  })
})
