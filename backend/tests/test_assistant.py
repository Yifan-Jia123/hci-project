import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app.routers import assistant
from app.schemas.evidence import EvidenceItem


class DatabaseAssistantTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.detail = SimpleNamespace(
            enzyme_id="ENZ000982", primary_name="Sample", organism_name="Panax ginseng",
            gene=None, uniprot_id="O48666", source_type="swiss_prot", review_status="official",
            length=300, deep_solnet_score=0.285473, membrane=None, go_terms=[],
            reactions=[SimpleNamespace(reaction_id="R1", equation="A = B", ec_number=None,
                                       substrates=[], products=[])],
            evidence=[EvidenceItem(), EvidenceItem(pubmed_id="15356323", title="First"),
                      EvidenceItem(doi="10.example/paper", title="Second")],
        )

    async def ask(self, question, language="zh"):
        request = assistant.AskRequest(question=question, enzyme_id=self.detail.enzyme_id, language=language)
        with (
            patch.object(assistant.settings, "assistant_api_key", ""),
            patch.object(assistant, "load_enzyme_detail", AsyncMock(return_value=self.detail)),
            patch.object(assistant, "search_enzyme_table", AsyncMock()) as search,
        ):
            result = (await assistant.ask_assistant(request, db=None)).data
        search.assert_not_awaited()
        self.assertEqual(result["mode"], "database")
        self.assertEqual(result["searchQuery"], "")
        self.assertEqual(result["references"][0]["id"], self.detail.enzyme_id)
        return result["answer"]

    async def test_record_id_and_multiple_topics(self):
        self.assertIn("ENZ000982", await self.ask("这条记录的库编号是什么？"))
        answer = await self.ask("这个酶的物种和分数是什么？")
        self.assertIn("Panax ginseng", answer)
        self.assertIn("0.285", answer)

    async def test_reactions_and_citations(self):
        answer = await self.ask("这条记录关联哪些反应和可查的文献？")
        for value in ("A = B", "3 条证据", "PMID 15356323", "DOI 10.example/paper"):
            self.assertIn(value, answer)

    async def test_missing_fields_and_zero_score(self):
        self.detail.organism_name = None
        self.detail.deep_solnet_score = 0
        self.detail.evidence = []
        answer = await self.ask("What is this record's species, score and evidence?", "en")
        self.assertIn("No organism", answer)
        self.assertIn("0.000", answer)
        self.assertIn("No evidence", answer)

    def test_explicit_lookup_does_not_use_current_record(self):
        self.assertFalse(assistant.asks_about_record("查找 ENZ000744 的物种", self.detail.enzyme_id))
        self.assertFalse(assistant.asks_about_record("搜索反应名称", self.detail.enzyme_id))
