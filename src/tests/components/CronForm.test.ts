import { render, screen } from "@testing-library/vue"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import CronForm from "../../dashboard/components/CronForm.vue"
import { i18n } from "../../i18n"
import type { TrackedUser } from "../../types/database"

const trackedUsers: TrackedUser[] = [
  { id: "u1", username: "alice", fullName: "Alice", avatarURL: "", updatedAt: 0, snapshotCount: 1, lastSnapshot: 1 },
]

function renderForm(props: Record<string, unknown> = {}) {
  const onSave = vi.fn()
  const utils = render(CronForm, {
    props: { trackedUsers, onSave, ...props },
    global: { plugins: [i18n] },
  })
  return { ...utils, onSave }
}

describe("CronForm", () => {
  it("disables Save until a user is selected", () => {
    renderForm()
    expect((screen.getByRole("button", { name: /Save/i }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("enables Save once a user is selected with a valid default interval", async () => {
    renderForm({ cronUid: "u1" })
    expect((screen.getByRole("button", { name: /Save/i }) as HTMLButtonElement).disabled).toBe(false)
  })

  it("disables Save and shows an error for an out-of-range interval", async () => {
    renderForm({ cronUid: "u1" })
    const input = screen.getByRole("spinbutton") as HTMLInputElement
    await userEvent.clear(input)
    await userEvent.type(input, "0")

    expect((screen.getByRole("button", { name: /Save/i }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/at least 1/i)).toBeTruthy()
  })

  it("calls onSave with the selected uid and interval, then closes", async () => {
    const { emitted, onSave } = renderForm({ cronUid: "u1" })
    await userEvent.click(screen.getByRole("button", { name: /Save/i }))

    expect(onSave).toHaveBeenCalledWith("u1", 24)
    expect(emitted().close).toBeTruthy()
  })

  it("hides the user picker (shows the fixed user) when editing an existing schedule", () => {
    renderForm({ cronUid: "u1", editingCron: true })
    expect(screen.queryByRole("combobox")).toBeNull()
    expect(screen.getByText("Alice")).toBeTruthy()
  })
})
