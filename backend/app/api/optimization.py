"""
Powercast AI - Optimization API
AI-powered optimization suggestions for power grid operations
"""

from fastapi import APIRouter, HTTPException, Depends, Query
from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any
from enum import Enum
from datetime import datetime
import logging
import random
import uuid

from app.core.auth import get_current_user_id
from app.core.config import settings
from app.core.supabase import get_supabase, MockDatabase

logger = logging.getLogger(__name__)
router = APIRouter()


# =========================================
# Enums & Models
# =========================================


class SuggestionType(str, Enum):
    dispatch = "dispatch"
    maintenance = "maintenance"
    cost = "cost"
    efficiency = "efficiency"


class SuggestionPriority(str, Enum):
    high = "high"
    medium = "medium"
    low = "low"


class SuggestionStatus(str, Enum):
    pending = "pending"
    applied = "applied"
    dismissed = "dismissed"


class SuggestionCreate(BaseModel):
    """Request model for creating a suggestion"""

    type: SuggestionType
    priority: SuggestionPriority
    title: str = Field(..., min_length=1, max_length=255)
    description: str
    impact_metric: Optional[str] = None
    impact_value: Optional[str] = None
    confidence: float = Field(..., ge=0, le=100)
    affected_plant_ids: List[str] = []


class SuggestionUpdate(BaseModel):
    """Request model for updating a suggestion status"""

    status: SuggestionStatus


class SuggestionResponse(BaseModel):
    """Response model for a suggestion"""

    id: str
    user_id: str
    type: SuggestionType
    priority: SuggestionPriority
    title: str
    description: str
    impact_metric: Optional[str] = None
    impact_value: Optional[str] = None
    confidence: float
    affected_plant_ids: List[str] = []
    status: SuggestionStatus
    metadata: Dict[str, Any] = {}
    created_at: str
    applied_at: Optional[str] = None
    dismissed_at: Optional[str] = None


class SuggestionListResponse(BaseModel):
    """Response model for suggestion list"""

    suggestions: List[SuggestionResponse]
    total: int


class OptimizationSummary(BaseModel):
    """Summary of optimization opportunities"""

    total_suggestions: int
    pending_count: int
    applied_count: int
    dismissed_count: int
    high_priority_count: int
    estimated_savings: str
    efficiency_gain: str


# =========================================
# AI Suggestion Generator
# =========================================

# India / Tamil Nadu specific template suggestions
# Used as fallback when Groq LLM is not configured
SUGGESTION_TEMPLATES = [
    {
        "type": "dispatch",
        "priority": "high",
        "title": "Maximize Solar Injection During Afternoon Surplus",
        "description": "Solar generation forecast shows 3,200 MW surplus between 12:00–15:00 IST. Reduce thermal dispatch by 1,500 MW and export surplus to Northern Region via PGCIL corridor.",
        "impact_metric": "Revenue / Cost Savings",
        "impact_value": "₹2.8 Crore/day",
        "confidence": 91.5,
    },
    {
        "type": "cost",
        "priority": "high",
        "title": "Shift Pump-Storage Load to IEX Off-Peak Window",
        "description": "IEX prices drop to ₹2,400/MWh between 23:00–05:00 IST. Schedule Mettur/Papanasam pump-storage charging in this window to reduce procurement cost.",
        "impact_metric": "Procurement Cost Savings",
        "impact_value": "₹1.4 Crore/week",
        "confidence": 94.0,
    },
    {
        "type": "efficiency",
        "priority": "high",
        "title": "Pre-empt Evening Peak — Stagger Industrial Load",
        "description": "ML model forecasts 15,200 MW demand at 19:00 IST — near grid ceiling. Coordinate with HT industrial consumers for demand response (0.5–1 hour delay) to prevent frequency drop.",
        "impact_metric": "Frequency Stability",
        "impact_value": "Prevents ±0.3 Hz deviation",
        "confidence": 88.0,
    },
    {
        "type": "maintenance",
        "priority": "medium",
        "title": "Schedule Thermal Unit Maintenance in Monsoon Off-Peak",
        "description": "Wind generation during SW monsoon (Jun–Sep) can absorb 6,000+ MW. Use this window to schedule planned outage of TTPS Unit 3 without affecting grid reliability.",
        "impact_metric": "Availability Improvement",
        "impact_value": "+6.2% annual PLF",
        "confidence": 85.0,
    },
    {
        "type": "dispatch",
        "priority": "medium",
        "title": "Optimize Kudankulam Nuclear Ramp-Down at Night",
        "description": "Forecasted demand valley at 03:00 IST drops to 7,200 MW. Reduce Kudankulam output by 4% and compensate with stored hydro to maintain grid balance and reduce nuclear cycling.",
        "impact_metric": "Fuel Savings",
        "impact_value": "₹18 Lakh/month",
        "confidence": 79.0,
    },
    {
        "type": "efficiency",
        "priority": "medium",
        "title": "Enable Wind Farm MPPT Optimization — NE Monsoon",
        "description": "NE monsoon wind patterns detected. Adjusting yaw alignment and pitch control on Muppandal wind cluster (500 MW) can recover 8–12% additional generation.",
        "impact_metric": "Output Increase",
        "impact_value": "+420 MWh/day",
        "confidence": 83.0,
    },
]


