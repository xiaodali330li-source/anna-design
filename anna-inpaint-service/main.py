"""GPU erase service (LaMa) for the anna-design "Erase" tool.

Contract — kept deliberately small so the app can fall back to its on-device
inpainter whenever this service is unreachable:

    POST /v1/inpaint        multipart/form-data
        image : source bitmap (PNG/JPEG)
        mask  : PNG, same size as `image`; WHITE = remove, BLACK = keep
      ->  200 image/png, same size as the input

Run locally:
    pip install -r requirements.txt
    uvicorn main:app --host 0.0.0.0 --port 8080

Deploy: put it behind nginx with TLS, then add that origin to the app's
manifest.json -> ui.bundle.external_origins (an https origin needs no CSP
change: connect-src already allows `https:`).

License note: LaMa is Apache-2.0 and simple-lama-inpainting is a thin wrapper
around it, so both are safe to use commercially.
"""
from __future__ import annotations

import io
import threading

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import Response
from PIL import Image

app = FastAPI(title="anna-inpaint-service")

_model = None
_model_lock = threading.Lock()


def get_model():
    """Load LaMa once, on first use — keeps boot fast and avoids importing
    torch (and OOM-ing on CPU-only boxes) at startup."""
    global _model
    if _model is None:
        with _model_lock:
            if _model is None:
                # NOTE: pin simple-lama-inpainting in requirements.txt; in current
                # releases its __call__ takes (PIL.Image, PIL.Image) -> PIL.Image.
                import torch
                from simple_lama_inpainting import SimpleLama

                _model = SimpleLama()
                device = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU (no CUDA visible)"
                print(f"[anna-inpaint] LaMa ready on {device}", flush=True)
    return _model


@app.get("/healthz")
def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/v1/inpaint")
async def inpaint(image: UploadFile = File(...), mask: UploadFile = File(...)) -> Response:
    src = Image.open(io.BytesIO(await image.read())).convert("RGB")
    msk = Image.open(io.BytesIO(await mask.read())).convert("L")
    if msk.size != src.size:
        msk = msk.resize(src.size)

    try:
        out = get_model()(src, msk)
    except Exception as exc:  # surface inference problems to the app as a retryable 503
        raise HTTPException(status_code=503, detail=f"inference failed: {exc}") from exc

    buf = io.BytesIO()
    out.convert("RGB").save(buf, format="PNG")
    return Response(content=buf.getvalue(), media_type="image/png")
