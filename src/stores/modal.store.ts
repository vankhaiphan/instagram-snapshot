import { defineStore } from "pinia"
import { markRaw, type Component } from "vue"

interface ModalState {
  isOpen: boolean
  isLoading: boolean
  content: Component | null
  props: Record<string, unknown>
}

/**
 * The app has one modal at a time. The component to show is stored raw (not
 * made reactive). When the opener needs an answer back, it passes a callback
 * prop such as `onSave`, which keeps the result typed and spares the store a
 * "last result" field for the opener to watch.
 */
export const useModalStore = defineStore("modal", {
  state: (): ModalState => ({
    content: null,
    props: {},
    isOpen: false,
    isLoading: false,
  }),
  actions: {
    openModal(content: Component, props: Record<string, unknown> = {}) {
      this.$patch((state) => {
        state.content = markRaw(content)
        state.props = props
        state.isOpen = true
      })
    },

    /** Ignored while the modal reports it is busy, so a pending save can't be cut off. */
    closeModal() {
      if (this.isLoading) return
      this.$patch((state) => {
        state.content = null
        state.props = {}
        state.isOpen = false
      })
    },

    setLoading(isLoading: boolean) {
      this.$patch({ isLoading })
    },
  },
})
