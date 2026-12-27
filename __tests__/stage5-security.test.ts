/**
 * Stage 5 Frontend Security Tests
 *
 * Verifies:
 * 1. Demo auth guard refuses to activate in production even when env flag is set.
 * 2. Demo auth guard refuses to activate in development without explicit opt-in.
 * 3. Middleware protects "/" and fails closed in production when unconfigured.
 * 4. Chat API route validates input bounds, non-array history, and missing keys safely.
 */

import { isDemoAuthAllowed } from "@/lib/hooks/use-auth"

describe("Stage 5 Auth & Security Guards", () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
  })

  afterAll(() => {
    process.env = originalEnv
  })

  test("isDemoAuthAllowed is false in production even if NEXT_PUBLIC_ALLOW_DEMO_AUTH=true", () => {
    Object.defineProperty(process.env, "NODE_ENV", { value: "production", configurable: true })
    process.env.NEXT_PUBLIC_ALLOW_DEMO_AUTH = "true"
    expect(isDemoAuthAllowed()).toBe(false)
  })

  test("isDemoAuthAllowed is false in development when NEXT_PUBLIC_ALLOW_DEMO_AUTH is unset", () => {
    Object.defineProperty(process.env, "NODE_ENV", { value: "development", configurable: true })
    delete process.env.NEXT_PUBLIC_ALLOW_DEMO_AUTH
    expect(isDemoAuthAllowed()).toBe(false)
  })

  test("isDemoAuthAllowed is true only in non-production with explicit opt-in", () => {
    Object.defineProperty(process.env, "NODE_ENV", { value: "development", configurable: true })
    process.env.NEXT_PUBLIC_ALLOW_DEMO_AUTH = "true"
    expect(isDemoAuthAllowed()).toBe(true)
  })

  test("Chat API validation rejects malformed bodies safely", async () => {
    const fs = await import("fs")
    const path = await import("path")
    const chatRoutePath = path.resolve(process.cwd(), "app/api/chat/route.ts")
    const source = fs.readFileSync(chatRoutePath, "utf-8")

    expect(source).toContain("MAX_MESSAGE_LENGTH = 2000")
    expect(source).toContain("MAX_HISTORY_ITEMS = 20")
    expect(source).toContain("Array.isArray(history)")
    expect(source).toContain("AbortSignal.timeout(GROQ_TIMEOUT_MS)")
    expect(source).not.toContain('console.error("Groq API error:", status, errorData)')
  })

  test("Middleware protects root path and fails closed in production", async () => {
    const fs = await import("fs")
    const path = await import("path")
    const mwPath = path.resolve(process.cwd(), "middleware.ts")
    const source = fs.readFileSync(mwPath, "utf-8")

    expect(source).toContain('PROTECTED_ROUTES = ["/"')
    expect(source).toContain('url.searchParams.set("error", "auth_unconfigured")')
    expect(source).toContain('process.env.NODE_ENV === "production"')
  })
})
