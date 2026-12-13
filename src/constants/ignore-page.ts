/**
 * Top-level instagram.com paths that belong to the site itself. When the first
 * segment of the URL is one of these, the page is not a profile and the
 * segment must not be read as a username.
 */
export const IGNORE_PAGES = [
  // Feeds and browsing
  "explore",
  "reels",
  "stories",
  "p",
  // Messaging and alerts
  "direct",
  "notifications",
  // Account, security and support pages
  "accounts",
  "challenge",
  "your_activity",
  "privacy",
  "help",
]
