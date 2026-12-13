import { createPinia, setActivePinia } from "pinia"
import { defineComponent } from "vue"
import { beforeEach, describe, expect, it } from "vitest"
import { useModalStore } from "../../stores/modal.store"

const FakeContent = defineComponent({ render: () => null })

beforeEach(() => {
  setActivePinia(createPinia())
})

describe("useModalStore", () => {
  it("starts closed", () => {
    const store = useModalStore()
    expect(store.isOpen).toBe(false)
    expect(store.content).toBeNull()
  })

  it("openModal opens with the given content and props", () => {
    const store = useModalStore()
    store.openModal(FakeContent, { userId: "u1" })

    expect(store.isOpen).toBe(true)
    expect(store.content).toBe(FakeContent)
    expect(store.props).toEqual({ userId: "u1" })
  })

  it("closeModal resets everything", () => {
    const store = useModalStore()
    store.openModal(FakeContent, { userId: "u1" })
    store.closeModal()

    expect(store.isOpen).toBe(false)
    expect(store.content).toBeNull()
    expect(store.props).toEqual({})
  })

  it("closeModal is a no-op while isLoading is true", () => {
    const store = useModalStore()
    store.openModal(FakeContent, {})
    store.setLoading(true)
    store.closeModal()

    expect(store.isOpen).toBe(true)
  })

  it("a callback prop can report a result back to the opener", () => {
    const store = useModalStore()
    let reported: string | null = null

    store.openModal(FakeContent, { onSave: (value: string) => { reported = value } })
    ;(store.props.onSave as (value: string) => void)("saved-value")

    expect(reported).toBe("saved-value")
  })
})
