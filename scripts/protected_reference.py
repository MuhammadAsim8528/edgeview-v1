"""Aggregate-only QA. Input is a private subprocess pipe, never a log."""
import csv
import io
import json
import re
import sqlite3
import sys
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from dbf_source_oracle import decode

CSV_COLUMNS = ["Date", "Importer", "Country", "Exporter", "Item", "Total FC (USD)"]


def header_diff(headers):
    return int(headers != CSV_COLUMNS)


if sys.argv[1:] == ["--test-headers"]:
    assert not header_diff(CSV_COLUMNS.copy())
    assert header_diff([name for name in CSV_COLUMNS if name != "Importer"])
    assert header_diff(CSV_COLUMNS + ["Item"])
    assert header_diff(CSV_COLUMNS[::-1])
    print("PASS 4 CSV header checks")
    sys.exit(0)

data = json.load(sys.stdin, parse_float=Decimal)
ref = decode(Path(sys.argv[1]))
rows, groups = data["rows"], data["groups"]
manifest = data["manifest"]
counts = Counter(rows=len(rows), groups=len(groups), cells=ref["cells"],
                 deleted=ref["deleted_records"], duplicates=ref["duplicate_occurrences"],
                 blanks=ref["blank_numeric_cells"], fields=ref["field_count"])
counts["manifest_diff"] = int(manifest["file_sha256"] != ref["file_sha256"]) + abs(
    len(manifest["rows"]) - len(ref["rows"]))
expected = {}
partitions = defaultdict(list)
totals = defaultdict(Decimal)
actual = defaultdict(Decimal)
db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE lines(id TEXT PRIMARY KEY, digest TEXT, cells TEXT)")
def canonical(value):
    text = unicodedata.normalize("NFKC", str(value)).lower()
    return " ".join("".join(c if c.isalnum() else " " for c in text).split())

for source, meta in zip(ref["rows"], manifest["rows"]):
    counts["manifest_diff"] += sum(source[k] != meta[k] for k in
                                   ("source_row_id", "record_sha256", "occurrence", "deleted"))
    if source["deleted"]:
        continue
    key = source["source_row_id"]
    fields = {}
    for cell in source["cells"]:
        value = re.sub(r"[\0\r\n]", "", cell["text"]).strip()
        fields[cell["name"]] = Decimal(value) if value and cell["type"] == "N" else value
    expected[key] = fields
    db.execute("INSERT INTO lines VALUES (?,?,?)",
               (key, source["record_sha256"], json.dumps(fields, default=str)))
    totals[fields.get("FC")] += fields.get("TOT_FC") or 0
    refs = tuple(str(fields.get(k, "")) for k in ("BE_LINK", "LC_NO", "BE_NO", "INVOICE_NO",
                                                   "BILL_NO", "IGM_NO", "SHIPMENT_ID", "GROUP_LINK"))
    partition = (fields.get("BE_DATE"), canonical(fields.get("IMPORTER", "")),
                 canonical(fields.get("EXPORTER", "")), canonical(fields.get("COUNTRY", "")), refs)
    partitions[partition].append(key)

target = sqlite3.connect(":memory:")
db.commit()
db.backup(target)
counts["sqlite_copy_diff"] = int(target.serialize() is None or
    list(db.execute("SELECT * FROM lines")) != list(target.execute("SELECT * FROM lines")))
counts["ids_diff"] = sum((Counter(expected.keys()) - Counter(r["_source_row_id"] for r in rows)).values())
counts["ids_diff"] += abs(len(rows) - len(expected))
for key, row in zip(expected, rows):
    fields = expected[key]
    counts["order_diff"] += row["_source_row_id"] != key
    counts["cells_diff"] += sum(row.get(k) != v for k, v in fields.items())
    for name in ("Importer", "Exporter", "Country", "Item", "HS Code"):
        counts["aliases_diff"] += row.get(name, "") != fields.get(name.upper().replace(" ", "_"), "")
    raw = fields.get("BE_DATE", "")
    if re.fullmatch(r"\d{8}", str(raw)):
        try:
            counts["date_diff"] += datetime.strptime(raw, "%Y%m%d").date().isoformat() != row.get("Date")
        except ValueError:
            counts["unresolved_dates"] += 1
    else:
        counts["unresolved_dates"] += 1
    actual[row.get("FC")] += row.get("TOT_FC") or 0
counts["fc_code_buckets"] = len(totals)
counts["decimal_diff"] = sum(actual[k] != totals[k] for k in actual.keys() | totals.keys())
counts["partition_diff"] = len({tuple(v) for v in partitions.values()} ^
                               {tuple(g["_contributors"]) for g in groups})
contributors = Counter()
for g in groups:
    ids = g["_contributors"]
    contributors.update(ids)
    members = [expected[i] for i in ids]
    counts["mixed_fc_code_groups"] += len({r.get("FC") for r in members}) > 1
    counts["mixed_unit_groups"] += len({r.get("UNT") for r in members}) > 1
    counts["size_diff"] += g["_groupCount"] != len(ids)
    for field, alias in (("TOT_FC", "Total Value (USD)"), ("QTY", "Qty")):
        values = [r[field] for r in members if (r[field] or 0) > 0]
        if values:
            same = all(abs(v - values[0]) < Decimal(".001") for v in values)
            value = values[0] if same else sum(values)
            counts["repeated_totals"] += int(field == "TOT_FC" and same and len(values) > 1)
            counts["group_decimal_drift"] += value != g[alias]
            counts["group_cent_diff"] += (value.quantize(Decimal(".01"), rounding=ROUND_HALF_UP)
                                          != Decimal(g[alias]).quantize(Decimal(".01"), rounding=ROUND_HALF_UP))
            counts["group_policy_diff"] += abs(value - g[alias]) >= Decimal(".000001")
counts["contributors_diff"] = sum(abs(contributors[k] - 1) for k in expected)
counts["csv_exports_diff"] = abs(len(data["exports"]) - 2)
for export, source in zip(data["exports"], (rows, groups)):
    reader = csv.reader(io.StringIO(export["csv"].lstrip("\ufeff"), newline=""))
    counts["csv_header_diff"] += header_diff(next(reader, []))
    records = list(reader)
    counts["csv_diff"] += abs(len(records) - len(source)) + abs(len(export["projection"]) - len(source))
    for record, view, row in zip(records, export["projection"], source):
        safe = lambda v: "'" + v if v.startswith(("=", "+", "-", "@", "\t", "\r")) else v
        counts["csv_diff"] += record != [safe(view[k]) for k in CSV_COLUMNS]
        for key in ("Importer", "Country", "Exporter", "Item"):
            counts["csv_text_diff"] += (row.get(key) or "N/A") != view[key]
        value = row.get("Total Value (USD)")
        if value is not None and value != "":
            amount = Decimal(value).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)
            counts["csv_amount_diff"] += amount != Decimal(view["Total FC (USD)"].replace(",", ""))
print(json.dumps(counts))
