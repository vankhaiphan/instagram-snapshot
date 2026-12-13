/** A simple gray-circle placeholder — used when a user has no avatar URL yet, or their CDN URL has expired. */
export const FALLBACK_AVATAR =
  "data:image/svg+xml,"
  + encodeURIComponent(
    "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\">"
    + "<circle cx=\"32\" cy=\"32\" r=\"32\" fill=\"#9ca3af\"/>"
    + "<circle cx=\"32\" cy=\"24\" r=\"12\" fill=\"#e5e7eb\"/>"
    + "<path d=\"M8 58c4-14 16-22 24-22s20 8 24 22\" fill=\"#e5e7eb\"/>"
    + "</svg>",
  )
