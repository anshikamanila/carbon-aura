"""Read an electricity bill PDF.

Order: text layer first (downloaded e-bills), OCR fallback (scanned or photographed bills).
Only energy fields are extracted. Name, address, consumer/account numbers and meter serials are never read, returned or stored.
The units figure is cross-checked against the meter readings: (present - previous) x constant must equal the consumption.
"""
import os
import re
import shutil
import sys
from datetime import date, timedelta

import pypdfium2 as pdfium

MAX_BYTES = 5_000_000
MAX_PAGES = 2            # bills are one or two pages; later pages are ignored
OCR_TIMEOUT = 25         # seconds
RENDER_SCALE = 3
MAX_RENDER_PIXELS = 40_000_000
DAYS_PER_MONTH = 30.4    # same convention the rest of the app uses
OLD_BILL_DAYS = 400


class BillError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


def _candidates():
    """Where to look for the Tesseract program. The Windows installer does not add itself to PATH, so check its default folders too."""
    env = os.environ.get("TESSERACT_CMD", "").strip().strip('"')
    if env:
        yield env
    found = shutil.which("tesseract")
    if found:
        yield found
    if sys.platform == "win32":
        yield r"C:\Program Files\Tesseract-OCR\tesseract.exe"
        yield r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe"
        local = os.environ.get("LOCALAPPDATA", "")
        if local:
            yield os.path.join(local, "Programs", "Tesseract-OCR", "tesseract.exe")


def find_tesseract():
    for c in _candidates():
        if os.path.isfile(c):
            return c
    return None


def install_hint(platform: str = None) -> str:
    platform = platform or sys.platform
    if platform == "win32":
        how = ("Download the Windows installer from https://github.com/UB-Mannheim/tesseract/wiki, install it (the default folder is fine), "
               "then restart the server. If you installed it somewhere else, set the TESSERACT_CMD environment variable to the full path of tesseract.exe.")
    elif platform == "darwin":
        how = "Run 'brew install tesseract', then restart the server."
    else:
        how = "Run 'sudo apt install tesseract-ocr', then restart the server."
    return how + " Also make sure 'pip install -r requirements.txt' has been run."


def ocr_available() -> bool:
    if find_tesseract() is None:
        return False
    try:
        import pytesseract  # noqa: F401
        return True
    except Exception:
        return False


# ------------------------------------------------------------------ extraction
def _open(raw: bytes):
    if raw[:1024].find(b"%PDF-") < 0:
        raise BillError(415, "That file is not a PDF.")
    try:
        return pdfium.PdfDocument(raw)
    except Exception:
        raise BillError(422, "Couldn't open this PDF. It may be damaged or password-protected.")


def _text_layer(pdf) -> str:
    parts = []
    for i in range(min(len(pdf), MAX_PAGES)):
        tp = pdf[i].get_textpage()
        parts.append(tp.get_text_range() or "")
    return "\n".join(parts)


def _ocr(pdf) -> str:
    import pytesseract
    from PIL import ImageOps
    pytesseract.pytesseract.tesseract_cmd = find_tesseract()
    parts = []
    for i in range(min(len(pdf), MAX_PAGES)):
        page = pdf[i]
        w, h = page.get_size()
        scale = RENDER_SCALE
        while w * h * scale * scale > MAX_RENDER_PIXELS and scale > 1:
            scale -= 1
        img = ImageOps.autocontrast(page.render(scale=scale).to_pil().convert("L"))
        try:
            parts.append(pytesseract.image_to_string(img, lang="eng", config="--psm 6", timeout=OCR_TIMEOUT))
        except RuntimeError:
            raise BillError(504, "Reading this bill took too long. Try a smaller or clearer file.")
    return "\n".join(parts)


# ------------------------------------------------------------------ parsing (label based, tolerant of OCR noise)
_NUM = r"(\d[\d,]*(?:\.\d+)?)"
_AMT = r"(\d[\d,]*\.\d{2})(?!\d)"          # strict: a clean amount or nothing. A garbled "23 7G 9.42" must not match.


def _f(pattern, text, flags=re.I):
    m = re.search(pattern, text, flags)
    return m


def _num(m):
    return float(m.group(1).replace(",", "")) if m else None


def _date(d, mth, y):
    y = int(y)
    y += 2000 if y < 100 else 0
    try:
        return date(y, int(mth), int(d))
    except ValueError:
        return None


