import json
import re
import unicodedata
from difflib import SequenceMatcher
from pathlib import Path
from typing import Optional


NAME_CATALOG = json.loads(
    (Path(__file__).resolve().parent.parent / "data" / "chinese_names.json").read_text(encoding="utf-8")
)


def normalized(value: str) -> str:
    return unicodedata.normalize("NFKC", value).strip().casefold().replace("‐", "-").replace("‑", "-")


COMPOUND_ENTRIES = {e["id"]: e for e in NAME_CATALOG["compounds"]}


COMPOUND_NAMES = {
    entry["id"]: {normalized(s) for s in [entry["english"], entry["zh"], *entry["aliases"]] if s}
    for entry in NAME_CATALOG["compounds"]
}


def compound_matches(value: str, partial: bool = False) -> set[str]:
    term = normalized(value)
    if not term:
        return set()
    return {cid for cid, names in COMPOUND_NAMES.items()
            if term in names or (partial and any(term in name for name in names))}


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
    if "compounds" in selected:
        ids = compound_matches(value)
        if len(ids) == 1:
            return COMPOUND_ENTRIES[next(iter(ids))]["english"]
        if len(ids) > 1:
            return value
    for group in selected:
        for entry in NAME_CATALOG["legacyTerms" if group == "compounds" else group]:
            if value.strip() in [entry["zh"], *entry["aliases"]]:
                return entry["english"]
    return value


def compound_name(value: str) -> str:
    raw = unicodedata.normalize("NFKC", value).strip()
    stereo = re.fullmatch(r"\(?\s*(\d+)\s*([RS])\s*\)?\s*[-‐‑–]?\s*(.+)", raw, re.I)
    if stereo:
        base = next((e["english"] for e in NAME_CATALOG["legacyTerms"]
                     if stereo[3].strip() in [e["zh"], *e["aliases"]]), stereo[3].strip())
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
