"""Read an LPG refill invoice / cash memo or a PNG (piped gas) bill PDF, the same way bill_pdf.py reads electricity bills:
text layer first, OCR fallback, label-based matching. Only the quantity, date(s), amount and supplier name are read;
consumer names, addresses and numbers never are. Written from typical Indane / HP Gas / Bharatgas memos and GAIL / IGL /
MGL bills, but NOT tested on real gas bills yet: the user always checks the fields before they count.
"""
import re
from datetime import date

from app.integrations.bill_pdf import MAX_BYTES, BillError, _ocr, _open, _text_layer, install_hint, ocr_available

SUPPLIERS = ["Indane", "HP Gas", "Bharatgas", "Bharat Gas", "GAIL Gas", "IGL", "Indraprastha Gas", "MGL", "Mahanagar Gas",
             "Adani Total Gas", "Gujarat Gas", "Torrent Gas", "Think Gas", "Megha"]
_D = r"(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})"
_AMT = r"(?:Rs\.?|₹|INR)?\s*(\d[\d,]*\.\d{2})(?!\d)"


def _date(d, m, y):
    y = int(y) + (2000 if int(y) < 100 else 0)
    try:
        return date(y, int(m), int(d)).isoformat()
    except ValueError:
        return ""


def _first(patterns, text):
    for p in patterns:
        m = re.search(p, text, re.I)
        if m:
            return m
    return None


def parse_gas_text(text: str) -> dict:
    kind = "png" if re.search(r"\bSCM\b|\bPNG\b|piped\s+natural\s+gas|standard\s+cubic", text, re.I) else \
        "lpg" if re.search(r"\bLPG\b|cylinder|refill|cash\s*memo|Indane|HP\s*Gas|Bharat\s*gas", text, re.I) else ""
    if not kind:
        raise BillError(422, "This doesn't look like an LPG or PNG bill. Enter it by hand instead.")
    supplier = next((s for s in SUPPLIERS if re.search(re.escape(s), text, re.I)), "")
    amt = _first([r"(?:Net\s*Amount|Amount\s*Payable|Total\s*Amount|Bill\s*Amount|Total\s*Payable|Amount)\W*?" + _AMT], text)
    out = {"kind": kind, "supplier": supplier, "amount_inr": float(amt.group(1).replace(",", "")) if amt else None,
           "date": "", "period_start": "", "period_end": "", "quantity": None}
    if kind == "lpg":
        q = _first([r"(?:Net\s*(?:Wt|Weight)|Net\s*Qty|Quantity|Cylinder\s*(?:Size|Wt))\W*?(\d{1,2}(?:\.\d+)?)\s*(?:kg|kgs)",
                    r"(\d{1,2}(?:\.\d+)?)\s*(?:kg|kgs)\b"], text)
        d = _first([r"(?:Delivery|Delivered\s*on|Cash\s*Memo|Invoice|Bill)\s*Date\W*?" + _D, r"Date\W*?" + _D], text)
        out["quantity"] = float(q.group(1)) if q else None
        out["date"] = _date(*d.groups()[-3:]) if d else ""
        out["period_end"] = out["date"]
    else:
        q = _first([r"(?:Consumption|Units\s*Consumed|Gas\s*Consumed|Total\s*Consumption)\W*?(\d[\d,]*(?:\.\d+)?)\s*(?:SCM)?",
                    r"(\d[\d,]*(?:\.\d+)?)\s*SCM"], text)
        per = re.search(r"(?:Billing\s*Period|Bill\s*Period|Period)\W*?" + _D + r"\s*(?:-|–|—|to)\s*" + _D, text, re.I)
        out["quantity"] = float(q.group(1).replace(",", "")) if q else None
        if per:
            g = per.groups()
            out["period_start"], out["period_end"] = _date(*g[:3]), _date(*g[3:])
    return out


def read_gas_bill(raw: bytes) -> dict:
    if len(raw) > MAX_BYTES:
        raise BillError(413, "File is larger than 5 MB.")
    pdf = _open(raw)
    try:
        text = _text_layer(pdf)
        if len(text.strip()) >= 40:
            return {**parse_gas_text(text), "source": "text"}
        if not ocr_available():
            raise BillError(501, "This looks like a scanned bill (no readable text). Reading it needs Tesseract OCR. " + install_hint())
        return {**parse_gas_text(_ocr(pdf)), "source": "ocr"}
    finally:
        pdf.close()