async def generate_ai_suggestions_groq(
    user_id: str,
    count: int = 6,
    grid_context: Dict[str, Any] = None,
) -> List[Dict[str, Any]]:
    """
    Generate AI-powered optimization suggestions using Groq LLM.
    Falls back to template suggestions if Groq is not configured.
    """
    from app.core.config import settings

    now = datetime.utcnow()

    if not settings.use_groq:
        # Use India-specific templates when Groq not configured
        return generate_template_suggestions(user_id, count)

    try:
        from openai import AsyncOpenAI
        client = AsyncOpenAI(
            api_key=settings.groq_api_key,
            base_url="https://api.groq.com/openai/v1",
        )

        context_str = ""
        if grid_context:
            context_str = f"""
Current Grid Context:
- Total Load: {grid_context.get('total_load_mw', 'N/A')} MW
- Frequency: {grid_context.get('frequency_hz', 'N/A')} Hz
- Wind Generation: {grid_context.get('generation', {}).get('wind_mw', 'N/A')} MW
- Solar Generation: {grid_context.get('generation', {}).get('solar_mw', 'N/A')} MW
- Thermal Generation: {grid_context.get('generation', {}).get('thermal_mw', 'N/A')} MW
- Grid Status: {grid_context.get('status', 'N/A')}
"""

        response = await client.chat.completions.create(
            model=settings.groq_model,
            messages=[
                {
                    "role": "system",
                    "content": "You are an AI power grid optimization engine for Tamil Nadu (TNEB) / Southern Regional Grid (SRLDC), India. Generate actionable, specific optimization suggestions in JSON format."
                },
                {
                    "role": "user",
                    "content": f"""Generate {count} optimization suggestions for the Tamil Nadu power grid.
{context_str}
Output a JSON array with exactly {count} objects. Each object must have:
- type: one of 'dispatch', 'maintenance', 'cost', 'efficiency'
- priority: one of 'high', 'medium', 'low'
- title: short action title (max 60 chars)
- description: detailed actionable description (2-3 sentences, India-specific, use INR, MW units)
- impact_metric: what KPI is impacted
- impact_value: quantified impact value (use ₹ and Indian units)
- confidence: number 70-98

Focus on: IEX pricing, monsoon wind patterns, solar ramp, thermal merit order, demand response, TNEB grid constraints."""
                }
            ],
            response_format={"type": "json_object"},
            temperature=0.6,
            max_tokens=2048,
        )

        import json
        parsed = json.loads(response.choices[0].message.content or "{}")
        raw_suggestions = parsed.get("suggestions", parsed.get("items", []))

        if not raw_suggestions or not isinstance(raw_suggestions, list):
            raise ValueError("Groq returned invalid format")

        suggestions = []
        for s in raw_suggestions[:count]:
            suggestion = {
                "id": str(uuid.uuid4()),
                "user_id": user_id,
                "type": s.get("type", "efficiency"),
                "priority": s.get("priority", "medium"),
                "title": s.get("title", "Optimization Opportunity"),
                "description": s.get("description", ""),
                "impact_metric": s.get("impact_metric"),
                "impact_value": s.get("impact_value"),
                "confidence": float(s.get("confidence", 80.0)),
                "affected_plant_ids": [],
                "status": "pending",
                "metadata": {
                    "generated_by": "groq_llm",
                    "model": settings.groq_model,
                    "analysis_timestamp": now.isoformat(),
                    "grid_context": bool(grid_context),
                },
                "created_at": now.isoformat(),
                "applied_at": None,
                "dismissed_at": None,
            }
            suggestions.append(suggestion)

        return suggestions

    except Exception as e:
        logger.warning(f"Groq suggestion generation failed: {e}. Using templates.")
        return generate_template_suggestions(user_id, count)


