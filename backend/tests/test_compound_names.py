import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app.services import graph_service, pathway_service
from app.utils.chinese_names import COMPOUND_ENTRIES


class CompoundNameTests(unittest.IsolatedAsyncioTestCase):
    async def test_shared_alias_keeps_all_ids_and_selection_is_exact(self):
        ids = {"CHEBI:15382", "CHEBI:15383", "CHEBI:15384"}
        # A database may use another English spelling after an import.
        rows = [SimpleNamespace(compound_id=cid, chebi_id=cid, name="alternate " + cid) for cid in ids]
        with patch.object(graph_service, "_fetch_all_displayable_compounds", AsyncMock(return_value=rows)):
            for query in ("苧", "苧烯"):
                candidates = await graph_service.suggest_displayable_compounds(None, query)
                self.assertEqual({c.compound_id for c in candidates}, ids)
            with self.assertRaises(pathway_service.PathwayInputError) as error:
                await pathway_service._resolve_token(None, "苧烯", "start")
            self.assertEqual(error.exception.code, "COMPOUND_AMBIGUOUS")
            self.assertEqual({c["compoundId"] for c in error.exception.details["candidates"]}, ids)
            for cid in ids:
                family = await graph_service.resolve_compound_family(None, cid)
                self.assertEqual([c.compound_id for c in family], [cid])
                self.assertEqual(await pathway_service._resolve_token(None, cid, "start"), cid)
                self.assertTrue(COMPOUND_ENTRIES[cid]["zh"])
