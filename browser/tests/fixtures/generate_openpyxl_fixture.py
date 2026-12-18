"""Generate a deterministic, entirely synthetic workbook with openpyxl 3.1.5."""
from base64 import b64encode
from datetime import datetime
from io import BytesIO
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
from openpyxl import Workbook

workbook = Workbook()
workbook.properties.creator = "Synthetic EdgeView test fixture"
workbook.properties.lastModifiedBy = "Synthetic EdgeView test fixture"
workbook.properties.created = datetime(2026, 1, 1)
workbook.properties.modified = datetime(2026, 1, 1)
hidden = workbook.active
hidden.title = "Hidden test"
visible = workbook.create_sheet("Visible office-generated")
hidden.sheet_state = "hidden"
workbook.active = 1
headers = ["Shipment ID", "Date", "Country", "Importer", "Exporter", "Item", "TOT_FC"]
hidden.append(headers)
hidden.append(["HIDDEN", "2026-09-01", "Kenya", "Buyer", "Seller", "Skip", 999])
visible.append(headers)
visible.append(["S1", "2026-09-01", "Kenya", "Buyer", "Seller", "Synthetic A", 100])
for index, value in enumerate(["S1", "2026-09-01", "Kenya", "Buyer", "Seller", "Synthetic B", 100], start=1):
    visible.cell(row=5, column=index, value=value)
for index, value in enumerate(["S2", datetime(2026, 9, 2), "Kenya", "Buyer", "Seller", "Uncached formula", "=2+3"], start=1):
    visible.cell(row=8, column=index, value=value)
visible["B8"].number_format = "yyyy-mm-dd"
raw = BytesIO()
workbook.save(raw)
# Normalize ZIP timestamps for the checked-in synthetic fixture only.
normalized = BytesIO()
with ZipFile(raw) as source, ZipFile(normalized, "w", ZIP_DEFLATED) as target:
    for name in source.namelist():
        entry = ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
        entry.compress_type = ZIP_DEFLATED
        content = source.read(name)
        if name == "docProps/core.xml":
            content, count = re.subn(
                rb'(<dcterms:modified[^>]*>)[^<]+(</dcterms:modified>)',
                rb'\g<1>2026-01-01T00:00:00Z\g<2>',
                content,
            )
            assert count == 1, "Expected one generated modification timestamp"
        target.writestr(entry, content)
output = Path(__file__).with_name("openpyxl-standard.xlsx.base64")
output.write_text(b64encode(normalized.getvalue()).decode("ascii") + "\n", encoding="ascii")
