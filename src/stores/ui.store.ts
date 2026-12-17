import { defineStore } from "pinia"
import type { WhoStayedQuestion } from "../utils/instagram"

export type NotifyType = "success" | "error" | "info"

/** How long a toast stays up when the caller doesn't say. */
const TOAST_LIFETIME_MS = 3000

interface UIState {
  loading: boolean
  progress: { target: string, loaded: number }
  isNotifyVisible: boolean
  notifyMessage: string
  notifyType: NotifyType
  notifyTimeoutId: ReturnType<typeof setTimeout> | null
  /** The open "who is still there?" question, if a snapshot is waiting on one. */
  question: (WhoStayedQuestion & { username: string }) | null
}

/** Settles the open question's promise. Kept outside the state: a function isn't reactive data. */
let settleQuestion: ((answer: string[] | null) => void) | null = null

const idleProgress = (): UIState["progress"] => ({ target: "", loaded: 0 })

/** Cancels a pending auto-hide, if there is one, and forgets its handle. */
function cancelAutoHide(state: UIState): void {
  if (state.notifyTimeoutId === null) return
  clearTimeout(state.notifyTimeoutId)
  state.notifyTimeoutId = null
}

/** State behind the overlay the content script draws in its shadow root: the progress bar and a single toast. */
export const useUIStore = defineStore("ui", {
  state: (): UIState => ({
    loading: false,
    progress: idleProgress(),
    isNotifyVisible: false,
    notifyMessage: "",
    notifyType: "info",
    notifyTimeoutId: null,
    question: null,
  }),
  actions: {
    /** Turning loading off also clears the progress figures. */
    setLoading(isLoading: boolean) {
      this.loading = isLoading
      if (isLoading) return
      this.progress = idleProgress()
    },

    setLoadingProgress(loaded: number, target: string) {
      this.progress = { target, loaded }
    },

    /** Shows `message`, replacing any toast still on screen, and hides it after `duration` ms. */
    showNotification(message: string, type: NotifyType = "info", duration = TOAST_LIFETIME_MS) {
      cancelAutoHide(this)
      this.$patch({ notifyMessage: message, notifyType: type, isNotifyVisible: true })
      this.notifyTimeoutId = setTimeout(() => {
        this.hideNotification()
      }, duration)
    },

    /**
     * Opens the question and resolves with the ids picked as still there, or
     * null when the person cancels. A question still open is cancelled first.
     */
    askWhoStayed(question: WhoStayedQuestion, username: string): Promise<string[] | null> {
      settleQuestion?.(null)
      this.question = { ...question, username }
      return new Promise((resolve) => {
        settleQuestion = resolve
      })
    },

    answerQuestion(answer: string[] | null) {
      const settle = settleQuestion
      settleQuestion = null
      this.question = null
      settle?.(answer)
    },

    hideNotification() {
      this.isNotifyVisible = false
      cancelAutoHide(this)
    },
  },
})
