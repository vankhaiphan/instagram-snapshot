import { render, screen } from "@testing-library/vue"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import Pagination from "../../dashboard/components/Pagination.vue"

describe("Pagination", () => {
  it("renders nothing when there's only one page", () => {
    const { container } = render(Pagination, { props: { currentPage: 1, totalPages: 1 } })
    expect(container.querySelector("button")).toBeNull()
  })

  it("renders a button per page and highlights the current one", () => {
    render(Pagination, { props: { currentPage: 2, totalPages: 3 } })
    expect(screen.getByRole("button", { name: "1" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "2" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "3" })).toBeTruthy()
  })

  it("disables prev on the first page and next on the last page", async () => {
    const { rerender } = render(Pagination, { props: { currentPage: 1, totalPages: 3 } })
    expect((screen.getByRole("button", { name: "‹" }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole("button", { name: "›" }) as HTMLButtonElement).disabled).toBe(false)

    await rerender({ currentPage: 3, totalPages: 3 })
    expect((screen.getByRole("button", { name: "›" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("emits update:currentPage when a page number is clicked", async () => {
    const { emitted } = render(Pagination, { props: { currentPage: 1, totalPages: 3 } })
    await userEvent.click(screen.getByRole("button", { name: "2" }))
    expect(emitted()["update:currentPage"]).toEqual([[2]])
  })

  it("does not emit for the already-current page", async () => {
    const { emitted } = render(Pagination, { props: { currentPage: 2, totalPages: 3 } })
    await userEvent.click(screen.getByRole("button", { name: "2" }))
    expect(emitted()["update:currentPage"]).toBeUndefined()
  })

  it("next/prev buttons step by one page", async () => {
    const { emitted } = render(Pagination, { props: { currentPage: 2, totalPages: 3 } })
    await userEvent.click(screen.getByRole("button", { name: "›" }))
    await userEvent.click(screen.getByRole("button", { name: "‹" }))
    expect(emitted()["update:currentPage"]).toEqual([[3], [1]])
  })
})
