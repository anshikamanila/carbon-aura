from fastapi.testclient import TestClient

from app.main import app


def test_reset_restores_sample_data():
    with TestClient(app) as c:
        rec = c.get("/api/personal/sample").json()["records"][-1]["inputs"]
        rec["electricity"]["kwh"] = 999
        c.post("/api/history", json={"inputs": rec})
        c.post("/api/campus/rooms/seminar/loads/fans/measure", json={"watts": 10})
        c.post("/api/campus/rooms", json={"id": "tmp", "name": "Tmp", "type": "lab", "loads": []})

        assert c.post("/api/demo/reset").status_code == 200

        oct_ = c.get("/api/personal/sample").json()["records"][-1]["inputs"]
        assert oct_["electricity"]["kwh"] == 121
        assert len(c.get("/api/history").json()["markers"]) == 2
        rooms = c.get("/api/campus/rooms").json()
        assert len(rooms) == 12
        fans = next(l for l in next(r for r in rooms if r["id"] == "seminar")["loads"] if l["id"] == "fans")
        assert fans["watts"] == 75 and fans["watts_provenance"] == "assumed"
