import json
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.models import Recording
from app.services import notion


class NotionExportTests(unittest.TestCase):
    def setUp(self):
        self.recording = Recording(
            title="Teste",
            raw_transcript="$5 por unidade. " + "á" * 2020,
            summary_markdown="# Assunto\nRevisão da tarefa.",
            action_items=["Enviar revisão"],
            mindmap_json=json.dumps({"name": "Aula", "subbranches": [{"name": "Tópico"}]}),
        )
        self.client = MagicMock()
        self.client.__enter__.return_value = self.client
        self.client.pages.retrieve.return_value = {"id": "existing-page", "url": "https://notion.so/existing-page"}
        self.client.users.me.return_value = {"id": "integration"}
        self.client.blocks.children.append.return_value = {"results": [{"id": "new-toggle"}]}
        self.client.blocks.children.list.return_value = {"results": [
            {"id": "old-toggle", "type": "toggle", "created_by": {"id": "integration"},
             "toggle": {"rich_text": [{"plain_text": notion.EXPORT_SECTION}]}},
            {"id": "user-toggle", "type": "toggle", "created_by": {"id": "user"},
             "toggle": {"rich_text": [{"plain_text": notion.EXPORT_SECTION}]}},
        ]}

    def test_session_content_has_full_transcript_tasks_and_diagrams(self):
        blocks = notion._session_blocks(self.recording)
        self.assertIn("to_do", [block["type"] for block in blocks])
        self.assertEqual(["flowchart LR", "pie showData"], [
            block["code"]["rich_text"][0]["text"]["content"].splitlines()[0]
            for block in blocks if block["type"] == "code"
        ])
        paragraphs = [block["paragraph"]["rich_text"] for block in blocks if block["type"] == "paragraph"]
        self.assertEqual(self.recording.raw_transcript, "".join(p[0]["text"]["content"] for p in paragraphs[-2:]))

    def test_creates_page_in_resolved_data_source(self):
        database_id = "caa7bba6-13ac-45f5-9758-e055485557e7"
        self.client.databases.retrieve.return_value = {"data_sources": [{"id": "source-id"}]}
        self.client.request.return_value = {"properties": {"Session": {"type": "title"}}}
        self.client.pages.create.return_value = {"id": "new-page"}
        settings = SimpleNamespace(notion_database_id=f"https://www.notion.so/Database-{database_id.replace('-', '')}?v=ignored")
        with patch.object(notion, "get_settings", return_value=settings), patch.object(notion, "_notion_client", return_value=self.client):
            self.assertEqual(notion.export_to_notion(self.recording)[0], "new-page")
        self.client.databases.retrieve.assert_called_once_with(database_id=database_id)
        self.assertEqual(self.client.pages.create.call_args.kwargs["parent"]["data_source_id"], "source-id")
        self.assertIn("Session", self.client.pages.create.call_args.kwargs["properties"])

    def test_refresh_preserves_manual_blocks(self):
        self.recording.notion_page_id = "existing-page"
        with patch.object(notion, "_notion_client", return_value=self.client):
            self.assertEqual(notion.export_to_notion(self.recording)[0], "existing-page")
        self.client.pages.create.assert_not_called()
        self.client.blocks.delete.assert_called_once_with(block_id="old-toggle")

    def test_failed_refresh_preserves_previous_snapshot(self):
        self.recording.notion_page_id = "existing-page"
        self.client.blocks.children.append.side_effect = [
            {"results": [{"id": "new-toggle"}]}, RuntimeError("network"),
        ]
        with patch.object(notion, "_notion_client", return_value=self.client):
            with self.assertRaises(notion.NotionExportError):
                notion.export_to_notion(self.recording)
        self.client.blocks.delete.assert_called_once_with(block_id="new-toggle")


if __name__ == "__main__":
    unittest.main()
