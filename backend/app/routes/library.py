from __future__ import annotations

import datetime as dt
import json
from typing import Annotated, Literal
from uuid import NAMESPACE_URL, uuid5

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints, TypeAdapter, ValidationError
from sqlalchemy import func, select, update
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.ext.asyncio import AsyncSession

from ..database import get_db
from ..models import Flashcard, Project, ProjectGroup, Recording
from ..schemas import LlmProvider, RecordingDetail, UTCBaseModel
from ..services.summarize import generate_study_cards

router = APIRouter(prefix="/api/library", tags=["library"])
Db = Annotated[AsyncSession, Depends(get_db)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Term = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class GroupInput(BaseModel):
    name: Name


class GroupOut(UTCBaseModel):
    id: str
    name: str
    created_at: dt.datetime


class ProjectInput(GroupInput):
    group_id: str | None = None
    glossary: list[Term] = Field(default_factory=list, max_length=100)


class ProjectOut(GroupOut):
    group_id: str | None
    glossary: list[str]


class MindmapBranch(BaseModel):
    name: Label
    color: str | None = Field(default=None, max_length=40)
    annotation: str | None = None
    order: float | None = Field(default=None, allow_inf_nan=False)
    icon: str | None = None
    subbranches: list[MindmapBranch] = Field(default_factory=list, max_length=2000)


class ChartRow(BaseModel):
    name: Label
    value: float = Field(ge=0, le=1_000_000_000, allow_inf_nan=False)


class SessionPatch(BaseModel):
    project_id: str | None = None
    transcription_context: str | None = Field(default=None, max_length=500)
    transcription_terms: str | None = Field(default=None, max_length=500)
    mindmap: MindmapBranch | None = None
    chart: list[ChartRow] | None = Field(default=None, max_length=250)


class CardInput(BaseModel):
    front: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
    back: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=3000)]


class CardOut(UTCBaseModel):
    id: str
    front: str
    back: str
    due_at: dt.datetime
    interval_days: int


class CardGenerationInput(BaseModel):
    llm_provider: LlmProvider | None = None


async def find(db, model, item_id):
    item = await db.get(model, item_id)
    if item is None:
        raise HTTPException(404, "Item não encontrado.")
    return item


@router.get("/groups", response_model=list[GroupOut])
async def groups(db: Db):
    return (await db.scalars(select(ProjectGroup).order_by(ProjectGroup.name, ProjectGroup.id))).all()


@router.post("/groups", response_model=GroupOut, status_code=201)
async def create_group(payload: GroupInput, db: Db):
    group = ProjectGroup(name=payload.name)
    db.add(group)
    await db.commit()
    return group


@router.get("/projects", response_model=list[ProjectOut])
async def projects(db: Db):
    return (await db.scalars(select(Project).order_by(Project.created_at.desc(), Project.id))).all()


async def save_project(project: Project, payload: ProjectInput, db: AsyncSession) -> Project:
    if payload.group_id:
        await find(db, ProjectGroup, payload.group_id)
    project.name = payload.name
    project.group_id = payload.group_id
    project.glossary = list(dict.fromkeys(payload.glossary))
    db.add(project)
    await db.commit()
    return project


@router.post("/projects", response_model=ProjectOut, status_code=201)
async def create_project(payload: ProjectInput, db: Db):
    return await save_project(Project(), payload, db)


@router.put("/projects/{project_id}", response_model=ProjectOut)
async def edit_project(project_id: str, payload: ProjectInput, db: Db):
    return await save_project(await find(db, Project, project_id), payload, db)


@router.patch("/sessions/{recording_id}", response_model=RecordingDetail)
async def edit_session(recording_id: str, payload: SessionPatch, db: Db):
    rec = await find(db, Recording, recording_id)
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("project_id"):
        await find(db, Project, changes["project_id"])
    for key in ("project_id", "transcription_context", "transcription_terms"):
        if key in changes:
            rec_value = changes[key]
            setattr(rec, key, rec_value.strip() or None if isinstance(rec_value, str) else rec_value)
    visual = {key: changes[key] for key in ("mindmap", "chart") if key in changes}
    if visual:
        await db.execute(update(Recording).where(Recording.id == recording_id).values(
            visual_overrides=func.json_patch(func.coalesce(Recording.visual_overrides, "{}"), json.dumps(visual))
        ).execution_options(synchronize_session=False))
    await db.commit()
    if visual:
        await db.refresh(rec, ["visual_overrides"])
    return RecordingDetail.model_validate(rec)


@router.get("/sessions/{recording_id}/cards", response_model=list[CardOut])
async def list_cards(recording_id: str, db: Db):
    return (await db.scalars(
        select(Flashcard).where(Flashcard.recording_id == recording_id).order_by(Flashcard.due_at, Flashcard.id)
    )).all()


@router.post("/sessions/{recording_id}/cards", response_model=CardOut, status_code=201)
async def create_card(recording_id: str, payload: CardInput, db: Db):
    await find(db, Recording, recording_id)
    card = Flashcard(recording_id=recording_id, **payload.model_dump())
    db.add(card)
    await db.commit()
    return card


@router.post("/sessions/{recording_id}/cards/generate", response_model=list[CardOut])
async def generate_cards(recording_id: str, db: Db, payload: CardGenerationInput | None = None):
    rec = await find(db, Recording, recording_id)
    text = (rec.summary_markdown or "").strip() or (rec.raw_transcript or "").strip()
    if not text:
        raise HTTPException(400, "Gere uma transcrição ou resumo antes de criar flashcards.")
    existing = await list_cards(recording_id, db)
    questions = [card.front for card in existing[:60]]
    provider = payload.llm_provider if payload and payload.llm_provider else rec.llm_provider
    await db.rollback()  # Release the read transaction during the network request.
    try:
        result = await generate_study_cards(text, questions, llm_provider=None if provider == "none" else provider)
        cards = TypeAdapter(list[CardInput]).validate_python(result)
    except (json.JSONDecodeError, ValidationError):
        raise HTTPException(502, "A IA não retornou flashcards válidos. Tente novamente.")
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(502, str(exc)) from exc
    await find(db, Recording, recording_id)
    previous = {" ".join(question.casefold().split()) for question in questions}
    for card in cards:
        normalized = " ".join(card.front.casefold().split())
        if normalized in previous:
            continue
        key = str(uuid5(NAMESPACE_URL, f"{recording_id}:{normalized}"))
        await db.execute(insert(Flashcard).values(
            id=key, recording_id=recording_id, **card.model_dump(),
        ).on_conflict_do_nothing(index_elements=["id"]))
    await db.commit()
    return await list_cards(recording_id, db)


@router.put("/cards/{card_id}", response_model=CardOut)
async def edit_card(card_id: str, payload: CardInput, db: Db):
    card = await find(db, Flashcard, card_id)
    card.front, card.back = payload.front, payload.back
    await db.commit()
    return card


@router.post("/cards/{card_id}/review", response_model=CardOut)
async def review_card(card_id: str, rating: Literal["again", "good", "easy"], db: Db):
    card = await find(db, Flashcard, card_id)
    current = card.interval_days
    days = 0 if rating == "again" else max(1, current * 2) if rating == "good" else max(3, current * 3)
    card.interval_days = min(days, 365)
    card.due_at = dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=card.interval_days, minutes=10 if not days else 0)
    await db.commit()
    return card


@router.delete("/cards/{card_id}", status_code=204)
async def delete_card(card_id: str, db: Db):
    card = await find(db, Flashcard, card_id)
    await db.delete(card)
    await db.commit()
