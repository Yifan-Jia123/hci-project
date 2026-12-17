"""Short-lived, byte-budgeted lookup of ranked table IDs per API worker."""

import asyncio
import sys
from collections import OrderedDict
from time import monotonic
from typing import Awaitable, Callable
from weakref import WeakValueDictionary


class TableIdCache:
    def __init__(self, budget: int = 32 * 1024 * 1024, ttl: float = 300):
        self.budget = budget
        self.ttl = ttl
        self.used = 0
        self.entries: OrderedDict[bytes, tuple[float, int, tuple[str, ...]]] = OrderedDict()
        self.locks: WeakValueDictionary[bytes, asyncio.Lock] = WeakValueDictionary()

    async def get_or_load(
        self, key: bytes, load: Callable[[], Awaitable[tuple[str, ...]]],
    ) -> tuple[str, ...]:
        # Concurrent requests share the ranking, never the SQLAlchemy session.
        lock = self.locks.setdefault(key, asyncio.Lock())
        async with lock:
            now = monotonic()
            for expired in [k for k, (until, _, _) in self.entries.items() if until <= now]:
                self.used -= self.entries.pop(expired)[1]
            if key in self.entries:
                self.entries.move_to_end(key)
                return self.entries[key][2]

            ids = await load()
            # Charge the tuple, its strings and a conservative allowance for
            # the digest, expiration time and Python mapping overhead.
            size = sys.getsizeof(ids) + sum(map(sys.getsizeof, ids)) + 512
            if size <= self.budget:
                while self.used + size > self.budget or len(self.entries) >= 128:
                    self.used -= self.entries.popitem(last=False)[1][1]
                self.entries[key] = (monotonic() + self.ttl, size, ids)
                self.used += size
            return ids
