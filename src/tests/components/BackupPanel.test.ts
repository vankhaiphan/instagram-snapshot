import { render, screen, waitFor } from "@testing-library/vue"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { i18n } from "../../i18n"

const mockBackup = {
  buildBackup: vi.fn(),
  serializeBackup: vi.fn(),
  importBackupWithSafetyNet: vi.fn(),
}
vi.mock("../../utils/backup", () => mockBackup)

const mockAutoBackup = {
  DEFAULT_AUTO_BACKUP_INTERVAL_HOURS: 24,
  MIN_AUTO_BACKUP_INTERVAL_HOURS: 1,
  MAX_AUTO_BACKUP_INTERVAL_HOURS: 168,
  getAutoBackupConfig: vi.fn(),
  setAutoBackupConfig: vi.fn(),
  syncAutoBackupAlarm: vi.fn(),
}
vi.mock("../../utils/autoBackup", () => mockAutoBackup)

const { default: BackupPanel } = await import("../../dashboard/components/BackupPanel.vue")

function renderPanel() {
  return render(BackupPanel, { global: { plugins: [i18n] } })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAutoBackup.getAutoBackupConfig.mockResolvedValue({ enabled: false, intervalHours: 24 })
  mockAutoBackup.setAutoBackupConfig.mockResolvedValue(undefined)
  mockAutoBackup.syncAutoBackupAlarm.mockResolvedValue(undefined)
  mockBackup.buildBackup.mockResolvedValue({ version: 1, exportedAt: 1, userMetadata: [], snapshots: [], crons: [] })
  mockBackup.serializeBackup.mockReturnValue('{"version":1}')
  // Patch just these two static methods (happy-dom's own URL constructor must
  // stay intact -- its anchor-click navigation simulation calls `new URL()`).
  URL.createObjectURL = vi.fn(() => "blob:fake")
  URL.revokeObjectURL = vi.fn()
  // happy-dom still simulates real navigation on an anchor click even with
  // `download` set; suppress it so it doesn't error trying to fetch "blob:fake".
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
})

describe("BackupPanel", () => {
  it("exports a backup on click", async () => {
    renderPanel()
    await userEvent.click(screen.getByRole("button", { name: /Export backup/i }))

    await waitFor(() => expect(mockBackup.buildBackup).toHaveBeenCalledTimes(1))
    expect(mockBackup.serializeBackup).toHaveBeenCalled()
    expect(URL.createObjectURL).toHaveBeenCalled()
  })

  it("imports a selected file and reports success", async () => {
    mockBackup.importBackupWithSafetyNet.mockResolvedValue({ version: 1, exportedAt: 1, userMetadata: [], snapshots: [], crons: [] })

    const { container, emitted } = renderPanel()
    const file = new File(['{"version":1}'], "backup.json", { type: "application/json" })
    const input = container.querySelector('input[type="file"]') as HTMLInputElement

    await userEvent.upload(input, file)

    await waitFor(() => expect(screen.getByText(/restored successfully/i)).toBeTruthy())
    expect(mockBackup.importBackupWithSafetyNet).toHaveBeenCalledWith('{"version":1}', expect.any(Function))
    expect(emitted().restored).toBeTruthy()
  })

  it("after a successful import, re-syncs the auto-backup alarm and shows the restored config", async () => {
    mockBackup.importBackupWithSafetyNet.mockImplementation(async () => {
      // The imported file turned auto-backup on.
      mockAutoBackup.getAutoBackupConfig.mockResolvedValue({ enabled: true, intervalHours: 6 })
      return { version: 2, exportedAt: 1, userMetadata: [], snapshots: [], crons: [], settings: [] }
    })

    const { container } = renderPanel()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    await userEvent.upload(input, new File(["{}"], "backup.json", { type: "application/json" }))

    await waitFor(() => expect(mockAutoBackup.syncAutoBackupAlarm).toHaveBeenCalledTimes(1))
    await waitFor(() => expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(true))
  })

  it("does not re-sync the alarm when import fails", async () => {
    mockBackup.importBackupWithSafetyNet.mockRejectedValue(new Error("not a valid backup"))

    const { container } = renderPanel()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    await userEvent.upload(input, new File(["garbage"], "backup.json", { type: "application/json" }))

    await waitFor(() => expect(screen.getByText(/not a valid backup/i)).toBeTruthy())
    expect(mockAutoBackup.syncAutoBackupAlarm).not.toHaveBeenCalled()
  })

  it("shows the error message when import fails", async () => {
    mockBackup.importBackupWithSafetyNet.mockRejectedValue(new Error("not a valid backup"))

    const { container } = renderPanel()
    const file = new File(["garbage"], "backup.json", { type: "application/json" })
    const input = container.querySelector('input[type="file"]') as HTMLInputElement

    await userEvent.upload(input, file)

    await waitFor(() => expect(screen.getByText(/not a valid backup/i)).toBeTruthy())
  })

  it("loads the current auto-backup config on mount", async () => {
    mockAutoBackup.getAutoBackupConfig.mockResolvedValue({ enabled: true, intervalHours: 48 })
    renderPanel()

    await waitFor(() => expect(screen.getByLabelText(/Every \(hours\)/i)).toBeTruthy())
    expect((screen.getByLabelText(/Every \(hours\)/i) as HTMLInputElement).value).toBe("48")
  })

  it("toggling auto-backup on calls setAutoBackupConfig", async () => {
    renderPanel()
    const checkbox = await screen.findByRole("checkbox")
    await userEvent.click(checkbox)

    await waitFor(() =>
      expect(mockAutoBackup.setAutoBackupConfig).toHaveBeenCalledWith({ enabled: true, intervalHours: 24 }),
    )
  })
})
