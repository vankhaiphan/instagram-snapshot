import { render, screen, waitFor } from "@testing-library/vue"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { i18n } from "../../i18n"
import type { TrackedUser } from "../../types/database"

const mockIntegrity = {
  runIntegrityCheck: vi.fn(),
  isReportClean: vi.fn(),
}
vi.mock("../../utils/integrity", () => mockIntegrity)

const { default: IntegrityPanel } = await import("../../dashboard/components/IntegrityPanel.vue")

const trackedUsers: TrackedUser[] = [
  { id: "u1", username: "alice", fullName: "Alice", avatarURL: "", updatedAt: 0, snapshotCount: 1, lastSnapshot: 1 },
]

function renderPanel() {
  return render(IntegrityPanel, { props: { trackedUsers }, global: { plugins: [i18n] } })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("IntegrityPanel", () => {
  it("shows a clean summary when every report is clean", async () => {
    mockIntegrity.runIntegrityCheck.mockResolvedValue([{ uid: "u1" }])
    mockIntegrity.isReportClean.mockReturnValue(true)

    renderPanel()

    await waitFor(() => expect(screen.getByText(/1 tracked profile/i)).toBeTruthy())
  })

  it("lists problem users by their display name with the specific issues found", async () => {
    mockIntegrity.runIntegrityCheck.mockResolvedValue([
      { uid: "u1", hasCheckpoint: false, brokenChain: false, duplicateTimestamps: [] },
    ])
    mockIntegrity.isReportClean.mockReturnValue(false)

    renderPanel()

    await waitFor(() => expect(screen.getByText("Alice")).toBeTruthy())
    expect(screen.getByText(/No checkpoint found/i)).toBeTruthy()
  })

  it("shows a broken-chain message distinctly from a missing checkpoint", async () => {
    mockIntegrity.runIntegrityCheck.mockResolvedValue([
      { uid: "u1", hasCheckpoint: true, brokenChain: true, duplicateTimestamps: [] },
    ])
    mockIntegrity.isReportClean.mockReturnValue(false)

    renderPanel()

    await waitFor(() => expect(screen.getByText(/earliest snapshot isn't a checkpoint/i)).toBeTruthy())
    expect(screen.queryByText(/No checkpoint found/i)).toBeNull()
  })

  it("re-runs the check when the button is clicked", async () => {
    mockIntegrity.runIntegrityCheck.mockResolvedValue([])
    renderPanel()

    await waitFor(() => expect(mockIntegrity.runIntegrityCheck).toHaveBeenCalledTimes(1))
    await userEvent.click(screen.getByRole("button", { name: /Re-check/i }))

    await waitFor(() => expect(mockIntegrity.runIntegrityCheck).toHaveBeenCalledTimes(2))
  })

  it("falls back to the raw uid when no tracked-user match is found", async () => {
    mockIntegrity.runIntegrityCheck.mockResolvedValue([
      { uid: "unknown-uid", hasCheckpoint: false, brokenChain: false, duplicateTimestamps: [] },
    ])
    mockIntegrity.isReportClean.mockReturnValue(false)

    renderPanel()

    await waitFor(() => expect(screen.getByText("unknown-uid")).toBeTruthy())
  })
})
