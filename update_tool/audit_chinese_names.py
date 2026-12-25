"""Audit the compound inventory, legacy labels and current ID-based lookup."""
import csv
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.utils.compound_filters import EXCLUDED_COMMON_COMPOUND_IDS
from app.utils.chinese_names import NAME_CATALOG, compound_matches


def read_tsv(path):
    with (ROOT / path).open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle, delimiter="\t"))


def audit():
    inventory = read_tsv("for_compound_card/uniprotkb_terpene_compounds.tsv")
    pairs = read_tsv("for_graph/uniprotkb_terpene_pairs.tsv")
    frequency = Counter(cid for pair in pairs for cid in {pair["Substrate ChEBI"], pair["Product ChEBI"]})
    ids = [row["ChEBI ID"] for row in inventory]
    entries = {e["id"]: e for e in NAME_CATALOG["compounds"]}
    if len(set(ids)) != len(ids) or set(entries) != set(ids) or len(entries) != len(NAME_CATALOG["compounds"]):
        raise ValueError("Inventory and catalog IDs differ or contain duplicates")

    legacy = {e["english"]: e for e in NAME_CATALOG["legacyTerms"]}
    output = []
    for row in inventory:
        cid, english = row["ChEBI ID"], row["Name"]
        entry = entries[cid]
        if entry["english"] != english or not entry["englishSource"] or (entry["zh"] and not entry["nameSources"]):
            raise ValueError(f"Invalid name or provenance for {cid}")
        # Reproduce the previous frontend's stereo/charge stripping for display.
        base = re.sub(r"^(?:\([^()]+\)-)+", "", english.lower())
        base = re.sub(r"\(\d*[-+]\)$", "", base)
        old_label = english.replace(base, legacy[base]["zh"]) if base in legacy else ""
        # Old exact resolver: a full displayed Chinese label had to map back to
        # the English name for THIS ID. A substring/family hit is insufficient.
        previous = ("缺中文名" if not old_label else
                    "已有中文名但精确检索未命中" if english not in legacy else "主名精确匹配")
        names = [s for s in [entry["zh"], *entry["aliases"]] if s]
        missing = [name for name in names if cid not in compound_matches(name)]
        status = "缺中文名" if not entry["zh"] else "已有中文名但搜不到" if missing else "可检索"
        if status == "可检索" and cid in EXCLUDED_COMMON_COMPOUND_IDS:
            status = "已有中文名但受图谱过滤"
        output.append((cid, english, frequency[cid], old_label, previous, entry["zh"], status, " | ".join(missing),
                       "项目过滤" if cid in EXCLUDED_COMMON_COMPOUND_IDS else "允许展示"))
    output.sort(key=lambda r: (-r[2], r[0]))
    report = ROOT / "for_compound_card/chinese_name_audit.tsv"
    with report.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle, delimiter="\t", lineterminator="\n")
        writer.writerow(["ChEBI ID", "英文名", "图谱底物产物对行数", "旧界面中文名", "旧版主名核对", "当前中文主名", "当前检索状态", "未命中别名", "图谱检索范围"])
        writer.writerows(output)
    print("Before:", dict(Counter(row[4] for row in output)))
    print("After:", dict(Counter(row[6] for row in output)))


if __name__ == "__main__":
    audit()
