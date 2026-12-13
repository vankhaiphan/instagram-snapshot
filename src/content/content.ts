import { ActionType, type ExtensionMessage } from "../constants/actions"
import { IGNORE_PAGES } from "../constants/ignore-page"
import { createRouteContentMessage, resolveUserId } from "./contentMessageRouter"
import { setupOverlay } from "./injector"
import { collectCredentials, pickProfileFullName } from "../utils/instagram"
import { createLogger } from "../utils/logger"
import { browser } from "../utils/polyfill"

const logger = createLogger("Content")

/** How long to wait for a profile header to appear before giving up on it. */
const HEADER_WAIT_MS = 10_000

const overlayStore = setupOverlay()

/** Sends a message to the background worker, logging (not throwing) a failed delivery. */
function notifyBackground(message: ExtensionMessage, failureNote: string): void {
  browser.runtime.sendMessage(message).catch(error => logger.warn(failureNote, error))
}

/** The username in the current URL, or null on pages that aren't a profile. */
function profileInUrl(): string | null {
  const [firstSegment] = window.location.pathname.split("/").filter(part => part.length > 0)
  if (firstSegment === undefined || IGNORE_PAGES.includes(firstSegment)) return null
  return firstSegment
}

/**
 * Tells the background worker this tab can talk to Instagram, so schedules
 * that are due can run here. Credentials are read straight from the page and
 * travel in the message only. Nothing happens when they can't be found
 * (logged out).
 */
function announceReady(): void {
  const credentials = collectCredentials()
  if (credentials === null) return
  notifyBackground({ type: ActionType.CONTENT_READY, payload: credentials }, "Failed to announce content-script readiness")
}

interface RenderedHeader {
  avatar: HTMLImageElement
  heading: Element
}

/** The avatar and username heading of the profile header, once both are rendered for `username`. */
function findHeaderFor(username: string): RenderedHeader | null {
  const avatar = document.querySelector<HTMLImageElement>("header img[alt]")
    ?? document.querySelector<HTMLImageElement>("header img")
  const heading = document.querySelector("header h2") ?? document.querySelector("header h1")
  if (avatar === null || heading === null) return null
  return heading.textContent?.trim() === username ? { avatar, heading } : null
}

/**
 * The display name shown under the username. Its position follows Instagram's
 * current markup: the block that comes after the heading's outer container.
 */
function displayNameText(heading: Element): string {
  const headingBlock = heading.closest("div")
  const outerBlock = headingBlock?.parentElement?.closest("div")
  return outerBlock?.nextElementSibling?.querySelector("span")?.textContent ?? ""
}

/**
 * Waits for the profile header to render, then stores the profile's display
 * name and avatar once. The selectors depend on Instagram's markup: if they
 * stop matching, the watch just times out quietly and nothing else breaks.
 */
function captureProfileHeader(username: string, uid: string): void {
  const watcher = new MutationObserver(() => {
    const header = findHeaderFor(username)
    if (header === null) return
    watcher.disconnect()

    const fullName = pickProfileFullName(document.head?.innerHTML ?? "", username, displayNameText(header.heading))
    notifyBackground(
      {
        type: ActionType.SAVE_USER_METADATA,
        payload: { id: uid, username, fullName, avatarURL: header.avatar.src },
      },
      "Failed to save profile metadata",
    )
  })

  watcher.observe(document.body, { subtree: true, childList: true })
  window.setTimeout(() => {
    watcher.disconnect()
    logger.debug(`Stopped waiting for the profile header of @${username} after ${HEADER_WAIT_MS}ms`)
  }, HEADER_WAIT_MS)
}

async function onProfileOpened(username: string): Promise<void> {
  const uid = await resolveUserId(username)
  if (uid) captureProfileHeader(username, uid)
}

/**
 * Instagram changes pages client-side, without a fresh load, so a change of
 * path is the only sign that the user opened another profile.
 */
function followNavigation(): void {
  let currentPath = window.location.pathname
  new MutationObserver(() => {
    const path = window.location.pathname
    if (path === currentPath) return
    currentPath = path

    const username = profileInUrl()
    if (username) void onProfileOpened(username)
  }).observe(document, { childList: true, subtree: true })
}

async function start(): Promise<void> {
  browser.runtime.onMessage.addListener(createRouteContentMessage(overlayStore))

  // Any instagram.com page carries the credentials, profile or not, so announce
  // right away and let due schedules catch up.
  announceReady()

  const username = profileInUrl()
  if (username) await onProfileOpened(username)

  followNavigation()
}

start().catch(error => logger.error("Content script init failed", error))
