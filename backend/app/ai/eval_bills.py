"""Measure bill-scan accuracy on REAL bills. Not run by the tests; needs AI_ENABLED=1 and a key.

Usage (from backend/):
  AI_ENABLED=1 GEMINI_API_KEY=... .venv/bin/python -m app.ai.eval_bills path/to/bills truth.json

truth.json: {"bill1.jpg": {"period_start": "2026-09-14", "period_end": "2026-10-13", "kwh": 128, "amount_inr": 940, "state": "KA"}, ...}
Prints per-field hit rate. Report only what this prints; do not quote accuracy you did not measure.
"""
import base64
import json
import mimetypes
import sys
from pathlib import Path

from app.ai.bill_scan import FIELDS, scan


def main(folder: str, truth_file: str) -> None:
    truth = json.loads(Path(truth_file).read_text(encoding="utf-8"))
    hits = {k: 0 for k in FIELDS}
    n = 0
    for name, want in truth.items():
        img = Path(folder) / name
        out = scan(base64.b64encode(img.read_bytes()).decode(), mimetypes.guess_type(img.name)[0] or "")
        n += 1
        got = out.get("fields") or {}
        for k in FIELDS:
            ok = str(got.get(k)).replace(".0", "") == str(want.get(k)).replace(".0", "")
            hits[k] += ok
        print(f"{name} ({want.get('state', '?')}): status={out['status']} provider={out.get('provider')} fields={got}")
    print(f"\n{n} bills, states: {sorted({v.get('state', '?') for v in truth.values()})}")
    for k in FIELDS:
        print(f"  {k}: {hits[k]}/{n} exact")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
