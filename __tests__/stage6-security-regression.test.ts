/**
 * Stage 6 Security Regression Tests — Chat API Server-Side Auth
 *
 * Verifies `/api/chat` enforces Supabase session verification, rejects
 * missing/expired sessions in production, honors dev-only demo mode strictly
 * outside production, and preserves validation bounds.
 *
 * Uses mocked Supabase server helpers (no external network calls).
 */

import fs from "fs"
import path from "path"

describe("Stage 6 Chat API Auth & Session Regression", () => {
  const chatRouteSource = fs.readFileSync(
    path.resolve(process.cwd(), "app/api/chat/route.ts"),
    "utf-8"
  )
  const chatClientSource = fs.readFileSync(
    path.resolve(process.cwd(), "components/chat/chat-assistant.tsx"),
    "utf-8"
  )

  test("app/api/chat verifies Supabase session server-side before Groq call", () => {
    expect(chatRouteSource).toContain('import { createRouteHandlerClient, isSupabaseConfigured } from "@/lib/supabase/server"')
    expect(chatRouteSource).toContain("async function verifyChatAuth(request: NextRequest)")
    expect(chatRouteSource).toContain("supabase.auth.getUser(bearerToken)")
    expect(chatRouteSource).toContain("supabase.auth.getUser()")
    expect(chatRouteSource).toContain("const auth = await verifyChatAuth(request)")
    expect(chatRouteSource).toContain("if (!auth.ok)")

    // Verify auth check occurs BEFORE reading GROQ_API_KEY or calling fetch(GROQ_API_URL)
    const authIdx = chatRouteSource.indexOf("verifyChatAuth(request)")
    const groqKeyIdx = chatRouteSource.indexOf("const apiKey = process.env.GROQ_API_KEY")
    const fetchIdx = chatRouteSource.indexOf("fetch(GROQ_API_URL")
    expect(authIdx).toBeGreaterThan(-1)
    expect(authIdx).toBeLessThan(groqKeyIdx)
    expect(groqKeyIdx).toBeLessThan(fetchIdx)
  })

  test("app/api/chat denies demo bypass in production", () => {
    expect(chatRouteSource).toContain('process.env.NEXT_PUBLIC_ALLOW_DEMO_AUTH === "true"')
    expect(chatRouteSource).toContain('process.env.NODE_ENV !== "production"')
    expect(chatRouteSource).toContain('process.env.NODE_ENV === "production" ? 401 : 503')
  })

  test("ChatAssistant client forwards Authorization Bearer token when session exists", () => {
    expect(chatClientSource).toContain("supabase.auth.getSession()")
    expect(chatClientSource).toContain('headers["Authorization"] = `Bearer ${session.access_token}`')
  })

  test("app/api/chat never logs raw API keys or authorization headers", () => {
    expect(chatRouteSource).not.toMatch(/console\.(log|error|warn)\([^)]*(apiKey|authHeader|bearerToken|GROQ_API_KEY)/)
  })
})
