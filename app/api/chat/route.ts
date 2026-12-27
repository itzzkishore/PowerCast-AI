import { NextRequest, NextResponse } from "next/server"
import { createRouteHandlerClient, isSupabaseConfigured } from "@/lib/supabase/server"

/**
 * Powercast AI — Chat Assistant API Route
 *
 * Uses Groq (LLaMA-3) as the AI backend via direct fetch (no SDK dependency).
 * Falls back to a graceful error message if GROQ_API_KEY is not configured.
 *
 * Required env variable: GROQ_API_KEY (set in .env.local)
 */

const SYSTEM_PROMPT = `You are Powercast AI Assistant — an expert in Indian power grid operations, energy forecasting, and optimization for the Southern Regional Grid and Tamil Nadu (TNEB).

You help users understand:
- Power plant operations: thermal, solar, wind, hydro, nuclear (Kudankulam)
- Tamil Nadu grid patterns: morning peak (9-11 AM), evening peak (6-9 PM)
- Monsoon-driven wind and solar generation patterns
- XGBoost load forecasting results and confidence intervals
- IEX electricity prices (INR/MWh) and merit order dispatch
- TNEB / SRLDC / POSOCO grid structure
- Optimization recommendations for energy portfolio management
- CSV data upload and model training guidance

Keep responses concise, practical, and specific to Indian energy context. 
If asked about something unrelated to power/energy, politely redirect to your expertise area.
Use MW, GW, INR/kWh units appropriate for Indian grid context.`

const GROQ_MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile"
const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions"

const MAX_MESSAGE_LENGTH = 2000
const MAX_HISTORY_ITEMS = 20
const MAX_HISTORY_ITEM_LENGTH = 2000
const MAX_CONTEXT_TEXT_LENGTH = 120
const GROQ_TIMEOUT_MS = 20000

function safeText(value: unknown, maxLen: number = MAX_CONTEXT_TEXT_LENGTH): string {
  if (typeof value !== "string") return ""
  return value.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLen)
}

function safeNumber(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null
  return String(value)
}

function isDemoChatAllowed(): boolean {
  return (
    process.env.NEXT_PUBLIC_ALLOW_DEMO_AUTH === "true" &&
    process.env.NODE_ENV !== "production"
  )
}

