"""The Simulia replay endpoint. Public and read-only."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.services import replay

router = APIRouter(prefix="/api/v1")


@router.get("/replay/{scenario_id}", tags=["replay"], summary="A real event replayed beside what Afterbell would have shown")
def get_replay(scenario_id: str) -> dict:
    """Real events with their sources on one track; invented reports run through the
    real pipeline on the other. Needs no network and no keys."""
    if scenario_id != "simulia":
        raise HTTPException(404, "No such replay.")
    return replay.get_replay(scenario_id)