def parse_text(text: str) -> dict:
    cons = _f(r"(?:Consumption|Units\s*Consumed|Units\s*Used)\W*?" + _NUM, text)
    pres = _f(r"Pres\.?\s*Rdg\.?\W*?" + _NUM, text)
    prev = _f(r"Prev\.?\s*Rdg\.?\W*?" + _NUM, text)
    const = _f(r"Constant\W*?(\d+(?:\.\d+)?)", text)
    cur = _f(r"Current\s*Bill\s*Amt\.?\W*?" + _AMT, text)
    net = _f(r"Net\s*Amt\.?\s*Due\W*?" + _AMT, text)
    tariff = _f(r"Tariff\W*?([A-Z]{1,3}[A-Z0-9\-]{1,10})", text)
    per = _f(r"Billing\s*Period\W*?(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})\s*(?:-|–|—|to)\s*(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})", text)
    start = end = None
    if per:
        start, end = _date(per.group(1), per.group(2), per.group(3)), _date(per.group(4), per.group(5), per.group(6))
    return {"consumption": _num(cons), "pres": _num(pres), "prev": _num(prev), "constant": _num(const),
            "amount": _num(cur), "net_due": _num(net), "tariff": tariff.group(1).upper() if tariff else None,
            "start": start, "end": end}


# ------------------------------------------------------------------ analysis
def analyse(f: dict, source: str, today: date = None) -> dict:
    today = today or date.today()
    kwh = f["consumption"]
    if kwh is None or kwh <= 0 or kwh > 10_000_000:
        raise BillError(422, "Couldn't find the units consumed on this bill. Type the kWh into the form instead.")
    checks, warnings, status = [], [], "review"

    if f["pres"] is not None and f["prev"] is not None:
        const = f["constant"] if f["constant"] is not None else 1.0
        calc = (f["pres"] - f["prev"]) * const
        ok = abs(calc - kwh) <= 0.5
        checks.append({"name": "Meter readings", "ok": ok,
                       "detail": f"({f['pres']:g} − {f['prev']:g}) × {const:g} = {calc:g} units; the bill says {kwh:g}"})
        if ok:
            status = "checked"
        else:
            warnings.append("The units on the bill don't match its meter readings. One of them may have been misread, so check before using it.")
    else:
        checks.append({"name": "Meter readings", "ok": None,
                       "detail": "Couldn't read both meter readings, so the units couldn't be cross-checked."})

    days = None
    monthly = kwh
    if f["start"] and f["end"] and f["end"] > f["start"]:
        days = (f["end"] - f["start"]).days
        if 1 <= days <= 400:
            monthly = kwh * DAYS_PER_MONTH / days
            checks.append({"name": "Billing period", "ok": True, "detail": f"{f['start'].isoformat()} to {f['end'].isoformat()} ({days} days)"})
            if not 20 <= days <= 70:
                warnings.append(f"The billing period is {days} days, which is unusual. Check the dates.")
            if f["end"] < today - timedelta(days=OLD_BILL_DAYS):
                warnings.append(f"This bill covers {f['start'].isoformat()} to {f['end'].isoformat()}, which is old. Fine for a demo; use a recent bill for real tracking.")
        else:
            days = None
    if days is None:
        checks.append({"name": "Billing period", "ok": None, "detail": "Couldn't read the billing period."})
        warnings.append("Couldn't read the billing period, so I assumed the bill covers one month.")

    if f["amount"] is None:
        warnings.append("Couldn't read the bill amount clearly. It isn't needed for the footprint.")
    if source == "ocr":
        warnings.append("This bill was read from a scanned image with OCR, which can misread digits. Check the numbers.")

    return {"source": source, "status": status, "monthly_kwh": round(monthly, 1), "checks": checks, "warnings": warnings,
            "fields": {"kwh": kwh, "pres_rdg": f["pres"], "prev_rdg": f["prev"], "constant": f["constant"],
                       "amount_inr": f["amount"], "net_due_inr": f["net_due"], "tariff": f["tariff"],
                       "period_start": f["start"].isoformat() if f["start"] else None,
                       "period_end": f["end"].isoformat() if f["end"] else None, "period_days": days}}


def read_bill(raw: bytes, today: date = None) -> dict:
    if len(raw) > MAX_BYTES:
        raise BillError(413, "File is larger than 5 MB.")
    pdf = _open(raw)
    try:
        if len(pdf) == 0:
            raise BillError(422, "This PDF has no pages.")
        text = _text_layer(pdf)
        if len(text.strip()) >= 80:
            f = parse_text(text)
            if f["consumption"] is not None:
                return analyse(f, "text", today)
        # no usable text layer: scanned or photographed bill
        if not ocr_available():
            raise BillError(501, "This looks like a scanned bill (the PDF has no readable text). Reading it needs Tesseract OCR. " + install_hint())
        return analyse(parse_text(_ocr(pdf)), "ocr", today)
    finally:
        pdf.close()
