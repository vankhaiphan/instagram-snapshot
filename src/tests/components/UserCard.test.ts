import { render, screen } from "@testing-library/vue"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import UserCard from "../../dashboard/components/UserCard.vue"
import { i18n } from "../../i18n"
import { FALLBACK_AVATAR } from "../../utils/avatar"
import type { TrackedUser } from "../../types/database"

const user: TrackedUser = {
  id: "u1",
  username: "alice",
  fullName: "Alice Example",
  avatarURL: "https://cdninstagram.com/alice.jpg",
  updatedAt: 0,
  snapshotCount: 5,
  lastSnapshot: Date.now(),
}

function renderUserCard(overrides: Partial<TrackedUser> = {}) {
  return render(UserCard, { props: { user: { ...user, ...overrides } }, global: { plugins: [i18n] } })
}

describe("UserCard", () => {
  it("shows the full name, username, and snapshot count", () => {
    renderUserCard()
    expect(screen.getByText("Alice Example")).toBeTruthy()
    expect(screen.getByText("@alice")).toBeTruthy()
    expect(screen.getByText(/5 snapshots/)).toBeTruthy()
  })

  it("falls back to the username when fullName is empty", () => {
    renderUserCard({ fullName: "" })
    expect(screen.getAllByText("@alice").length).toBeGreaterThan(0)
  })

  it("swaps to the fallback avatar on image load error", async () => {
    renderUserCard()
    const img = screen.getByAltText("alice") as HTMLImageElement
    img.dispatchEvent(new Event("error"))
    expect(img.src).toBe(FALLBACK_AVATAR)
  })

  it("emits viewDetails when the card is clicked", async () => {
    const { emitted } = renderUserCard()
    await userEvent.click(screen.getByText("Alice Example"))
    expect(emitted().viewDetails).toEqual([["u1"]])
  })

  it("emits openProfile without also triggering viewDetails", async () => {
    const { emitted } = renderUserCard()
    await userEvent.click(screen.getByRole("button", { name: /Open profile/i }))
    expect(emitted().openProfile).toEqual([["alice"]])
    expect(emitted().viewDetails).toBeUndefined()
  })

  it("emits delete without also triggering viewDetails", async () => {
    const { emitted } = renderUserCard()
    await userEvent.click(screen.getByRole("button", { name: /Delete/i }))
    expect(emitted().delete).toEqual([["u1"]])
    expect(emitted().viewDetails).toBeUndefined()
  })
})
