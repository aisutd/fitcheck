# IDM-VTON try-on model on an NVIDIA GPU (12 GB or more). Used by docker-compose.gpu.yml.
# Needs the NVIDIA Container Toolkit on the host, and the weights mounted (they are not in this repo):
#   /workspace/Anna/IDM-VTON/ckpt        the IDM-VTON checkpoint folder (huggingface.co/yisol/IDM-VTON)
#   /workspace/Anna/local-pc/weights-fp16 half-precision copies made once with convert_weights.py
# IDM-VTON is licensed CC BY-NC-SA 4.0: non-commercial use only.
#   docker build -t fitcheck-model pc-setup/tryon
FROM pytorch/pytorch:2.5.1-cuda12.1-cudnn9-runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DEBIAN_FRONTEND=noninteractive HF_HUB_OFFLINE=1 MPLBACKEND=Agg
RUN apt-get update && apt-get install -y --no-install-recommends git libglib2.0-0 && rm -rf /var/lib/apt/lists/*
# Same folder layout as the PC: local_tryon.py finds ../IDM-VTON and ../detectron2.
WORKDIR /workspace/Anna
RUN git clone --depth 1 https://github.com/yisol/IDM-VTON.git IDM-VTON \
 && git clone --depth 1 https://github.com/facebookresearch/detectron2.git detectron2
# Versions from the PC where it runs (torch 2.5.1 + cu121 come with the base image).
RUN pip install --no-cache-dir diffusers==0.25.0 transformers==4.36.2 accelerate==0.25.0 huggingface_hub==0.25.2 \
    tokenizers==0.15.2 einops==0.7.0 numpy==1.26.4 opencv-python-headless==4.11.0.86 onnxruntime==1.20.1 \
    fvcore==0.1.5.post20221221 iopath==0.1.9 pycocotools omegaconf==2.3.0 hydra-core==1.3.2 scipy==1.15.3 \
    av==12.3.0 matplotlib cloudpickle tabulate termcolor yacs pyyaml scikit-image tqdm safetensors \
    "fastapi>=0.115" "uvicorn>=0.30" python-multipart
COPY local_tryon.py model_server.py convert_weights.py local-pc/
WORKDIR /workspace/Anna/local-pc
EXPOSE 8002
CMD ["uvicorn", "model_server:app", "--host", "0.0.0.0", "--port", "8002"]