def generate_template_suggestions(user_id: str, count: int = 6) -> List[Dict[str, Any]]:
    """Generate template-based suggestions (India/TNEB specific)"""
    now = datetime.utcnow()
    templates = random.sample(SUGGESTION_TEMPLATES, min(count, len(SUGGESTION_TEMPLATES)))
    suggestions = []

    for template in templates:
        suggestion = {
            "id": str(uuid.uuid4()),
            "user_id": user_id,
            **template,
            "affected_plant_ids": [],
            "status": "pending",
            "metadata": {
                "generated_by": "template",
                "model_version": "1.0.0",
                "analysis_timestamp": now.isoformat(),
            },
            "created_at": now.isoformat(),
            "applied_at": None,
            "dismissed_at": None,
        }
        suggestions.append(suggestion)

    return suggestions


def generate_ai_suggestions(user_id: str, count: int = 6) -> List[Dict[str, Any]]:
    """Synchronous wrapper — generates template suggestions (used in non-async context)"""
    return generate_template_suggestions(user_id, count)


# =========================================
# Routes
# =========================================


@router.get("", response_model=SuggestionListResponse)
async def list_suggestions(
    user_id: str = Depends(get_current_user_id),
    type: Optional[SuggestionType] = None,
    priority: Optional[SuggestionPriority] = None,
    status: Optional[SuggestionStatus] = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    """List all optimization suggestions for the current user"""
    supabase = get_supabase()

    if supabase:
        try:
            query = (
                supabase.table("optimization_suggestions")
                .select("*")
                .eq("user_id", user_id)
            )

            if type:
                query = query.eq("type", type.value)
            if priority:
                query = query.eq("priority", priority.value)
            if status:
                query = query.eq("status", status.value)

            query = query.order("created_at", desc=True).range(
                offset, offset + limit - 1
            )

            result = query.execute()
            suggestions = [SuggestionResponse(**s) for s in result.data]

            count_result = (
                supabase.table("optimization_suggestions")
                .select("*", count="exact")
                .eq("user_id", user_id)
                .execute()
            )
            total = count_result.count or len(suggestions)

            return SuggestionListResponse(suggestions=suggestions, total=total)

        except Exception as e:
            logger.error(f"Supabase error: {e}")
            raise HTTPException(status_code=500, detail="Database error")

    else:
        # Use or generate mock suggestions
        if not MockDatabase._suggestions:
            # Generate initial suggestions
            for s in generate_ai_suggestions(user_id):
                MockDatabase._suggestions[s["id"]] = s

        suggestions = list(MockDatabase._suggestions.values())
        suggestions = [s for s in suggestions if s.get("user_id") == user_id]

        if type:
            suggestions = [s for s in suggestions if s["type"] == type.value]
        if priority:
            suggestions = [s for s in suggestions if s["priority"] == priority.value]
        if status:
            suggestions = [s for s in suggestions if s["status"] == status.value]

        # Sort by created_at descending
        suggestions.sort(key=lambda x: x["created_at"], reverse=True)

        total = len(suggestions)
        suggestions = suggestions[offset : offset + limit]

        return SuggestionListResponse(
            suggestions=[SuggestionResponse(**s) for s in suggestions], total=total
        )


@router.get("/summary", response_model=OptimizationSummary)
async def get_optimization_summary(user_id: str = Depends(get_current_user_id)):
    """Get summary of optimization opportunities"""
    supabase = get_supabase()

    if supabase:
        try:
            result = (
                supabase.table("optimization_suggestions")
                .select("*")
                .eq("user_id", user_id)
                .execute()
            )
            suggestions = result.data
        except Exception as e:
            logger.error(f"Supabase error: {e}")
            suggestions = []
    else:
        suggestions = [
            s for s in MockDatabase._suggestions.values() if s.get("user_id") == user_id
        ]

    # Calculate summary
    pending = [s for s in suggestions if s["status"] == "pending"]
    applied = [s for s in suggestions if s["status"] == "applied"]
    dismissed = [s for s in suggestions if s["status"] == "dismissed"]
    high_priority = [s for s in pending if s["priority"] == "high"]

    return OptimizationSummary(
        total_suggestions=len(suggestions),
        pending_count=len(pending),
        applied_count=len(applied),
        dismissed_count=len(dismissed),
        high_priority_count=len(high_priority),
        estimated_savings="Not computed (advisory only)",
        efficiency_gain="N/A",
    )


@router.post("/generate")
async def generate_suggestions(
    user_id: str = Depends(get_current_user_id),
    count: int = Query(6, ge=1, le=12),
):
    """Generate new AI-powered optimization suggestions using Groq LLM (or templates as fallback)"""
    supabase = get_supabase()

    # Fetch current grid context to feed to the AI
    try:
        from app.services.data_service import DataServiceSingleton
        grid_context = DataServiceSingleton.get_grid_status()
    except Exception:
        grid_context = None

    # Use Groq AI if configured, else use India-specific templates
    new_suggestions = await generate_ai_suggestions_groq(user_id, count, grid_context)

    if supabase:
        try:
            result = (
                supabase.table("optimization_suggestions")
                .insert(new_suggestions)
                .execute()
            )
            return {
                "message": f"Generated {len(result.data)} new suggestions",
                "suggestions": [SuggestionResponse(**s) for s in result.data],
            }
        except Exception as e:
            logger.error(f"Supabase error: {e}")
            raise HTTPException(status_code=500, detail="Database error")
    else:
        for s in new_suggestions:
            MockDatabase._suggestions[s["id"]] = s
        return {
            "message": f"Generated {len(new_suggestions)} new suggestions",
            "suggestions": [SuggestionResponse(**s) for s in new_suggestions],
        }


@router.get("/{suggestion_id}", response_model=SuggestionResponse)
async def get_suggestion(suggestion_id: str, user_id: str = Depends(get_current_user_id)):
    """Get a single suggestion by ID"""
    supabase = get_supabase()

    if supabase:
        try:
            result = (
                supabase.table("optimization_suggestions")
                .select("*")
                .eq("id", suggestion_id)
                .eq("user_id", user_id)
                .single()
                .execute()
            )

            if not result.data:
                raise HTTPException(status_code=404, detail="Suggestion not found")

            return SuggestionResponse(**result.data)

        except Exception as e:
            if "404" in str(e):
                raise HTTPException(status_code=404, detail="Suggestion not found")
            logger.error(f"Supabase error: {e}")
            raise HTTPException(status_code=500, detail="Database error")

    else:
        suggestion = MockDatabase._suggestions.get(suggestion_id)
        if not suggestion:
            raise HTTPException(status_code=404, detail="Suggestion not found")
        if suggestion.get("user_id") != user_id:
            raise HTTPException(status_code=403, detail="Access denied")

        return SuggestionResponse(**suggestion)


@router.patch("/{suggestion_id}/apply", response_model=SuggestionResponse)
async def apply_suggestion(suggestion_id: str, user_id: str = Depends(get_current_user_id)):
    """Apply an optimization suggestion"""
    supabase = get_supabase()
    now = datetime.utcnow()

    if supabase:
        try:
            # Check ownership
            check = (
                supabase.table("optimization_suggestions")
                .select("*")
                .eq("id", suggestion_id)
                .eq("user_id", user_id)
                .single()
                .execute()
            )

            if not check.data:
                raise HTTPException(status_code=404, detail="Suggestion not found")

            result = (
                supabase.table("optimization_suggestions")
                .update(
                    {
                        "status": "applied",
                        "applied_at": now.isoformat(),
                    }
                )
                .eq("id", suggestion_id)
                .eq("user_id", user_id)
                .execute()
            )

            if not result.data:
                raise HTTPException(status_code=404, detail="Suggestion not found")

            return SuggestionResponse(**result.data[0])

        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Supabase error: {e}")
            raise HTTPException(status_code=500, detail="Database error")

    else:
        suggestion = MockDatabase._suggestions.get(suggestion_id)
        if not suggestion:
            raise HTTPException(status_code=404, detail="Suggestion not found")
        if suggestion.get("user_id") != user_id:
            raise HTTPException(status_code=403, detail="Access denied")

        suggestion["status"] = "applied"
        suggestion["applied_at"] = now.isoformat()

        return SuggestionResponse(**suggestion)


@router.patch("/{suggestion_id}/dismiss", response_model=SuggestionResponse)
async def dismiss_suggestion(suggestion_id: str, user_id: str = Depends(get_current_user_id)):
    """Dismiss an optimization suggestion"""
    supabase = get_supabase()
    now = datetime.utcnow()

    if supabase:
        try:
            check = (
                supabase.table("optimization_suggestions")
                .select("*")
                .eq("id", suggestion_id)
                .eq("user_id", user_id)
                .single()
                .execute()
            )

            if not check.data:
                raise HTTPException(status_code=404, detail="Suggestion not found")

            result = (
                supabase.table("optimization_suggestions")
                .update(
                    {
                        "status": "dismissed",
                        "dismissed_at": now.isoformat(),
                    }
                )
                .eq("id", suggestion_id)
                .eq("user_id", user_id)
                .execute()
            )

            if not result.data:
                raise HTTPException(status_code=404, detail="Suggestion not found")

            return SuggestionResponse(**result.data[0])

        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Supabase error: {e}")
            raise HTTPException(status_code=500, detail="Database error")

    else:
        suggestion = MockDatabase._suggestions.get(suggestion_id)
        if not suggestion:
            raise HTTPException(status_code=404, detail="Suggestion not found")
        if suggestion.get("user_id") != user_id:
            raise HTTPException(status_code=403, detail="Access denied")

        suggestion["status"] = "dismissed"
        suggestion["dismissed_at"] = now.isoformat()

        return SuggestionResponse(**suggestion)


@router.delete("/{suggestion_id}", status_code=204)
async def delete_suggestion(suggestion_id: str, user_id: str = Depends(get_current_user_id)):
    """Delete a suggestion"""
    supabase = get_supabase()

    if supabase:
        try:
            check = (
                supabase.table("optimization_suggestions")
                .select("id")
                .eq("id", suggestion_id)
                .eq("user_id", user_id)
                .execute()
            )

            if not check.data:
                raise HTTPException(status_code=404, detail="Suggestion not found")

            supabase.table("optimization_suggestions").delete().eq(
                "id", suggestion_id
            ).eq("user_id", user_id).execute()
            return None

        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Supabase error: {e}")
            raise HTTPException(status_code=500, detail="Database error")

    else:
        suggestion = MockDatabase._suggestions.get(suggestion_id)
        if not suggestion:
            raise HTTPException(status_code=404, detail="Suggestion not found")
        if suggestion.get("user_id") != user_id:
            raise HTTPException(status_code=403, detail="Access denied")

        del MockDatabase._suggestions[suggestion_id]
        return None
