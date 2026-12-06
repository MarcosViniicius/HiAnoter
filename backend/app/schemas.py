import datetime as dt
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_serializer

from .config import SPONSORED_TEXT_MODEL


class UTCBaseModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    @field_serializer("created_at", check_fields=False)
    def serialize_datetime(self, dt_val: dt.datetime | None, _info) -> str | None:
        if dt_val is None:
            return None
        if dt_val.tzinfo is None:
            dt_val = dt_val.replace(tzinfo=dt.timezone.utc)
        return dt_val.astimezone(dt.timezone.utc).isoformat().replace("+00:00", "Z")


class RecordingDocumentOut(UTCBaseModel):
    id: str
    recording_id: str
    doc_type: str
    filename: str
    content_text: str | None = None
    token_count: int | None = 0
    pages_count: int | None = 1
    diagnostics: dict | None = None
    created_at: dt.datetime


class DocumentCreate(BaseModel):
    doc_type: str = "text"  # pdf, image, text, url, youtube
    filename: str
    content_text: str


class MaterialItemInput(BaseModel):
    doc_type: str = "text"  # "url", "youtube", "text", "pdf", "image"
    title: str = ""
    content: str = ""
    url: str | None = None


LlmProvider = Literal["hianoter", "openrouter", "openai", "gemini", "freellmapi", "custom"]
AudioLlmProvider = Literal["hianoter", "openrouter", "openai", "gemini", "freellmapi", "custom", "none"]


class GenerationRequest(BaseModel):
    llm_provider: LlmProvider | None = None


class CreateMaterialsSessionRequest(BaseModel):
    title: str | None = None
    summary_style: str = "ABSTRACT"
    materials: list[MaterialItemInput] = []
    auto_generate: bool = True
    llm_provider: LlmProvider | None = None


class SummarizeRequest(BaseModel):
    style: str = "ABSTRACT"
    transcription_version_id: str | None = None
    additional_instructions: str | None = None
    selected_document_ids: list[str] | None = None
    llm_provider: str | None = None


class TranscribeRequest(BaseModel):
    provider: str | None = None
    llm_provider: AudioLlmProvider | None = None
    whisper_model: str | None = None
    language: str | None = None
    audio_preprocessing: bool = False


class SelectVersionRequest(BaseModel):
    transcription_id: str | None = None
    summary_id: str | None = None


class TranscriptionVersionOut(UTCBaseModel):
    id: str
    recording_id: str
    version_number: int
    engine: str
    model_name: str
    duration_seconds: float
    raw_transcript: str | None = None
    transcript_segments: list | None = None
    status: str
    error_message: str | None = None
    created_at: dt.datetime

    @field_serializer("model_name")
    def serialize_model_name(self, value: str) -> str:
        return "" if self.engine == "hianoter" else value


class SummaryVersionOut(UTCBaseModel):
    id: str
    recording_id: str
    transcription_version_id: str | None = None
    version_number: int
    style: str
    model_name: str
    provider: str | None = None
    summary_markdown: str | None = None
    mindmap_json: str | None = None
    action_items: list | None = None
    llm_cost_usd: float | None = None
    context_docs_count: int = 0
    status: str
    error_message: str | None = None
    created_at: dt.datetime

    @field_serializer("model_name")
    def serialize_model_name(self, value: str) -> str:
        if self.provider == "hianoter" or (not self.provider and value == SPONSORED_TEXT_MODEL):
            return ""
        return value


class HistoryResponse(BaseModel):
    transcriptions: list[TranscriptionVersionOut] = []
    summaries: list[SummaryVersionOut] = []
    active_transcription_id: str | None = None
    active_summary_id: str | None = None


class ProcessRequest(BaseModel):
    summary_style: str = "ABSTRACT"
    transcription_provider: str | None = None
    whisper_model: str | None = None
    llm_provider: AudioLlmProvider | None = None
    language: str | None = None
    audio_preprocessing: bool | None = None
    only_draft: bool = False


class RecordingBase(UTCBaseModel):
    id: str
    project_id: str | None = None
    title: str
    original_filename: str
    duration_seconds: float
    status: str
    progress_pct: int
    retry_count: int
    created_at: dt.datetime
    summary_style: str = "ABSTRACT"
    execution_mode: str = "IMMEDIATE"
    transcription_provider: str | None = "local"
    llm_provider: AudioLlmProvider | None = None
    whisper_model: str | None = None
    language: str | None = None
    icon: str | None = None
    queue_position: int | None = None

    @field_serializer("whisper_model")
    def serialize_whisper_model(self, value: str | None) -> str | None:
        return None if self.transcription_provider == "hianoter" else value


class RecordingListItem(RecordingBase):
    summary_preview: str | None = None
    documents_count: int = 0


class RecordingDetail(RecordingBase):
    transcription_context: str | None = None
    transcription_terms: str | None = None
    visual_overrides: dict | None = None
    audio_preprocessing: bool = False
    audio_preprocessing_stage: Literal["analyzing", "enhancing", "validating"] | None = None
    mindmap_generating: bool = False
    original_file_path: str | None
    file_path: str | None
    error_message: str | None
    raw_transcript: str | None
    transcript_segments: list | None
    summary_markdown: str | None
    mindmap_json: str | None = None
    action_items: list | None
    llm_cost_usd: float | None
    summary_error_message: str | None
    notion_page_id: str | None
    notion_page_url: str | None
    notion_export_status: str
    notion_error_message: str | None
    active_transcription_id: str | None = None
    active_summary_id: str | None = None
    documents: list[RecordingDocumentOut] = []
    transcription_versions: list[TranscriptionVersionOut] = []
    summary_versions: list[SummaryVersionOut] = []


class UploadResponse(BaseModel):
    id: str
    project_id: str | None = None
    status: str = "QUEUED"
    title: str
    summary_style: str = "ABSTRACT"
    execution_mode: str = "IMMEDIATE"
    transcription_provider: str | None = "local"
    llm_provider: AudioLlmProvider | None = None
    audio_preprocessing: bool = False


class DeviceInfoOut(BaseModel):
    engine: str = "faster-whisper"
    device: str = "cpu"
    compute_type: str = "int8"
    gpu_name: str | None = None
    gpu_vram_mib: int | None = None
    backend: str = "cpu"
    gpus: list[dict] | None = None
    notes: str | None = None


class HealthResponse(BaseModel):
    status: str
    version: str
    device: DeviceInfoOut
    whisper_model: str
    max_upload_mb: int
    ffmpeg_available: bool
    audio_preprocessing_available: bool = False
    huggingface_cache_dir: str | None = None


class ChatMessage(BaseModel):
    role: str  # "user" | "assistant" | "system"
    content: str


class ChatRequest(GenerationRequest):
    messages: list[ChatMessage]


class ChatResponse(BaseModel):
    reply: str
    llm_cost_usd: float | None = None
    total_tokens: int | None = None


class ChatMessageOut(UTCBaseModel):
    id: str
    role: str
    content: str
    created_at: dt.datetime


class MessageResponse(BaseModel):
    message: str

    @classmethod
    def ok(cls, msg: str) -> "MessageResponse":
        return cls(message=msg)


class ErrorResponse(BaseModel):
    detail: str
