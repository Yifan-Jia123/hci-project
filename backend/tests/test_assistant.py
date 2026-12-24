import json
import unittest

import httpx
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app.routers import assistant
from app.services import graph_service, pathway_service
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

    async def test_stereo_lookup_and_fuzzy_candidates(self):
        rows = [SimpleNamespace(name=f"(4{s})-limonene", compound_id=f"id{s}", chebi_id=None) for s in "RS"]
        with (
            patch.object(graph_service, "_fetch_all_displayable_compounds", AsyncMock(return_value=rows)),
            patch.object(assistant, "search_enzyme_table", AsyncMock(return_value=([], 0))),
            patch.object(assistant, "model_answer", AsyncMock()) as model,
        ):
            for term in ("4R柠檬烯呢", "4R柠檬烯呢？", "（4r）-苧烯", "4R柠檬稀", "4R limonen"):
                result = (await assistant.ask_assistant(assistant.AskRequest(question=term), db=None)).data
                self.assertEqual([ref["id"] for ref in result["references"]], ["idR"])
                if "呢" in term:
                    self.assertEqual(result["searchQuery"], "(4R)-limonene")
            model.assert_not_awaited()

    async def test_fresh_lookup_ignores_previous_map_request(self):
        refusal = "我无法把条目标到图谱上——工作区是只读的，图谱当前已勾选数为 0、队列为空，我也不会声称做过任何修改。"
        request = assistant.AskRequest(
            question="柠檬烯", context={"page": "home"},
            history=[{"question": "给我在图谱上标出来", "answer": refusal, "references": []}],
        )
        compound = SimpleNamespace(compound_id="CHEBI:15384", name="limonene")
        enzyme = SimpleNamespace(enzyme_id="ENZ000030", primary_name="Limonene synthase",
                                 organism_name="Coffea arabica", ec_numbers=[])
        with (
            patch.object(assistant, "search_enzyme_table", AsyncMock(return_value=([enzyme], 48))),
            patch.object(assistant, "suggest_displayable_compounds", AsyncMock(return_value=[compound])),
            patch.object(assistant, "model_answer", AsyncMock(return_value=(refusal, True))) as model,
        ):
            result = (await assistant.ask_assistant(request, db=None)).data
        facts = model.await_args.args[1]
        self.assertNotIn("workspace", facts)
        self.assertNotIn("recentTurns", facts)
        self.assertIsNone(model.await_args.args[3])
        self.assertEqual(result["mode"], "database")
        self.assertIn("48", result["answer"])
        self.assertNotIn("只读", result["answer"])

    async def test_followup_reloads_displayed_reference(self):
        request = assistant.AskRequest(
            question="第二个的物种呢？",
            context={"page": "search", "query": "Sample"},
            history=[{"question": "查找 Sample", "answer": "two", "references": [
                {"kind": "enzyme", "id": "ENZ000001"}, {"kind": "enzyme", "id": "ENZ000982"},
            ]}],
        )
        with (
            patch.object(assistant, "load_enzyme_detail", AsyncMock(return_value=self.detail)) as load,
            patch.object(assistant, "model_answer", AsyncMock(return_value=None)) as model,
        ):
            result = (await assistant.ask_assistant(request, db=None)).data
        load.assert_awaited_once_with(None, "ENZ000982")
        self.assertIn("Panax ginseng", result["answer"])
        facts = model.await_args.args[1]
        self.assertEqual(facts["workspace"]["query"], "Sample")
        self.assertEqual(facts["recentTurns"][0]["answer"], "two")
        request.question = "第三个呢？"
        self.assertIsNone(assistant.followup_reference(request))
        request.question = "查找 ENZ000123"
        self.assertIsNone(assistant.followup_reference(request))
        request.context.library = assistant.LibrarySnapshot(
            page=2, total=50, visibleIds=["A", "B"], checked=["C", "D"], checkedCount=2,
        )
        request.question = "当前页第二条的物种呢？"
        self.assertEqual(assistant.followup_reference(request).id, "B")
        request.question = "勾选的第二个呢？"
        self.assertEqual(assistant.followup_reference(request).id, "D")


