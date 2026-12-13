import { createPinia } from "pinia"
import { render, screen, waitFor } from "@testing-library/vue"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { mockBrowser, resetMockBrowser } from "../mock-browser"

const mockDb = {
  getTrackedUser: vi.fn(),
}
vi.mock("../../utils/database", () => ({ database: mockDb }))

const { default: Popup } = await import("../../popup/Popup.vue")
const { i18n } = await import("../../i18n")
const { ActionType } = await import("../../constants/actions")

function renderPopup() {
  return render(Popup, {
    global: {
      plugins: [createPinia(), i18n],
    },
  })
}

beforeEach(() => {
  resetMockBrowser()
  mockDb.getTrackedUser.mockResolvedValue(null)
})

describe("Popup", () => {
  it("shows the no-profile message when the active tab isn't an Instagram profile", async () => {
    mockBrowser.tabs.query.mockResolvedValue([{ id: 1, url: "https://example.com" }])

    renderPopup()

    await waitFor(() => expect(screen.getByText(/Open an Instagram profile/i)).toBeTruthy())
  })

  it("shows the username and a disabled button while the user id is still resolving", async () => {
    mockBrowser.tabs.query.mockResolvedValue([{ id: 1, url: "https://www.instagram.com/alice/" }])
    mockBrowser.tabs.sendMessage.mockImplementation(() => new Promise(() => {})) // never resolves

    renderPopup()

    await waitFor(() => expect(screen.getByText("@alice")).toBeTruthy())
    const button = screen.getByRole("button", { name: /Checking current tab/i }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it("shows tracked-user stats and enables the button once the uid resolves", async () => {
    mockBrowser.tabs.query.mockResolvedValue([{ id: 1, url: "https://www.instagram.com/alice/" }])
    mockBrowser.tabs.sendMessage.mockResolvedValue({ success: true, payload: "42" })
    mockDb.getTrackedUser.mockResolvedValue({
      id: "42",
      username: "alice",
      fullName: "Alice",
      avatarURL: "",
      updatedAt: 0,
      snapshotCount: 3,
      lastSnapshot: Date.now(),
    })

    renderPopup()

    await waitFor(() => expect(screen.getByText(/3 snapshots/i)).toBeTruthy())
    const button = screen.getByRole("button", { name: /Take Snapshot/i }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
  })

  it("shows 'not tracked yet' for a resolved profile with no snapshot history", async () => {
    mockBrowser.tabs.query.mockResolvedValue([{ id: 1, url: "https://www.instagram.com/alice/" }])
    mockBrowser.tabs.sendMessage.mockResolvedValue({ success: true, payload: "42" })
    mockDb.getTrackedUser.mockResolvedValue(null)

    renderPopup()

    await waitFor(() => expect(screen.getByText(/Not tracked yet/i)).toBeTruthy())
  })

  it("clicking Take Snapshot locks the user and messages the content script", async () => {
    mockBrowser.tabs.query.mockResolvedValue([{ id: 1, url: "https://www.instagram.com/alice/" }])
    mockBrowser.tabs.sendMessage.mockImplementation(async (_tabId: number, msg: { type: string }) => {
      if (msg.type === ActionType.GET_USER_INFO) return { success: true, payload: "42" }
      return { success: true }
    })

    renderPopup()
    const button = await screen.findByRole("button", { name: /Take Snapshot/i })
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))

    await userEvent.click(button)

    await waitFor(() => {
      expect(mockBrowser.tabs.sendMessage).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          type: ActionType.TAKE_SNAPSHOT,
          payload: { uid: "42", username: "alice" },
        }),
      )
    })
  })

  it("disables the button and shows a force-unlock link once locked", async () => {
    mockBrowser.tabs.query.mockResolvedValue([{ id: 1, url: "https://www.instagram.com/alice/" }])
    mockBrowser.tabs.sendMessage.mockImplementation(async (_tabId: number, msg: { type: string }) => {
      if (msg.type === ActionType.GET_USER_INFO) return { success: true, payload: "42" }
      return { success: true }
    })

    renderPopup()
    const button = await screen.findByRole("button", { name: /Take Snapshot/i })
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(button)

    await waitFor(() => expect(screen.getByRole("button", { name: /Processing/i })).toHaveProperty("disabled", true))
    expect(screen.getByText(/Force unlock/i)).toBeTruthy()
  })
})
