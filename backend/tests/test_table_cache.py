import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from app.services.table_cache import TableIdCache


class TableIdCacheTests(unittest.IsolatedAsyncioTestCase):
    async def test_concurrent_reads_share_one_load(self):
        cache = TableIdCache()
        calls = 0

        async def load():
            nonlocal calls
            calls += 1
            await asyncio.sleep(0)
            return ("A", "B")

        pages = await asyncio.gather(*(cache.get_or_load(b"query", load) for _ in range(5)))
        self.assertEqual(pages, [("A", "B")] * 5)
        self.assertEqual(calls, 1)

    async def test_expiry_is_measured_from_load(self):
        cache = TableIdCache(ttl=300)
        load = AsyncMock(side_effect=[("A",), ("B",)])
        with patch("app.services.table_cache.monotonic", return_value=10) as clock:
            self.assertEqual(await cache.get_or_load(b"q", load), ("A",))
            clock.return_value += 299
            self.assertEqual(await cache.get_or_load(b"q", load), ("A",))
            clock.return_value += 1
            self.assertEqual(await cache.get_or_load(b"q", load), ("B",))

    async def test_budget_evicts_least_recent_and_skips_oversize_entries(self):
        cache = TableIdCache()
        load = AsyncMock(return_value=("A",))
        await cache.get_or_load(b"a", load)
        cache.budget = 2 * cache.used
        for key in (b"b", b"a", b"c"):
            await cache.get_or_load(key, load)
        self.assertEqual(list(cache.entries), [b"a", b"c"])
        large = ("A" * cache.budget,)
        self.assertEqual(await cache.get_or_load(b"d", AsyncMock(return_value=large)), large)
        self.assertNotIn(b"d", cache.entries)
        self.assertLessEqual(cache.used, cache.budget)
