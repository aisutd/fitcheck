# Privacy settings, activity checks and accounts (FastAPI). Talks to Supabase when
# EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY are set.
# Saved data lives in /data (mount a volume there).
#   docker build -t fitcheck-privacy services/privacy
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    ACTIVITY_DB_PATH=/data/activity.sqlite3 PHOTO_STORAGE_PATH=/data/photos ACCOUNT_STORAGE_PATH=/data/accounts
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt python-multipart
COPY *.py ./
RUN useradd --create-home fitcheck && mkdir -p /data && chown -R fitcheck /data /app
USER fitcheck
VOLUME ["/data"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health')" || exit 1
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8000"]