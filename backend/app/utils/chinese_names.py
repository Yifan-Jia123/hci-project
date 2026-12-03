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
