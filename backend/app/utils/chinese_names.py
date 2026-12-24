import json
import re
import unicodedata
from difflib import SequenceMatcher
from pathlib import Path
from typing import Optional


NAME_CATALOG = json.loads(
    (Path(__file__).resolve().parent.parent / "data" / "chinese_names.json").read_text(encoding="utf-8")
)


def resolve_chinese_name(value: str, field: Optional[str] = None) -> str:
    if field == "auto":
        field = None
    groups = {
        "compound": ["compounds"],
        "compound_name": ["compounds"],
        "organism": ["organisms"],
        "species": ["organisms"],
    }
    selected = groups.get(field, [] if field else ["compounds", "organisms"])
    for group in selected:
        for entry in NAME_CATALOG[group]:
            if value.strip() in [entry["zh"], *entry["aliases"]]:
                return entry["english"]
    return value


def compound_name(value: str) -> str:
    raw = unicodedata.normalize("NFKC", value).strip()
    stereo = re.fullmatch(r"\(?\s*(\d+)\s*([RS])\s*\)?\s*[-‐‑–]?\s*(.+)", raw, re.I)
    if stereo:
        base = resolve_chinese_name(stereo[3].strip(), "compound")
        return f"({stereo[1]}{stereo[2].upper()})-{base}"
    return resolve_chinese_name(raw, "compound")


def similar_compound_names(value: str, names: list[str]) -> list[str]:
    """Return suggestions only, never use similarity as an identity match."""
    query = compound_name(value).casefold()
    if query.isdigit() or query.startswith("chebi:"):
        return []
    prefix = re.match(r"^\(\d+[rs]\)-", query)
    tag = prefix[0] if prefix else ""
    base = query[len(tag):]
    if len(base) < 2:
        return []
    scores = {}
    if re.search(r"[\u4e00-\u9fff]", base):
        for entry in NAME_CATALOG["compounds"]:
            score = max(SequenceMatcher(None, base, s).ratio() for s in [entry["zh"], *entry["aliases"]])
            if score >= 0.66:
                scores[tag + entry["english"].casefold()] = score
    elif len(base) >= 4:
        for name in names:
            if not name.startswith(tag):
                continue
            candidate = name[len(tag):]
            if abs(len(candidate) - len(base)) > max(2, len(base) // 4):
                continue
            score = SequenceMatcher(None, base, candidate).ratio()
            if score >= 0.78:
                scores[name] = score
    return sorted(scores, key=scores.get, reverse=True)


def compound_suggestion_queries(value: str) -> list[str]:
    raw = value.strip()
    queries = [compound_name(raw).lower()]
    if raw and any("\u4e00" <= character <= "\u9fff" for character in raw):
        for entry in NAME_CATALOG["compounds"]:
            if any(raw in name for name in [entry["zh"], *entry["aliases"]]):
                queries.append(entry["english"].lower())
    return list(dict.fromkeys(queries))
