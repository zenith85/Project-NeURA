"""Download pinned speech models. No network calls are made during voice mode."""
import concurrent.futures, json, hashlib, pathlib, os, subprocess, urllib.request
ROOT = pathlib.Path(os.environ["LOCALAPPDATA"]) / "NeURA/speech/models"
MODELS = [
 ("whisper","onnx-community/whisper-large-v3-turbo","360ebcde2559d60bb474678be3c1de9ef347d01a",["onnx/encoder_model_fp16.onnx","onnx/decoder_model_fp16.onnx","tokenizer.json","generation_config.json"]),
 ("vad","onnx-community/silero-vad","e71cae966052b992a7eca6b17738916ce0eca4ec",["onnx/model.onnx"]),
 ("tts","Supertone/supertonic-3","3cadd1ee6394adea1bd021217a0e650ede09a323",["LICENSE","onnx/duration_predictor.onnx","onnx/text_encoder.onnx","onnx/vector_estimator.onnx","onnx/vocoder.onnx","onnx/tts.json","onnx/unicode_indexer.json"] + [f"voice_styles/{letter}{i}.json" for letter in "FM" for i in range(1,6)])]
def get(job):
    name, repo, rev, asset = job
    rel = asset["rfilename"]
    path = ROOT / name / (rel if name=="tts" else pathlib.Path(rel).name)
    path.parent.mkdir(parents=True,exist_ok=True)
    def valid(p):
        if not p.exists() or p.stat().st_size != asset["size"]: return False
        with p.open("rb") as f:
            if "lfs" in asset: return hashlib.file_digest(f,"sha256").hexdigest()==asset["lfs"]["sha256"]
            return hashlib.sha1(f"blob {asset['size']}\0".encode()+f.read()).hexdigest()==asset["blobId"]
    if valid(path): return
    tmp = path.with_suffix(path.suffix+".partial")
    subprocess.run(["curl.exe","-fsSL","--retry","3","-o",str(tmp),f"https://huggingface.co/{repo}/resolve/{rev}/{rel}"],check=True)
    if not valid(tmp): raise ValueError("Integrity check failed: "+rel)
    tmp.replace(path)
    print("Installed",path.name,flush=True)
if __name__=="__main__":
    jobs=[]
    for name,repo,rev,files in MODELS:
        data=json.load(urllib.request.urlopen(f"https://huggingface.co/api/models/{repo}/revision/{rev}?blobs=true",timeout=30))
        assets={a["rfilename"]:a for a in data["siblings"]}
        jobs.extend((name,repo,rev,assets[f]) for f in files)
    with concurrent.futures.ThreadPoolExecutor(4) as pool: list(pool.map(get,jobs))
