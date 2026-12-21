import json
import logging
import re
from typing import Literal

import httpx
from fastapi import APIRouter, Depends
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.deps import get_db
from app.schemas.common import ApiResponse, CamelModel
from app.services.entity_service import load_enzyme_detail
from app.services.graph_service import suggest_displayable_compounds
from app.services.pathway_service import PathwayInputError, search_pathways
from app.services.search_service import search_enzyme_table


router = APIRouter()
logger = logging.getLogger(__name__)


class AskRequest(CamelModel):
    question: str = Field(min_length=2, max_length=500)
    enzyme_id: str | None = None
    source_types: list[str] = []
    language: Literal["zh", "en"] = "zh"


def pathway_tokens(question: str) -> tuple[str, str] | None:
    match = re.search(r"(?:从|from)\s*([A-Za-z0-9_:.\-]+)\s*(?:到|至|to|→|->)\s*([A-Za-z0-9_:.\-]+)", question, re.I)
    if match:
        return match.group(1), match.group(2)
    return None


def search_term(question: str) -> str:
    identifier = re.search(r"\b(?:ENZ\d+|CHEBI:\d+|EC\s*\d+(?:\.\d+){1,3}|[A-Z][0-9][A-Z0-9]{4,8})\b", question, re.I)
    if identifier:
        return identifier.group().strip()
    quoted = re.search(r"[“\"']([^”\"']{2,80})[”\"']", question)
    if quoted:
        return quoted.group(1).strip()
    cleaned = re.sub(r"^(请|帮我|能否|可以|我想|查找|查一下|搜索|找找|找|关于|请问|有哪些|有没有|介绍一下|介绍|what is|find|search for)\s*", "", question.strip(), flags=re.I)
    cleaned = re.sub(r"(的?酶|的?化合物|的?反应|的?通路|是什么|有哪些|有没有|相关信息|相关记录|的信息|吗|呢|？|\?|。)$", "", cleaned).strip()
    return cleaned[:80]


def enzyme_facts(detail) -> dict:
    return {
        "id": detail.enzyme_id,
        "name": detail.primary_name,
        "uniprot": detail.uniprot_id,
        "organism": detail.organism_name,
        "gene": detail.gene.gene_name if detail.gene else None,
        "source": detail.source_type,
        "review": detail.review_status,
        "length": detail.length,
        "deepSolnetScore": detail.deep_solnet_score,
        "membrane": detail.membrane,
        "reactions": [
            {
                "id": reaction.reaction_id,
                "equation": reaction.equation,
                "ec": reaction.ec_number,
                "substrates": [item.name for item in reaction.substrates],
                "products": [item.name for item in reaction.products],
            }
            for reaction in detail.reactions[:12]
        ],
        "goTerms": [term.go_term for term in detail.go_terms[:8]],
        "evidenceCount": len(detail.evidence),
    }


RECORD_TOPICS = {
    "id": r"库编号|记录编号|酶编号|(?<![A-Za-z])编号|(?<![A-Za-z])(?:database|record|enzyme|atlas)\s*id\b|(?<![A-Za-z])id(?![A-Za-z])",
    "organism": r"物种|organism|species",
    "score": r"分数|评分|参考分|score|solubility|deepsolnet",
    "gene": r"基因|gene\b",
    "sequence": r"序列|sequence|长度|length",
    "reaction": r"反应|催化|reaction|cataly[sz]",
    "evidence": r"文献|证据|引用|reference|evidence|paper|citation|pubmed|doi\b",
}


def asks_about_record(question: str, enzyme_id: str) -> bool:
    # A new lookup must not silently answer about the record in the background.
    target = re.search(r"ENZ\d+|CHEBI:\d+|RHEA:\d+", question, re.I)
    if target:
        return target.group().upper() == enzyme_id.upper()
    if re.search(r"查找|搜索|检索|(?<!\w)(find|search)\b", question, re.I):
        return False
    return bool(re.search(r"这[个条](?:酶|记录)|当前(?:酶|记录)|它|酶的|(?:this|current) (?:enzyme|record)|\bits\b", question, re.I)
                or any(re.search(pattern, question, re.I) for pattern in RECORD_TOPICS.values()))


