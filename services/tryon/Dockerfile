# Try-on backend (FastAPI). Forwards each try-on to a GPU model server: set MODEL_API_URL and
# MODEL_API_KEY (docker-compose.gpu.yml runs one on this machine).
#   docker build -t fitcheck-tryon services/tryon
FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY app/ app/
ENV PATH="/app/.venv/bin:$PATH"
RUN useradd --create-home fitcheck
USER fitcheck
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/health')" || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"]