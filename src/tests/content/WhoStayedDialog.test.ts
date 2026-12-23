import { fireEvent, render, screen } from "@testing-library/vue"
import { createPinia, setActivePinia } from "pinia"
import { beforeEach, describe, expect, it } from "vitest"
import WhoStayedDialog from "../../content/WhoStayedDialog.vue"
import { i18n } from "../../i18n"
import { useUIStore } from "../../stores/ui.store"

const pinia = createPinia()

function person(id: number) {
  return { id: String(id), username: `user${id}`, fullName: `User ${id}`, avatarURL: "" }
}

function ask(maxStillThere = 1, minStillThere = 0, confirmed: string[] = []) {
  const store = useUIStore()
  const answer = store.askWhoStayed(
    { list: "followers", candidates: [person(1), person(2), person(3)], maxStillThere, minStillThere, confirmed },
    "tracked",
  )
  render(WhoStayedDialog, { global: { plugins: [i18n, pinia] } })
  return answer
}

beforeEach(() => {
  setActivePinia(pinia)
  i18n.global.locale.value = "en"
  useUIStore().answerQuestion(null)
})

describe("WhoStayedDialog", () => {
  it("lists the missing people and saves the ticked ones as still there", async () => {
    const answer = ask()
    await screen.findByRole("dialog")
    expect(screen.getByText("@user1")).toBeTruthy()
    expect(screen.getByText("0 still there, 3 left.")).toBeTruthy()

    await fireEvent.click(screen.getAllByRole("checkbox")[1])
    expect(screen.getByText("1 still there, 2 left.")).toBeTruthy()
    await fireEvent.click(screen.getByRole("button", { name: "Save snapshot" }))

    await expect(answer).resolves.toEqual(["2"])
    expect(useUIStore().question).toBeNull()
  })

  it("won't save more ticked than the count leaves room for", async () => {
    ask(1)
    const boxes = await screen.findAllByRole("checkbox")
    await fireEvent.click(boxes[0])
    await fireEvent.click(boxes[1])

    expect(screen.getByText("Tick at most 1: the profile count has no room for more.")).toBeTruthy()
    expect((screen.getByRole("button", { name: "Save snapshot" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("won't save fewer ticked than the count requires", async () => {
    ask(2, 1)
    await screen.findByRole("dialog")
    expect((screen.getByRole("button", { name: "Save snapshot" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("starts with whoever the checks found ticked, and keeps them ticked", async () => {
    const answer = ask(2, 1, ["1"])
    const boxes = await screen.findAllByRole("checkbox") as HTMLInputElement[]
    expect(boxes[0].checked).toBe(true)
    expect(boxes[0].disabled).toBe(true)
    expect(screen.getByText("Found still following by the automatic checks")).toBeTruthy()
    expect(screen.getByText("1 still there, 2 left.")).toBeTruthy()

    await fireEvent.click(boxes[2])
    await fireEvent.click(screen.getByRole("button", { name: "Save snapshot" }))
    await expect(answer).resolves.toEqual(["1", "3"])
  })

  it("answers null when the person chooses to save nothing", async () => {
    const answer = ask()
    await fireEvent.click(await screen.findByRole("button", { name: "Save nothing" }))
    await expect(answer).resolves.toBeNull()
  })
})