def record_answer(question: str, detail: dict, language: str) -> str:
    zh = language == "zh"
    topics = [key for key, pattern in RECORD_TOPICS.items() if re.search(pattern, question, re.I)]
    lines = []
    for topic in topics or ["reaction"]:
        if topic == "id":
            lines.append(f"库编号为 {detail['id']}。" if zh else f"The database ID is {detail['id']}.")
        elif topic == "organism":
            organism = detail["organism"]
            if organism:
                lines.append(f"来源物种为 {organism}。" if zh else f"The recorded organism is {organism}.")
            else:
                lines.append("未记录物种。" if zh else "No organism is recorded.")
        elif topic == "score":
            score = detail["deepSolnetScore"]
            if score is not None:
                lines.append(f"DeepSolNet 模型参考分为 {score:.3f}。" if zh else f"The DeepSolNet reference score is {score:.3f}.")
            else:
                lines.append("未记录 DeepSolNet 分数。" if zh else "No DeepSolNet score is recorded.")
        elif topic == "gene":
            gene = detail["gene"]
            if gene:
                lines.append(f"基因名为 {gene}。" if zh else f"The recorded gene is {gene}.")
            else:
                lines.append("未记录基因名。" if zh else "No gene name is recorded.")
        elif topic == "sequence":
            length = detail["length"]
            if length:
                lines.append(f"蛋白质长度为 {length} 个氨基酸。" if zh else f"The protein length is {length} amino acids.")
            else:
                lines.append("未记录蛋白质长度。" if zh else "No protein length is recorded.")
        elif topic == "reaction":
            reactions = detail["reactions"]
            count = detail.get("reactionCount", len(reactions))
            if not reactions:
                lines.append("未记录关联反应。" if zh else "No reaction is recorded.")
                continue
            lines.append(f"共关联 {count} 条反应。" if zh else f"This record has {count} reactions.")
            lines.extend(f"• {item['id']}  {item['equation']}" for item in reactions[:3])
            if count > 3:
                lines.append("其余反应可在详情页查看。" if zh else "See the detail page for the remaining reactions.")
        elif topic == "evidence":
            count = detail["evidenceCount"]
            if not count:
                lines.append("未记录文献证据。" if zh else "No evidence is recorded.")
                continue
            lines.append(f"共 {count} 条证据，完整列表见详情页的文献栏目。" if zh else f"See References for all {count} evidence entries.")
            lines.extend(f"• {citation}" for citation in detail.get("citations", []))
    return "\n".join(lines)


def database_answer(question: str, facts: dict, language: str) -> str:
    detail = facts["currentEnzyme"]
    hits = facts["enzymeHits"]
    compounds = facts["compoundHits"]
    if detail and not facts["pathway"]:
        return record_answer(question, detail, language)
    if language == "en":
        if facts["pathway"]:
            return f"Found {facts['pathway']['total']} pathways from {facts['pathway']['start']} to {facts['pathway']['end']}. Open the graph to inspect the routes."
        if hits:
            return f"Found {facts['enzymeTotal']} matching enzymes. Open a record below or view all results."
        if compounds:
            return f"Found {len(compounds)} matching compounds. Open one in the graph below."
        return "No matching record found. Try an enzyme name, UniProt ID, EC number, or compound name. For pathways, ask “from CHEBI:… to CHEBI:…”."
    if facts["pathway"]:
        return f"从 {facts['pathway']['start']} 到 {facts['pathway']['end']} 检索到 {facts['pathway']['total']} 条通路，可打开图谱查看。"
    if hits:
        return f"检索到 {facts['enzymeTotal']} 条匹配酶记录，下面列出前 {len(hits)} 条。"
    if compounds:
        return f"找到 {len(compounds)} 个匹配的化合物，点击可在图谱中定位。"
    return "数据库中没有找到匹配记录。可以换用酶名、UniProt ID、EC 编号或化合物名称；通路可问“从 CHEBI:… 到 CHEBI:…”。"


async def model_answer(question: str, facts: dict, language: str) -> tuple[str, bool | None] | None:
    if not settings.assistant_api_key:
        return None
    instructions = (
        "Answer questions about Terpene Atlas and its records using the supplied JSON facts. "
        "Never invent database records, IDs, pathways, scores or citations: anything presented as "
        "coming from Terpene Atlas must trace back to the facts. "
        "If the facts do not cover the question (no matching record), do not refuse: answer from your "
        "own scientific knowledge and say in one short sentence that Terpene Atlas has no matching "
        "record, so this part is the assistant's own knowledge. "
        "Start the reply with a first line containing exactly [grounded] when the answer relies on the "
        "supplied facts, or [knowledge] when it relies on your own knowledge; that marker line is "
        "stripped before display. "
        "DeepSolNet is a model reference score, not a solubility label or calibrated probability. "
        "Be concise. Reply in Chinese when language is zh, otherwise English."
    )
    def finalize(text: str) -> tuple[str, bool | None] | None:
        grounded: bool | None = None
        first, _, rest = text.partition("\n")
        tag = first.strip().lower()
        if tag in ("[grounded]", "[knowledge]"):
            grounded = tag == "[grounded]"
            text = rest.strip()
        return (text, grounded) if text else None

    try:
        async with httpx.AsyncClient(timeout=60) as client:
            # Reasoning models spend output tokens on reasoning; a small cap
            # truncated answers mid-word (status "incomplete").
            for attempt, cap in ((1, 4096), (2, 8192)):
                response = await client.post(
                    f"{settings.assistant_base_url.rstrip('/')}/responses",
                    headers={"Authorization": f"Bearer {settings.assistant_api_key}"},
                    json={
                        "model": settings.assistant_model,
                        "instructions": instructions,
                        "input": [{"role": "user", "content": json.dumps({"language": language, "question": question, "facts": facts}, ensure_ascii=False)}],
                        "max_output_tokens": cap,
                    },
                )
                response.raise_for_status()
                payload = response.json()
                status = payload.get("status")
                answer = "".join(
                    part.get("text", "")
                    for item in payload.get("output", [])
                    for part in item.get("content", [])
                    if part.get("type") == "output_text"
                ).strip()
                if answer and status != "incomplete":
                    done = finalize(answer)
                    if done:
                        return done
                elif answer and attempt == 2:
                    # Still capped: cut at the last sentence so the user never
                    # sees a word sliced in half.
                    cut = max(answer.rfind("\n"), answer.rfind("。"), answer.rfind(". "))
                    trimmed = answer[:cut + 1].strip() if cut > 40 else answer
                    done = finalize(trimmed)
                    if done:
                        logger.warning("assistant model answer hit the token cap; trimmed at last sentence boundary")
                        return done
                logger.warning("assistant model returned unusable answer (status=%s, attempt %d)", status, attempt)
            return None
    except (httpx.HTTPError, ValueError, KeyError) as error:
        # Silent fallback to database mode hid cold-start timeouts; log instead.
        logger.warning("assistant model call failed, falling back to database mode: %r", error)
        return None


