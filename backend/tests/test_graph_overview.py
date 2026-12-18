import asyncio
import json
import unittest
from unittest.mock import patch

from app.routers import graph
from app.schemas.compound import CompoundCard
from app.schemas.graph import GraphPayload


class GraphOverviewTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.multiple(
            graph, _overview_json=None, _overview_expires=0, _overview_lock=asyncio.Lock(),
        ))
        self.clock = self.enterContext(patch.object(graph, "monotonic", return_value=10))
        self.build = self.enterContext(patch.object(graph, "build_graph_payload"))
        self.payload = GraphPayload(nodes=[CompoundCard(compound_id="C1", name="测试")])
        self.build.return_value = self.payload

    async def request(self, **overrides):
        params = dict(center_compound_id=None, depth=1, limit_nodes=300,
                      selection_mode="global", source_types=None, review_statuses=None)
        return await graph.get_graph(db=None, **{**params, **overrides})

    async def test_concurrent_requests_share_json_until_expiry(self):
        async def load(*args, **kwargs):
            await asyncio.sleep(0)
            return self.payload

        self.build.side_effect = load
        responses = await asyncio.gather(*(self.request() for _ in range(4)))
        self.build.assert_awaited_once()
        for response in responses:
            self.assertEqual(response.media_type, "application/json")
            self.assertEqual(json.loads(response.body)["data"], self.payload.model_dump(by_alias=True))
        self.clock.return_value += 60
        await self.request()
        self.assertEqual(self.build.await_count, 2)

    async def test_scoped_graphs_bypass_and_preserve_overview(self):
        original = await self.request()
        self.build.return_value = GraphPayload()
        for scope in (dict(center_compound_id="C1"), dict(source_types=["TREMBL"]),
                      dict(review_statuses=["reviewed"]), dict(limit_nodes=60)):
            self.assertEqual((await self.request(**scope)).data["nodes"], [])
        self.assertEqual((await self.request()).body, original.body)
        self.assertEqual(self.build.await_count, 5)

    async def test_empty_and_oversized_graphs_do_not_stay_cached(self):
        large = GraphPayload(nodes=[CompoundCard(compound_id="C2", name="x" * (8 * 1024 * 1024))])
        self.build.side_effect = [GraphPayload(), large, self.payload]
        await self.request()
        await self.request()
        response = await self.request()
        self.assertEqual(json.loads(response.body)["data"]["nodes"][0]["compoundId"], "C1")
        self.assertEqual(self.build.await_count, 3)
