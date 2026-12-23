import { render, screen } from "@testing-library/vue"
import { beforeEach, describe, expect, it } from "vitest"
import UserStatsGrid from "../../dashboard/components/UserStatsGrid.vue"
import { i18n } from "../../i18n"

function show(profileCounts: { followers: number | null, following: number | null } | null) {
  render(UserStatsGrid, {
    props: { currentFollowersCount: 561, currentFollowingCount: 302, profileCounts, totalSnapshots: 8, lastSnapshot: null },
    global: { plugins: [i18n] },
  })
}

beforeEach(() => {
  i18n.global.locale.value = "en"
})

describe("UserStatsGrid", () => {
  it("shows Instagram's counts, and the saved list's size where it's shorter", () => {
    show({ followers: 564, following: 302 })

    expect(screen.getByText("564")).toBeTruthy()
    expect(screen.getByText("302")).toBeTruthy()
    expect(screen.getAllByText(/on the saved list/)).toHaveLength(1)
    expect(screen.getByText("561 on the saved list (Instagram counts some it never lists)")).toBeTruthy()
  })

  it("falls back to the saved list's size when no count was recorded", () => {
    show(null)

    expect(screen.getByText("561")).toBeTruthy()
    expect(screen.queryByText(/on the saved list/)).toBeNull()
  })
})
