# Erase service (LaMa) for the anna-design "Erase" tool.
#
#   docker build -t anna-inpaint .
#   docker run --gpus all -p 8080:8080 anna-inpaint
#
# CPU-only smoke test — no NVIDIA runtime required, slower but enough to prove
# the wiring end to end:
#   docker run -p 8080:8080 anna-inpaint
FROM nvidia/cuda:12.1.1-cudnn8-runtime-ubuntu22.04

# TORCH_HOME is pinned so the model cache lands at a path we control, which is
# what makes the air-gapped build further down possible. The default would be
# ~/.cache/torch.
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    TORCH_HOME=/srv/.cache/torch

# libGL/libglib are not part of the CUDA runtime image, but opencv-python (which
# simple-lama-inpainting pulls in) links against them — without these, importing
# cv2 dies with "libGL.so.1: cannot open shared object file".
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3 python3-pip libgl1 libglib2.0-0 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /srv

# Torch and torchvision have to match the CUDA runtime the base image already
# provides. A plain `pip install torch` on Linux resolves to PyPI's default CUDA
# build, which is newer than this image and drags in its own ~3 GB of NVIDIA
# libraries; the cu121 index gives wheels built against the 12.1 runtime
# instead. Installing both here also stops the later pip step from pulling a
# mismatched torchvision off PyPI. The driver itself always comes from the host
# and is never part of a wheel.
ARG TORCH_INDEX=https://download.pytorch.org/whl/cu121
RUN pip3 install torch torchvision --index-url ${TORCH_INDEX}

# Optional: --build-arg PIP_INDEX=https://pypi.tuna.tsinghua.edu.cn/simple when
# the build box has slow access to PyPI. `torch` is already satisfied above, so
# this step never re-downloads it.
ARG PIP_INDEX=https://pypi.org/simple
COPY requirements.txt ./
RUN pip3 install -r requirements.txt --index-url ${PIP_INDEX}

# Bake the ~200 MB big-lama.pt checkpoint into the image now, while the build box
# still has the network, so no user request ever has to fetch it. Driving a real
# inference rather than just constructing the model guarantees the weights are
# actually on disk (and that this torch build can run them).
# It lands in $TORCH_HOME/hub/checkpoints/big-lama.pt.
#
# Building on an air-gapped box? Fetch big-lama.pt elsewhere, drop it into that
# directory, and replace the RUN below with:
#   RUN test -f $TORCH_HOME/hub/checkpoints/big-lama.pt
RUN python3 -c "\
from PIL import Image; \
from simple_lama_inpainting import SimpleLama; \
SimpleLama()(Image.new('RGB', (64, 64), (128, 128, 128)), Image.new('L', (64, 64), 255))"

COPY main.py ./
EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080"]
