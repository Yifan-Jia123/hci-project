import unittest
from unittest.mock import AsyncMock, patch

from sqlalchemy import create_engine

from app.services import search_service as search


class EnzymeIdSearchTests(unittest.IsolatedAsyncioTestCase):
    async def test_id_filters_work_without_enzyme_ids_in_search_index(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        with engine.connect() as conn, patch.object(search, "_search_index_ready", return_value=True):
            conn.exec_driver_sql("CREATE TABLE enzyme (enzyme_id TEXT PRIMARY KEY, source_type TEXT, organism_name TEXT)")
            conn.exec_driver_sql("INSERT INTO enzyme VALUES ('ENZ000982', 'swiss_prot', 'Alpha'), ('ENZ000744', 'swiss_prot', 'Beta')")
            db = AsyncMock()
            db.execute.side_effect = conn.execute

            async def match(query, **filters):
                return await search._table_matches(db, query, "auto", search.ScopeFilters(**filters), limit=1)

            for query in ("ENZ000982", "enzyme_id:ENZ000982", "ENZ000982 OR ENZ000744"):
                found = await match(query, display_source_types=["swiss_prot"], organism_names=["Alpha"])
                self.assertEqual([row[0] for row in found.rows], ["ENZ000982"])
                self.assertEqual(found.total, 1)
                conflict = await match(query, source_types=["trembl"], display_source_types=["swiss_prot"])
                self.assertEqual(conflict.total, 0)
            prefix = await match("ENZ000", source_types=["swiss_prot"])
            self.assertEqual(len(prefix.rows), 1)
            self.assertEqual(prefix.total, 2)
