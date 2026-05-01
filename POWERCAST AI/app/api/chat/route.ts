import { NextRequest, NextResponse } from "next/server"
import OpenAI from "openai"

/**
 * Powercast AI — Chat Assistant API Route
 *
 * Uses Groq (LLaMA-3) as the AI backend, accessed via the OpenAI-compatible SDK.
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

function getGroqClient(): OpenAI | null {
  const apiKey = process.env.GROQ_API_KEY

  if (!apiKey) {
    return null
  }

  return new OpenAI({
    apiKey,
    baseURL: "https://api.groq.com/openai/v1",
  })
}

const GROQ_MODEL = process.env.GROQ_MODEL || "llama3-8b-8192"

export async function POST(request: NextRequest) {
  try {
    const client = getGroqClient()

    // Check if API key is configured
    if (!client) {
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

    const body = await request.json()
    const { message, history = [] } = body

    if (!message || typeof message !== "string" || message.trim() === "") {
      return NextResponse.json(
        { error: "Invalid request", message: "Message is required and must be a non-empty string." },
        { status: 400 }
      )
    }

    // Build conversation messages for Groq (OpenAI format)
    const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
      {
        role: "system",
        content: SYSTEM_PROMPT,
      },
      // Include conversation history (max last 10 exchanges to avoid token limit)
      ...history.slice(-20).map((msg: { role: string; content: string }) => ({
        role: (msg.role === "user" ? "user" : "assistant") as "user" | "assistant",
        content: msg.content,
      })),
      // Current user message
      {
        role: "user",
        content: message.trim(),
      },
    ]

    const completion = await client.chat.completions.create({
      model: GROQ_MODEL,
      messages,
      temperature: 0.7,
      max_tokens: 1024,
      stream: false,
    })

    const aiResponse =
      completion.choices[0]?.message?.content ||
      "I apologize, but I couldn't generate a response. Please try again."

    return NextResponse.json({
      success: true,
      response: aiResponse,
      model: GROQ_MODEL,
      usage: completion.usage,
    })
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error"
    console.error("Chat API error:", errorMessage)

    // Handle Groq-specific errors
    if (errorMessage.includes("401") || errorMessage.includes("Unauthorized")) {
      return NextResponse.json(
        {
          error: "Invalid API key",
          message: "Your GROQ_API_KEY is invalid. Please check your .env.local file.",
        },
        { status: 401 }
      )
    }

    if (errorMessage.includes("429") || errorMessage.includes("Rate limit")) {
      return NextResponse.json(
        {
          error: "Rate limit",
          message: "Too many requests. Please wait a moment and try again.",
        },
        { status: 429 }
      )
    }

    return NextResponse.json(
      { error: "Server error", message: "An unexpected error occurred. Please try again." },
      { status: 500 }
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
    message: apiKey
      ? "Groq AI assistant is ready"
      : "Set GROQ_API_KEY in .env.local to enable AI chat",
  })
}
