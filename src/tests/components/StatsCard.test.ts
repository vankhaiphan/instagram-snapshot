import { render, screen } from "@testing-library/vue"
import { describe, expect, it } from "vitest"
import StatsCard from "../../dashboard/components/StatsCard.vue"
import { i18n } from "../../i18n"
import { MegaByte, UnitStep } from "../../constants/time"

function renderStatsCard(props: { trackedUserCount: number, totalSnapshots: number, storageUsedBytes: number }) {
  return render(StatsCard, { props, global: { plugins: [i18n] } })
}

describe("StatsCard", () => {
  it("renders no stray/empty mustache output", () => {
    const { container } = renderStatsCard({ trackedUserCount: 3, totalSnapshots: 42, storageUsedBytes: 0 })
    // A stray `{{}}` (or any unresolved mustache) renders as literal text in
    // the DOM — this is the regression test for that reference bug.
    expect(container.textContent).not.toMatch(/\{\{.*\}\}/)
  })

  it("displays the tracked user count and total snapshots", () => {
    renderStatsCard({ trackedUserCount: 3, totalSnapshots: 42, storageUsedBytes: 0 })
    expect(screen.getByText("3")).toBeTruthy()
    expect(screen.getByText("42")).toBeTruthy()
  })

  it("formats storage under 1MB in KB", () => {
    renderStatsCard({ trackedUserCount: 0, totalSnapshots: 0, storageUsedBytes: 512 * UnitStep })
    expect(screen.getByText("512 KB")).toBeTruthy()
  })

  it("formats storage at or above 1MB in MB", () => {
    renderStatsCard({ trackedUserCount: 0, totalSnapshots: 0, storageUsedBytes: 2.5 * MegaByte })
    expect(screen.getByText("2.5 MB")).toBeTruthy()
  })
})