class ModelTests(unittest.IsolatedAsyncioTestCase):
    async def test_pathway_intent_preserves_explicit_endpoints(self):
        req = assistant.AskRequest(question="终点是4S柠檬烯，起点是4R柠檬烯，找条通路")
        valid = {"status": "search", "start": "4R柠檬烯", "end": "4S柠檬烯", "via": []}
        for result in [valid, dict(valid, start="柠檬烯"), dict(valid, via=["invented"])]:
            content = json.dumps(result)
            transport = httpx.MockTransport(lambda _: httpx.Response(200, json={"choices": [{"message": {"content": content}}]}))
            client = httpx.AsyncClient(transport=transport)
            with (
                patch.multiple(assistant.settings, assistant_api_key="test", assistant_base_url="https://api.deepseek.com"),
                patch.object(assistant.httpx, "AsyncClient", return_value=client),
            ):
                data = (await assistant.pathway_intent(req)).data
            self.assertEqual(data, valid if result == valid else {"status": "unavailable"})

    async def test_stereo_endpoint_never_substitutes_another_family_member(self):
        family = [SimpleNamespace(name="limonene", compound_id="generic"),
                  SimpleNamespace(name="(4R)-limonene", compound_id="R")]
        with (
            patch.object(pathway_service, "resolve_compound_family", AsyncMock(return_value=family)) as resolve,
            patch.object(pathway_service, "suggest_displayable_compounds", AsyncMock(return_value=[])),
        ):
            self.assertEqual(await pathway_service._resolve_token(None, "4R柠檬烯", "start"), "R")
            resolve.assert_awaited_with(None, "(4R)-limonene")
            with self.assertRaises(pathway_service.PathwayInputError):
                await pathway_service._resolve_token(None, "（4S）-柠檬烯", "end")

    async def call_model(self, responses, base="https://api.deepseek.com/", model="deepseek-flash", context=None):
        self.requests = []

        def handle(request):
            self.requests.append(request)
            return responses.pop(0)

        client = httpx.AsyncClient(transport=httpx.MockTransport(handle))
        with (
            patch.multiple(assistant.settings, assistant_api_key="test", assistant_base_url=base, assistant_model=model),
            patch.object(assistant.httpx, "AsyncClient", return_value=client),
        ):
            return await assistant.model_answer("你好", {"enzymeTotal": 2}, "zh", context)

    async def test_read_only_tools(self):
        context = assistant.Workspace(page="downloads", queueCount=1, queue=["ENZ000982"])
        fn = {"name": "read_workspace", "arguments": '{"section":"queue"}'}
        calls = [{"type": "function", "function": fn, "id": "call_1"}]
        tool = {"finish_reason": "tool_calls", "message": {"tool_calls": calls}}
        final = {"finish_reason": "stop", "message": {"content": "[grounded]\n1 item"}}
        responses = [httpx.Response(200, json={"choices": [choice]}) for choice in (tool, final)]
        self.assertEqual(await self.call_model(responses, context=context), ("1 item", True))
        first, second = [json.loads(r.content) for r in self.requests]
        self.assertIn("tools", first)
        self.assertNotIn("tools", second)
        result = second["messages"][-1]
        self.assertEqual(result["tool_call_id"], "call_1")
        self.assertEqual(json.loads(result["content"])["items"], context.queue)
        fn["name"] = "clear_queue"
        with self.assertRaises(ValueError):
            assistant.workspace_results(calls, context)

    async def test_inline_markers_are_private(self):
        for tag, expected in [("grounded", True), ("knowledge", False)]:
            choice = {"finish_reason": "stop", "message": {"content": f"[{tag}] 柠檬烯"}}
            response = httpx.Response(200, json={"choices": [choice]})
            self.assertEqual(await self.call_model([response]), ("柠檬烯", expected))

    async def test_deepseek_retry_and_grounding(self):
        responses = [
            httpx.Response(200, json={"choices": [{"finish_reason": reason, "message": {"content": text}}]})
            for reason, text in [("length", "partial"), ("stop", "[grounded]\n两条记录")]
        ]
        self.assertEqual(await self.call_model(responses), ("两条记录", True))
        request = self.requests[-1]
        self.assertEqual(str(request.url), "https://api.deepseek.com/chat/completions")
        self.assertEqual(request.headers["Authorization"], "Bearer test")
        body = json.loads(request.content)
        self.assertEqual(body["model"], "deepseek-flash")
        self.assertEqual(body["thinking"]["type"], "disabled")
        self.assertEqual(body["max_tokens"], 8192)
        self.assertEqual(json.loads(body["messages"][1]["content"])["facts"]["enzymeTotal"], 2)

    async def test_deepseek_fallback(self):
        for response in [httpx.Response(401), httpx.Response(200, json={"choices": []})]:
            with self.assertLogs(assistant.logger, level="WARNING"):
                self.assertIsNone(await self.call_model([response]))

    async def test_openai_responses(self):
        part = {"type": "output_text", "text": "[knowledge]\nHello"}
        response = httpx.Response(200, json={"output": [{"content": [part]}]})
        result = await self.call_model([response], "https://api.openai.com/v1", "gpt-4.1-mini")
        self.assertEqual(result, ("Hello", False))
        self.assertEqual(self.requests[0].url.path, "/v1/responses")
        self.assertIn("input", json.loads(self.requests[0].content))
