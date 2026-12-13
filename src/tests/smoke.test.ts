import { describe, expect, it } from "vitest"
import { createLogger } from "../utils/logger"

describe("scaffold smoke test", () => {
  it("runs in the vitest + happy-dom environment", () => {
    expect(typeof document).toBe("object")
  })

  it("creates a logger without throwing", () => {
    expect(() => createLogger("Smoke")).not.toThrow()
  })
})