async function verifyChatAuth(request: NextRequest): Promise<{
  ok: boolean
  status?: number
  error?: string
  message?: string
}> {
  if (!isSupabaseConfigured) {
    if (isDemoChatAllowed()) {
      return { ok: true }
    }
    return {
      ok: false,
      status: process.env.NODE_ENV === "production" ? 401 : 503,
      error: "Authentication required",
      message:
        "Supabase authentication is not configured. Sign in or enable local demo mode in non-production development.",
    }
  }

  try {
    const supabase = await createRouteHandlerClient()
    if (!supabase) {
      return { ok: false, status: 503, error: "Auth unavailable", message: "Authentication service unavailable." }
    }

    const authHeader = request.headers.get("authorization")
    const bearerToken =
      authHeader && authHeader.toLowerCase().startsWith("bearer ")
        ? authHeader.slice(7).trim()
        : null

    const {
      data: { user },
      error,
    } = bearerToken
      ? await supabase.auth.getUser(bearerToken)
      : await supabase.auth.getUser()

    if (error || !user) {
      return {
        ok: false,
        status: 401,
        error: "Unauthorized",
        message: "A valid authenticated session is required to use the AI assistant.",
      }
    }

    return { ok: true }
  } catch {
    return {
      ok: false,
      status: 401,
      error: "Unauthorized",
      message: "Unable to verify authentication session.",
    }
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await verifyChatAuth(request)
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.error || "Unauthorized", message: auth.message || "Authentication required." },
        { status: auth.status || 401 }
      )
    }

    const apiKey = process.env.GROQ_API_KEY

    if (!apiKey) {
      return NextResponse.json(
        {
          error: "API key not configured",
          message:
            "The Groq API key is not set. Please add GROQ_API_KEY to your .env.local file. " +
            "Get a free key at https://console.groq.com",
        },
        { status: 503 }
      )
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json(
        { error: "Invalid request", message: "Request body must be valid JSON." },
        { status: 400 }
      )
    }

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid request", message: "Request body must be a JSON object." },
        { status: 400 }
      )
    }

    const { message, history = [], context = {} } = body as {
      message?: unknown
      history?: unknown
      context?: Record<string, unknown>
    }

    if (typeof message !== "string" || message.trim() === "") {
      return NextResponse.json(
        { error: "Invalid request", message: "Message is required and must be a non-empty string." },
        { status: 400 }
      )
    }

    if (message.trim().length > MAX_MESSAGE_LENGTH) {
      return NextResponse.json(
        {
          error: "Invalid request",
          message: `Message exceeds maximum allowed length of ${MAX_MESSAGE_LENGTH} characters.`,
        },
        { status: 400 }
      )
    }

    if (!Array.isArray(history)) {
      return NextResponse.json(
        { error: "Invalid request", message: "history must be an array." },
        { status: 400 }
      )
    }

    const sanitizedHistory: Array<{ role: "user" | "assistant"; content: string }> = []
    for (const item of history.slice(-MAX_HISTORY_ITEMS)) {
      if (!item || typeof item !== "object") continue
      const entry = item as { role?: unknown; content?: unknown }
      if (entry.role !== "user" && entry.role !== "assistant") continue
      if (typeof entry.content !== "string") continue
      const trimmed = entry.content.trim()
      if (!trimmed) continue
      sanitizedHistory.push({
        role: entry.role,
        content: trimmed.slice(0, MAX_HISTORY_ITEM_LENGTH),
      })
    }

    const safeCtx = context && typeof context === "object" ? context : {}
    const plantName = safeText(safeCtx.plantName)
    const plantType = safeText(safeCtx.plantType, 40)
    const capacity = safeNumber(safeCtx.capacity)
    const location =
      safeCtx.location && typeof safeCtx.location === "object"
        ? (safeCtx.location as Record<string, unknown>)
        : {}
    const metrics =
      safeCtx.inferenceMetrics && typeof safeCtx.inferenceMetrics === "object"
        ? (safeCtx.inferenceMetrics as Record<string, unknown>)
        : null
    const generatorCount = safeNumber(safeCtx.generatorCount) ?? "0"
    const totalGenCap = safeNumber(safeCtx.totalGeneratorCapacity) ?? "0"
    const csvFileName = safeText(safeCtx.csvFileName)
    const csvRowCount = safeNumber(safeCtx.csvRowCount)

    // Augment system prompt with sanitized, bounded project context
    const projectContextStr = plantName
      ? `\n\nCURRENT PROJECT CONTEXT:
         - Plant Name: ${plantName}
         - Type: ${plantType || "Unknown"}
         - Rated Capacity: ${capacity ?? "?"} MW
         - Location: ${safeText(location.name) || "Not specified"} (${safeNumber(location.latitude) ?? "?"}, ${safeNumber(location.longitude) ?? "?"})
         - Generator Units: ${generatorCount} units (${totalGenCap} MW total)
         - Forecast Status: ${safeCtx.forecastInitialized === true ? "ACTIVE" : "INACTIVE"}
         ${metrics ? `- Latest Metrics: Peak ${safeNumber(metrics.peakOutput) ?? "?"}MW, Avg Efficiency ${safeNumber(metrics.avgEfficiency) ?? "?"}%` : ""}
         ${csvFileName ? `- Data Source: ${csvFileName} (${csvRowCount ?? "?"} records)` : ""}`
      : "\n\n(No specific plant project is currently configured in the user session.)"

    // Build conversation messages for Groq (OpenAI-compatible format)
    interface ChatMessage {
      role: "system" | "user" | "assistant"
      content: string
    }

    const messages: ChatMessage[] = [
      {
        role: "system",
        content: SYSTEM_PROMPT + projectContextStr,
      },
      ...sanitizedHistory,
      {
        role: "user",
        content: message.trim(),
      },
    ]

    const groqResponse = await fetch(GROQ_API_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages,
        temperature: 0.7,
        max_tokens: 1024,
        stream: false,
      }),
      signal: AbortSignal.timeout(GROQ_TIMEOUT_MS),
    })

    if (!groqResponse.ok) {
      const errorData = await groqResponse.json().catch(() => ({}))
      const status = groqResponse.status

      if (status === 401) {
        return NextResponse.json(
          {
            error: "Invalid API key",
            message: "Your GROQ_API_KEY is invalid. Please check your .env.local file.",
          },
          { status: 401 }
        )
      }

      if (status === 429) {
        return NextResponse.json(
          {
            error: "Rate limit",
            message: "Too many requests. Please wait a moment and try again.",
          },
          { status: 429 }
        )
      }

      console.error("Groq API error:", status)
      return NextResponse.json(
        { error: "Groq API error", message: `Upstream AI service returned status ${status}.` },
        { status: 502 }
      )
    }

    const completion = await groqResponse.json()

    const aiResponse =
      completion.choices?.[0]?.message?.content ||
      "I apologize, but I couldn't generate a response. Please try again."

    return NextResponse.json({
      success: true,
      response: aiResponse,
      model: GROQ_MODEL,
      usage: completion.usage,
    })
  } catch (error: unknown) {
    const isTimeout = error instanceof Error && error.name === "TimeoutError"
    console.error("Chat API error:", isTimeout ? "upstream_timeout" : "internal_error")

    return NextResponse.json(
      {
        error: isTimeout ? "Gateway timeout" : "Server error",
        message: isTimeout
          ? "The AI service timed out. Please try again."
          : "An unexpected error occurred while processing the chat request.",
      },
      { status: isTimeout ? 504 : 500 }
    )
  }
}

// Health check endpoint
export async function GET() {
  const apiKey = process.env.GROQ_API_KEY

  return NextResponse.json({
    status: "ok",
    provider: "groq",
    model: GROQ_MODEL,
    apiConfigured: !!apiKey,
    authRequired: isSupabaseConfigured || !isDemoChatAllowed(),
    message: apiKey
      ? "Groq AI assistant is ready"
      : "Set GROQ_API_KEY in .env.local to enable AI chat",
  })
}
