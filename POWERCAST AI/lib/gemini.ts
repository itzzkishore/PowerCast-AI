import OpenAI from "openai"
import type { PortfolioData, Forecast, DispatchSetpoint, Scenario } from "./types"

// Initialize OpenAI client for Groq or standard OpenAI (based on config)
// Note: This requires GROQ_API_KEY environment variable in .env.local
const getOpenAIClient = () => {
  const apiKey = process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY
  
  if (!apiKey) {
    console.warn("No GROQ_API_KEY found, using mock data")
    return null
  }
  
  // Use Groq if GROQ_API_KEY exists, else standard OpenAI
  return new OpenAI({
    apiKey: apiKey,
    baseURL: process.env.GROQ_API_KEY ? "https://api.groq.com/openai/v1" : undefined,
  })
}

// Model defaults: LLaMA 3 8B is blazing fast for JSON on Groq
const MODEL_NAME = process.env.GROQ_API_KEY ? "llama3-8b-8192" : "gpt-3.5-turbo"

export async function generateForecast(portfolio: PortfolioData): Promise<Forecast> {
  const openai = getOpenAIClient()
  
  if (!openai) {
    // Fallback to mock for local development without keys
    return {
      timestamp: new Date(),
      netLoad: { p10: 3800, p50: 4100, p90: 4400 },
      pvGeneration: { p10: 50, p50: 250, p90: 450 },
      hydroFlexibility: 1200,
      balancingNeeds: { up: 150, down: 100 },
      confidence: "high",
      risks: ["Low reservoir levels at Laufenburg", "PV forecast uncertainty", "Grid congestion risk at Grimsel"],
      recommendations: [
        "Prepare pumping at Nant de Drance to capture PV surplus",
        "Maintain 200MW thermal reserve for balancing",
        "Monitor Grimsel inflow - risk of spillage if high rainfall",
      ],
    }
  }

  try {
    const plantData = portfolio.plants.map((p) => `${p.name}: ${p.output}/${p.capacity}MW`).join(", ")
    const hydroStatus = portfolio.plants
      .filter((p) => p.type === "hydro")
      .map((p) => `${p.name}: ${p.reservoirLevel}% full`)
      .join(", ")

    const response = await openai.chat.completions.create({
      model: MODEL_NAME,
      messages: [
        {
          role: "system",
          content: "You are the SwissFlex AI forecasting engine. Provide output strictly in JSON format as specified."
        },
        {
          role: "user",
          content: `Analyze this Swiss portfolio data:
PLANTS: ${plantData}
HYDRO RESERVOIRS: ${hydroStatus}
CURRENT LOAD: ${portfolio.totalLoad}MW
BALANCING PRICE: ${portfolio.balancingPrice}CHF/MWh

Provide probabilistic expectations for next 24h. Output valid JSON ONLY matching this format exactly:
{
  "netLoad": {"p10": number, "p50": number, "p90": number},
  "pvGeneration": {"p10": number, "p50": number, "p90": number},
  "hydroFlexibility": number,
  "balancingNeeds": {"up": number, "down": number},
  "confidence": "high" | "medium" | "low",
  "risks": ["risk 1", "risk 2"],
  "recommendations": ["rec 1", "rec 2"]
}`
        }
      ],
      response_format: { type: "json_object" },
      temperature: 0.2,
    })

    const parsedResponse = JSON.parse(response.choices[0].message.content || "{}")
    
    return {
      timestamp: new Date(),
      netLoad: parsedResponse.netLoad || { p10: 3800, p50: 4100, p90: 4400 },
      pvGeneration: parsedResponse.pvGeneration || { p10: 50, p50: 250, p90: 450 },
      hydroFlexibility: parsedResponse.hydroFlexibility || 1200,
      balancingNeeds: parsedResponse.balancingNeeds || { up: 150, down: 100 },
      confidence: parsedResponse.confidence || "high",
      risks: parsedResponse.risks || ["Grid congestion risk"],
      recommendations: parsedResponse.recommendations || ["Provide flexibility"],
    }
  } catch (error) {
    console.error("Forecast generation error:", error)
    throw error
  }
}

export async function generateDispatchSetpoints(
  portfolio: PortfolioData,
  carbonWeight: number,
): Promise<DispatchSetpoint[]> {
  const openai = getOpenAIClient()
  
  if (!openai) {
    return [
      { plantId: "hydro-1", setpoint: 180, reason: "Optimal for balancing needs and cost" },
      { plantId: "hydro-2", setpoint: 650, reason: "High demand expected, pump standby" },
      { plantId: "hydro-3", setpoint: 300, reason: "Stable output, carbon-optimal" },
      { plantId: "hydro-4", setpoint: 270, reason: "Reserve flexibility maintained" },
      { plantId: "nuclear-1", setpoint: 365, reason: "Baseload must-run" },
      { plantId: "nuclear-2", setpoint: 365, reason: "Baseload must-run" },
      { plantId: "pv-1", setpoint: 380, reason: "Solar peak expected 12:00-15:00" },
      { plantId: "thermal-1", setpoint: 0, reason: "Not needed - clean energy sufficient" },
    ]
  }

  try {
    const response = await openai.chat.completions.create({
      model: MODEL_NAME,
      messages: [
        {
          role: "system",
          content: "You are the SwissFlex dispatch optimizer. Respond strictly in JSON format."
        },
        {
          role: "user",
          content: `Current state:
PORTFOLIO: ${JSON.stringify(portfolio.plants)}
CARBON_WEIGHT: ${carbonWeight}% (0=cost-optimal, 100=carbon-minimal)
BALANCING_PRICES: ${portfolio.balancingPrice}CHF/MWh

Recommend dispatch setpoints outputting JSON ONLY in this format:
{
  "setpoints": [
    {"plantId": "id-from-portfolio", "setpoint": number_mw, "reason": "brief explanation"}
  ]
}`
        }
      ],
      response_format: { type: "json_object" },
      temperature: 0.1,
    })

    const parsedResponse = JSON.parse(response.choices[0].message.content || '{"setpoints":[]}')
    return parsedResponse.setpoints || []
  } catch (error) {
    console.error("Dispatch generation error:", error)
    throw error
  }
}

export async function analyzeScenario(
  portfolio: PortfolioData,
  scenario: string,
  baseline: DispatchSetpoint[],
): Promise<Scenario> {
  const openai = getOpenAIClient()
  
  if (!openai) {
    return {
      name: scenario,
      description: `Analyzing portfolio resilience under ${scenario} conditions`,
      impacts: { cost: 250, co2: 75, reserve: 180 },
      mitigations: [
        "Increase hydro reserves for emergency response",
        "Pre-position thermal units for rapid deployment",
        "Secure additional balancing reserves from market",
      ],
    }
  }

  try {
    const response = await openai.chat.completions.create({
      model: MODEL_NAME,
      messages: [
        {
          role: "system",
          content: "You are a grid resilience analyst. Respond strictly in JSON format."
        },
        {
          role: "user",
          content: `Stress test under scenario: "${scenario}"
BASE: ${JSON.stringify(baseline)}
PORTFOLIO: ${JSON.stringify(portfolio.plants)}

Output JSON ONLY in this format:
{
  "name": "${scenario}",
  "description": "brief description",
  "impacts": {"cost": number, "co2": number, "reserve": number},
  "mitigations": ["string1", "string2", "string3"]
}`
        }
      ],
      response_format: { type: "json_object" },
      temperature: 0.4,
    })

    return JSON.parse(response.choices[0].message.content || "{}") as Scenario
  } catch (error) {
    console.error("Scenario analysis error:", error)
    throw error
  }
}

