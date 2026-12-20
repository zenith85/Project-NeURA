# Offline object recognition

NeURA can run YOLOv8n object detection locally on each approved webcam photo. The first-time setup downloads the pinned Python package and model; after setup, recognition runs offline on CPU. The model detects common COCO classes (including person) and returns labels with confidence scores. It is object detection, not identity recognition, and it may miss or mislabel items.

## One-time setup (requires internet)

From the project root in PowerShell:

```powershell
.\object-recognition\setup.ps1
```

Python 3.10–3.12 must be installed and available as `python`. Setup downloads YOLOv8n weights and installs Ultralytics. Review Ultralytics' license and model terms before use. The downloaded weights are intentionally not committed.

If setup/model is absent, photo capture still works, and NeURA reports that recognition is unavailable rather than uploading the image or downloading anything at runtime. It uses only the already-confirmed single image; it never opens a live camera stream for analysis.
