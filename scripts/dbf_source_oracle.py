"""Independent, byte-first DBF source oracle for isolated EdgeView QA only.
Does not import or reuse EdgeView normalization, grouping, or parser code.
"""
import hashlib
import json
import struct
import sys
from collections import Counter
from decimal import Decimal
from pathlib import Path


def sha256(value):
    return hashlib.sha256(value).hexdigest()


def decode(path):
    data = Path(path).read_bytes()
    if len(data) < 32:
        raise ValueError("DBF header is incomplete")
    count = struct.unpack_from("<I", data, 4)[0]
    header_length, record_length = struct.unpack_from("<HH", data, 8)
    if header_length + count * record_length + 1 != len(data):
        raise ValueError("DBF lengths are inconsistent")
    fields = []
    for offset in range(32, header_length - 1, 32):
        if data[offset] == 0x0D:
            break
        name = data[offset:offset + 11].split(b"\0", 1)[0].decode("ascii").strip()
        fields.append((name, chr(data[offset + 11]), data[offset + 16], data[offset + 17]))
    if not fields or sum(field[2] for field in fields) + 1 != record_length:
        raise ValueError("DBF field widths do not match")
    file_hash = sha256(data)
    rows = []
    occurrences = Counter()
    cells = 0
    blank_numeric = 0
    controls = {"nul": 0, "cr": 0, "lf": 0, "tab": 0, "other": 0}
    total = Decimal(0)
    for index in range(1, count + 1):
        offset = header_length + (index - 1) * record_length
        record = data[offset:offset + record_length]
        record_hash = sha256(record)
        occurrences[record_hash] += 1
        occurrence = occurrences[record_hash]
        field_offset = 1
        source_cells = []
        for ordinal, (name, kind, length, decimals) in enumerate(fields, 1):
            value = record[field_offset:field_offset + length]
            field_offset += length
            controls["nul"] += value.count(b"\0")
            controls["cr"] += value.count(b"\r")
            controls["lf"] += value.count(b"\n")
            controls["tab"] += value.count(b"\t")
            controls["other"] += sum(byte < 32 and byte not in (0, 9, 10, 13) for byte in value)
            if kind == "N" and not value.strip():
                blank_numeric += 1
            if name == "TOT_FC" and value.strip():
                total += Decimal(value.decode("ascii").strip())
            source_cells.append({"ordinal": ordinal, "name": name, "type": kind, "length": length, "decimals": decimals, "raw_hex": value.hex(), "sha256": sha256(value), "text": value.decode("cp1252")})
            cells += 1
        rows.append({"source_row_id": f"sha256:{file_hash}/r/{index}/{record_hash}/{occurrence}", "index": index, "offset": offset, "deleted": record[0] == 0x2A, "record_sha256": record_hash, "occurrence": occurrence, "cells": source_cells})
    return {"format": 1, "dataset_id": f"sha256:{file_hash}", "file_sha256": file_hash, "dbf_version": data[0], "code_page_mark": data[29], "codec": "windows-1252", "declared_records": count, "active_records": sum(not row["deleted"] for row in rows), "deleted_records": sum(row["deleted"] for row in rows), "header_length": header_length, "record_length": record_length, "field_count": len(fields), "cells": cells, "blank_numeric_cells": blank_numeric, "control_bytes": controls, "tot_fc_decimal": str(total), "distinct_record_hashes": len(occurrences), "duplicate_occurrences": sum(count - 1 for count in occurrences.values()), "duplicate_groups": sum(count > 1 for count in occurrences.values()), "rows": rows}


if __name__ == "__main__":
    report = decode(sys.argv[1])
    output = dict(report)
    output["rows"] = []
    print(json.dumps(output, sort_keys=True))
    if len(sys.argv) > 2:
        Path(sys.argv[2]).write_text(json.dumps(report, sort_keys=True), encoding="utf-8")
