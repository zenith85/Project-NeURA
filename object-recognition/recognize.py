"""Run local YOLOv8n object detection on one supplied image; never accesses a camera."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MODEL = ROOT / "models" / "yolov8n.pt"

if len(sys.argv) != 2:
    raise SystemExit("Usage: recognize.py IMAGE_PATH")
if not MODEL.is_file():
    raise SystemExit(f"Offline detector model missing: {MODEL}. Run setup.ps1 once while online.")
try:
    from ultralytics import YOLO
except ImportError as exc:
    raise SystemExit("Detector dependency missing. Run object-recognition/setup.ps1 first.") from exc

model = YOLO(str(MODEL))
results = model.predict(source=sys.argv[1], verbose=False, device="cpu")
items = []
for result in results:
    for box in result.boxes:
        items.append({"label": result.names[int(box.cls.item())], "confidence": round(float(box.conf.item()), 3)})
print(json.dumps(items, ensure_ascii=False))
