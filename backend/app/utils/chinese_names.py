import json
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


def compound_suggestion_queries(value: str) -> list[str]:
    raw = value.strip()
    queries = [resolve_chinese_name(raw, "compound").lower()]
    if raw and any("\u4e00" <= character <= "\u9fff" for character in raw):
        for entry in NAME_CATALOG["compounds"]:
            if any(raw in name for name in [entry["zh"], *entry["aliases"]]):
                queries.append(entry["english"].lower())
    return list(dict.fromkeys(queries))
