# Photo upload and clothing recognition (FashionCLIP, CPU). The FashionCLIP weights (about 600 MB)
# download from Hugging Face on first start; mount /home/fitcheck/.cache to keep them.
# Uploaded photos are kept in /app/storage (mount a volume there).
#   docker build -t fitcheck-recognition services/recognition
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 TRUST_PROXY=1
WORKDIR /app
# CPU-only PyTorch keeps the image a few GB smaller. transformers 5 breaks the classifier path.
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu
COPY requirements.txt ./
RUN grep -v -E '^(torch|kagglehub)' requirements.txt > runtime.txt \
 && pip install --no-cache-dir -r runtime.txt "transformers<5" python-dotenv
COPY *.py labels.jsonl ./
RUN useradd --create-home fitcheck && mkdir -p storage && chown -R fitcheck /app
USER fitcheck
VOLUME ["/app/storage"]
EXPOSE 5050
CMD ["python", "server.py"]