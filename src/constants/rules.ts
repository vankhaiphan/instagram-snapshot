import type Browser from "webextension-polyfill"

type Rule = Browser.DeclarativeNetRequest.Rule

/**
 * Avatar images come from Instagram's CDNs, which answer with a
 * `Cross-Origin-Resource-Policy` header that stops other origins from
 * embedding them. The popup and dashboard run on the extension's own origin,
 * so without rewriting that header their `<img>` tags would load nothing.
 */
function allowCrossOriginImages(id: number, cdnHost: string): Rule {
  return {
    id,
    priority: 1,
    condition: { resourceTypes: ["image"], urlFilter: `||${cdnHost}` },
    action: {
      type: "modifyHeaders",
      responseHeaders: [
        { operation: "set", header: "cross-origin-resource-policy", value: "cross-origin" },
        { operation: "set", header: "access-control-allow-origin", value: "*" },
      ],
    },
  }
}

/** Dynamic rules installed by the background worker (ids are replaced on every install). */
export const ExtensionRules: Rule[] = [
  allowCrossOriginImages(1, "cdninstagram.com"),
  allowCrossOriginImages(2, "fbcdn.net"),
]
