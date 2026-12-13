/**
 * Every message type passed between the extension's contexts, plus the two
 * alarm names. The string values travel over `runtime.sendMessage` and are
 * stored as alarm names, so they must not change.
 */
export enum ActionType {
  // Content script -> background worker

  /**
   * An Instagram tab with a signed-in session has loaded. Its payload holds
   * request credentials that live in memory only and are never stored.
   */
  CONTENT_READY = "isnap-content-ready",
  /** Store a finished snapshot. */
  SAVE_SNAPSHOT = "isnap-save-snapshot",
  /**
   * Ask for the most recent follower/following lists of a uid together with the
   * profile counts saved alongside them. Comparing against these is how a
   * departure is told apart from an account Instagram simply didn't list.
   */
  GET_PREVIOUS_LISTS = "isnap-get-previous-lists",
  /** Upsert the names and avatars of many accounts at once. */
  BULK_UPSERT_USER_METADATA = "isnap-bulk-upsert-user-metadata",
  /** Upsert the name and avatar of the profile being viewed. */
  SAVE_USER_METADATA = "isnap-save-user-metadata",
  /** A manually started snapshot is over; free the lock held for its user. */
  SNAPSHOT_COMPLETE = "isnap-snapshot-complete",

  // Popup -> content script

  /** Look up the numeric user id behind a username, from the active tab. */
  GET_USER_INFO = "isnap-get-user-info",
  /** Start a manual snapshot for a uid/username pair that is already resolved. */
  TAKE_SNAPSHOT = "isnap-take-snapshot",

  // Alarm names (these never travel as runtime messages)

  /** Recurring check for schedules that have become due. */
  CHECK_DUE_CRONS = "isnap-check-due-crons",
  /** Optional automatic backup to the Downloads folder. */
  RUN_AUTO_BACKUP = "isnap-run-auto-backup",
}

/** The envelope every runtime message uses. */
export interface ExtensionMessage<T = unknown> {
  type: ActionType
  payload?: T
}

/** What a message handler answers: a success flag with either a payload or an error text. */
export interface ExtensionResponse<T = unknown> {
  success: boolean
  payload?: T
  error?: string
}
