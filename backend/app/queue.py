"""Fila em memória com concorrência máx. de 1.

A fila desaparece se o processo morrer — aceitável (uso pessoal). O shutdown é
tolerante a cancelamento (ex.: Ctrl+C no uvicorn), então parar o serviço não
vaza tracebacks nem deixa o processo pendurado.
"""

from __future__ import annotations

import asyncio
import logging
import os
from typing import Optional

from .pipeline import mark_interrupted_transcription, process_recording

logger = logging.getLogger("hinoter.queue")


class PipelineQueue:
    def __init__(self) -> None:
        self._queue: asyncio.Queue[Optional[dict]] = asyncio.Queue()
        self._pending: dict[str, dict] = {}
        self._active: dict[str, asyncio.Task] = {}
        self._cancelling: set[str] = set()
        self._order: list[str] = []  # preserva ordem de chegada para calcular posição
        self._workers: list[asyncio.Task] = []
        self._stopping = False

    def position_for(self, recording_id: str) -> int | None:
        """Posição (1-based) na fila de espera, ou None se não estiver aguardando."""
        try:
            return self._order.index(recording_id) + 1
        except ValueError:
            return None

    def is_pending(self, recording_id: str) -> bool:
        return recording_id in self._pending

    def has_work(self) -> bool:
        return bool(self._pending or self._active)

    def _drop(self, recording_id: str) -> None:
        self._pending.pop(recording_id, None)
        try:
            self._order.remove(recording_id)
        except ValueError:
            pass
        self._sync_background_service()

    def _sync_background_service(self) -> None:
        from . import platform

        platform.sync_background_transcription_queue(len(self._pending))

    def enqueue(
        self,
        recording_id: str,
        provider: str | None = None,
        model: str | None = None,
        language: str | None = None,
    ) -> bool:
        """Enfileira um job. Retorna False se ele já estiver pendente (dedup)."""
        if self._stopping or recording_id in self._pending:
            logger.debug("[queue] %s ja esta na fila", recording_id)
            return False
        item = {
            "id": recording_id,
            "provider": provider,
            "model": model,
            "language": language,
        }
        self._pending[recording_id] = item
        self._order.append(recording_id)
        self._queue.put_nowait(item)
        self._sync_background_service()
        logger.info(
            "[queue] job enfileirado: %s (provider=%s, model=%s, pendentes=%d)",
            recording_id, provider, model, len(self._pending),
        )
        return True

    async def cancel(self, recording_id: str) -> bool:
        """Stop one job and restore the saved recording before accepting a restart."""
        item = self._pending.get(recording_id)
        if item is None or recording_id in self._cancelling:
            return False
        item["cancelled"] = True
        self._cancelling.add(recording_id)
        if recording_id in self._order:
            self._order.remove(recording_id)
        try:
            task = self._active.get(recording_id)
            if task is not None:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
            from .pipeline import restore_cancelled_recording

            return await restore_cancelled_recording(recording_id)
        finally:
            self._cancelling.discard(recording_id)
            self._drop(recording_id)

    async def _run(self) -> None:
        while True:
            item = await self._queue.get()
            rec_id = item["id"] if isinstance(item, dict) else item
            try:
                if item is None or self._stopping:
                    break
                if self._pending.get(rec_id) is not item or rec_id in self._cancelling:
                    continue
                provider = item.get("provider") if isinstance(item, dict) else None
                model = item.get("model") if isinstance(item, dict) else None
                language = item.get("language") if isinstance(item, dict) else None
                if rec_id in self._order:
                    self._order.remove(rec_id)
                task = asyncio.create_task(process_recording(rec_id, provider=provider, model=model, language=language))
                self._active[rec_id] = task
                await task
            except asyncio.CancelledError:
                if asyncio.current_task().cancelling() or not (item and item.get("cancelled")):
                    raise
            except Exception:  # noqa: BLE001
                logger.exception("[queue] falha inesperada ao processar %s", rec_id)
                if rec_id is not None:
                    try:
                        await mark_interrupted_transcription(rec_id)
                    except Exception:
                        logger.exception("[queue] não foi possível registrar a falha de %s", rec_id)
            finally:
                if rec_id is not None:
                    self._active.pop(rec_id, None)
                if rec_id is not None and self._pending.get(rec_id) is item and rec_id not in self._cancelling:
                    self._drop(rec_id)
                self._queue.task_done()

    def _finish_stop(self, workers: list[asyncio.Task]) -> None:
        if self._workers != workers or any(not worker.done() for worker in workers):
            return
        # Só drena após os workers terminarem: nenhum finally antigo pode tocar o novo estado.
        while True:
            try:
                self._queue.get_nowait()
            except asyncio.QueueEmpty:
                break
            self._queue.task_done()
        self._pending.clear()
        self._sync_background_service()
        self._order.clear()
        self._workers = []
        self._stopping = False

    async def start(self) -> None:
        if self._stopping:
            workers = list(self._workers)
            await asyncio.gather(*workers, return_exceptions=True)
            self._finish_stop(workers)
        if self._workers:
            return
        from .config import get_settings

        try:
            n = int(get_settings().pipeline_concurrency or 1)
        except Exception:  # noqa: BLE001
            n = 1
        n = max(1, min(n, 4))
        self._stopping = False
        self._workers = [
            asyncio.create_task(self._run(), name=f"pipeline-worker-{i + 1}")
            for i in range(n)
        ]
        logger.info("[queue] %d worker(s) iniciado(s) (concorrencia maxima: %d)", n, n)

    def cancel_worker_now(self) -> None:
        """Solicita cancelamento; libera o estado somente após todos os workers saírem."""
        self._stopping = True
        workers = list(self._workers)
        for worker in workers:
            worker.cancel()
            worker.add_done_callback(lambda _done: self._finish_stop(workers))
        self._finish_stop(workers)

    async def stop(self, timeout: float = 8.0) -> None:
        """Desliga limpo. Nunca relança CancelledError/TimeoutError.

        Usa ``asyncio.shield`` para que a espera não seja interrompida quando o
        evento de shutdown (Ctrl+C) é injetado no loop; se o job atual demorar
        além do timeout, cancela os workers e retorna — sem ruído.
        """
        workers = list(self._workers)
        if not workers:
            self._finish_stop(workers)
            return
        self._stopping = True
        for _ in workers:
            self._queue.put_nowait(None)  # um sentinela por worker
        try:
            await asyncio.wait_for(
                asyncio.shield(asyncio.gather(*workers, return_exceptions=True)),
                timeout=timeout,
            )
        except (asyncio.TimeoutError, asyncio.CancelledError):
            # job ainda rodando (transcrição) ou fomos cancelados: interrompe já.
            for worker in workers:
                worker.cancel()
            await asyncio.gather(*workers, return_exceptions=True)
            logger.info("[queue] workers interrompido(s) durante shutdown")
        finally:
            self._finish_stop(workers)


queue = PipelineQueue()
