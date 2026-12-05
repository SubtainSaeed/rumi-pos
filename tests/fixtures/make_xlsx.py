"""Writes tests/fixtures/oldpos.xlsx (deflate-compressed, shared strings + numeric Excel dates) without extra libraries."""
import zipfile, os
rows = [["Receipt No", "Date", "Total (OMR)", "Payment"],
        ["R-1001", 46000, 3.5, "Cash"], ["R-1002", 46000, 12.75, "Card"], ["R-1003", 46001, "1,800", "Visa"],
        ["R-1002", 46000, 12.75, "Card"], ["R-1004", "not a date", 2, "Cash"]]
strings = []
def s(v):
    if v not in strings: strings.append(v)
    return strings.index(v)
def cell(ref, v):
    if isinstance(v, (int, float)): return f'<c r="{ref}"><v>{v}</v></c>'
    return f'<c r="{ref}" t="s"><v>{s(v)}</v></c>'
sheet = "".join(f'<row r="{i+1}">' + "".join(cell(f"{chr(65+j)}{i+1}", v) for j, v in enumerate(r)) + "</row>" for i, r in enumerate(rows))
ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
files = {
  "[Content_Types].xml": '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
  "xl/workbook.xml": f'<?xml version="1.0"?><workbook {ns}><sheets><sheet name="Sales" sheetId="1"/></sheets></workbook>',
  "xl/worksheets/sheet1.xml": f'<?xml version="1.0"?><worksheet {ns}><sheetData>{sheet}</sheetData></worksheet>',
  "xl/sharedStrings.xml": f'<?xml version="1.0"?><sst {ns}>' + "".join(f"<si><t>{x}</t></si>" for x in strings) + "</sst>",
}
out = os.path.join(os.path.dirname(__file__), "oldpos.xlsx")
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for k, v in files.items(): z.writestr(k, v)
print(out)