@router.post("/assistant/ask")
async def ask_assistant(request: AskRequest, db: AsyncSession = Depends(get_db)):
    question = request.question.strip()
    endpoints = pathway_tokens(question)
    pathway = None
    if endpoints:
        try:
            cards, _, total = await search_pathways(
                db,
                start_compound_id=endpoints[0],
                end_compound_id=endpoints[1],
                source_types=request.source_types,
                limit=3,
            )
            pathway = {
                "start": endpoints[0],
                "end": endpoints[1],
                "total": total,
                "routes": [{"summary": card.summary, "steps": card.step_count} for card in cards],
            }
        except PathwayInputError as error:
            message = error.message if request.language == "zh" else "The pathway endpoints could not be resolved."
            return ApiResponse(data={"answer": message, "mode": "database", "references": [], "searchQuery": "", "enzymeTotal": 0, "pathway": None})
    term = search_term(question)
    use_current = bool(request.enzyme_id and re.search(r"这个酶|当前酶|它|this enzyme|current enzyme|催化|序列|文献|score|分数|物种|基因|反应|酶的|its\b", question, re.I))
    if not settings.assistant_api_key and request.enzyme_id:
        use_current = not endpoints and asks_about_record(question, request.enzyme_id)
    detail = await load_enzyme_detail(db, request.enzyme_id) if use_current else None
    if use_current:
        term = ""
    if endpoints:
        detail = None
        term = ""
    enzyme_hits, enzyme_total = await search_enzyme_table(db, q=term, source_types=request.source_types, limit=5) if term else ([], 0)
    compound_hits = await suggest_displayable_compounds(db, q=term, limit=4) if term else []
    facts = {
        "currentEnzyme": enzyme_facts(detail) if detail else None,
        "enzymeTotal": enzyme_total,
        "enzymeHits": [{"id": hit.enzyme_id, "name": hit.primary_name, "organism": hit.organism_name, "ec": hit.ec_numbers} for hit in enzyme_hits],
        "compoundHits": [{"id": hit.compound_id, "name": hit.name} for hit in compound_hits],
        "pathway": pathway,
    }
    references = []
    if detail:
        references.append({"kind": "enzyme", "id": detail.enzyme_id, "label": detail.primary_name})
    references.extend({"kind": "enzyme", "id": hit.enzyme_id, "label": hit.primary_name} for hit in enzyme_hits if not detail or hit.enzyme_id != detail.enzyme_id)
    references.extend({"kind": "compound", "id": hit.compound_id, "label": hit.name} for hit in compound_hits)
    generated = await model_answer(question, facts, request.language)
    generated_answer, generated_ground = generated if generated else (None, None)
    if not generated_answer and detail:
        # Add local display data only after model processing. Evidence rows
        # without a usable identifier still count, but cannot be cited by ID.
        citations = []
        for item in detail.evidence:
            identifier = f"PMID {item.pubmed_id}" if item.pubmed_id else f"DOI {item.doi}" if item.doi else item.url
            if identifier:
                citations.append(f"{identifier}  {item.title or ''}".strip())
        facts["currentEnzyme"]["citations"] = list(dict.fromkeys(citations))[:3]
        facts["currentEnzyme"]["reactionCount"] = len(detail.reactions)
    if generated_answer:
        grounded = generated_ground if generated_ground is not None else bool(detail or enzyme_hits or compound_hits or pathway)
    else:
        grounded = True
    return ApiResponse(data={
        "answer": generated_answer or database_answer(question, facts, request.language),
        "mode": "ai" if generated_answer else "database",
        "grounded": grounded,
        "references": references,
        "searchQuery": term,
        "enzymeTotal": enzyme_total,
        "pathway": {"start": endpoints[0], "end": endpoints[1]} if pathway else None,
    })
