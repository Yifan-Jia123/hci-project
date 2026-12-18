import asyncio
from time import monotonic

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Optional, List

from app.deps import get_db
from app.schemas.common import ApiResponse, CamelModel
from app.services.graph_service import (
    build_graph_payload,
    build_graph_payload_for_enzymes,
    expand_edge_group,
    build_map_scope_payload,
)

router = APIRouter()


class ByEnzymesRequest(CamelModel):
    enzyme_ids: List[str] = []
    source_types: Optional[List[str]] = None
    review_statuses: Optional[List[str]] = None
    limit_nodes: Optional[int] = 80


class MapScopeRequest(CamelModel):
    q: str
    source_types: Optional[List[str]] = None
    review_statuses: Optional[List[str]] = None
    limit_reactions: int = 14
    limit_nodes: int = 90


@router.post("/graph/map-scope")
async def map_scope(
    body: MapScopeRequest,
    db: AsyncSession = Depends(get_db),
):
    result = await build_map_scope_payload(
        db,
        q=body.q,
        source_types=body.source_types,
        review_statuses=body.review_statuses,
        limit_reactions=body.limit_reactions,
        limit_nodes=body.limit_nodes,
    )
    return ApiResponse(data=result)


@router.post("/graph/by-enzymes")
async def get_graph_by_enzymes(
    body: ByEnzymesRequest,
    db: AsyncSession = Depends(get_db),
):
    payload = await build_graph_payload_for_enzymes(
        db,
        enzyme_ids=body.enzyme_ids,
        source_types=body.source_types,
        review_statuses=body.review_statuses,
        limit_nodes=body.limit_nodes,
    )
    return ApiResponse(data=payload.model_dump(by_alias=True))


# One serialized, public overview per worker. Centered and filtered graphs
# never share this snapshot. An expired entry is rebuilt by just one caller.
_overview_lock = asyncio.Lock()
_overview_json: bytes | None = None
_overview_expires = 0.0


async def _overview(db: AsyncSession) -> Response:
    global _overview_json, _overview_expires
    async with _overview_lock:
        if _overview_json is not None and monotonic() < _overview_expires:
            return Response(_overview_json, media_type="application/json")
        _overview_json = None
        graph = await build_graph_payload(db, selection_mode="global", limit_nodes=300)
        response = Response(ApiResponse(data=graph).model_dump_json(by_alias=True),
                            media_type="application/json")
        if graph.nodes and len(response.body) <= 8 * 1024 * 1024:
            _overview_json = response.body
            _overview_expires = monotonic() + 60
        return response


@router.get("/graph")
async def get_graph(
    center_compound_id: Optional[str] = Query(None, description="中心化合物ID"),
    depth: int = Query(2, description="展开层数"),
    limit_nodes: Optional[int] = Query(None, description="最大节点数"),
    selection_mode: Optional[str] = Query(None, description="节点选择模式"),
    source_types: Optional[List[str]] = Query(None, description="来源筛选"),
    review_statuses: Optional[List[str]] = Query(None, description="审核状态筛选"),
    db: AsyncSession = Depends(get_db),
):
    if (not center_compound_id and selection_mode == "global" and limit_nodes == 300
            and not source_types and not review_statuses):
        return await _overview(db)

    payload = await build_graph_payload(
        db,
        center_compound_id=center_compound_id,
        depth=depth,
        limit_nodes=limit_nodes,
        selection_mode=selection_mode,
        source_types=source_types,
        review_statuses=review_statuses,
    )
    return ApiResponse(data=payload.model_dump(by_alias=True))


@router.get("/graph/edge-groups/{edge_group_id}/edges")
async def expand_edge_group_endpoint(
    edge_group_id: str,
    source_types: Optional[List[str]] = Query(None, description="搜索集：只在圈定的来源里展开"),
    review_statuses: Optional[List[str]] = Query(None, description="审核状态筛选"),
    db: AsyncSession = Depends(get_db),
):
    edges = await expand_edge_group(
        db, edge_group_id, source_types=source_types, review_statuses=review_statuses
    )
    return ApiResponse(data={
        "edgeGroupId": edge_group_id,
        "edges": [e.model_dump(by_alias=True) for e in edges],
    })
