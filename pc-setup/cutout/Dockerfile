# Background removal for clothing photos (ISNet, Apache 2.0, from the rembg releases). CPU.
#   docker build -t fitcheck-cutout pc-setup/cutout
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN pip install --no-cache-dir fastapi==0.162.0 uvicorn==0.54.0 python-multipart==0.0.33 Pillow==13.0.0 \
    numpy==2.5.4 "onnxruntime>=1.20,<2" "opencv-python-headless>=4.10,<5"
# cutout.py looks for the model in ../models/cutout next to its own folder.
ADD --checksum=sha256:60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a \
    https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx /srv/models/cutout/isnet-general-use.onnx
WORKDIR /srv/cutout
COPY cutout.py cutout_server.py ./
RUN useradd fitcheck && chmod a+r /srv/models/cutout/isnet-general-use.onnx
USER fitcheck
EXPOSE 5070
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:5070/health')" || exit 1
CMD ["uvicorn", "cutout_server:app", "--host", "0.0.0.0", "--port", "5070"]