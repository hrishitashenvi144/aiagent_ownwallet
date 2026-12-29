# Build context MUST be the repository root:
#   docker build -f agent/Dockerfile -t auditagent-api .
#
# Multi-stage image running the FastAPI Agent Core plus local Slither + Solc 0.8.20
# for hosted deployments (e.g., Render) where Docker-in-Docker is unavailable.

FROM python:3.11-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /build

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    git \
    && rm -rf /var/lib/apt/lists/*

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY analysis/pyproject.toml analysis/
COPY agent/pyproject.toml agent/requirements.txt agent/
COPY analysis/ analysis/
COPY agent/ agent/

RUN pip install --upgrade pip \
    && pip install ./analysis ./agent \
    && pip install "slither-analyzer==0.10.2" "solc-select==1.0.4"

# Install pinned Solidity 0.8.20 compiler into a neutral shared location
RUN mkdir -p /opt/solc-home \
    && HOME=/opt/solc-home solc-select install 0.8.20 \
    && HOME=/opt/solc-home solc-select use 0.8.20 \
    && SOLC_BIN="/opt/solc-home/.solc-select/artifacts/solc-0.8.20/solc-0.8.20" \
    && test -f "$SOLC_BIN" \
    && cp "$SOLC_BIN" /usr/local/bin/solc-0.8.20 \
    && chmod 0755 /usr/local/bin/solc-0.8.20


FROM python:3.11-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:/usr/local/bin:$PATH" \
    PYTHONPATH="/app/agent:/app/analysis" \
    PORT=8000 \
    ANALYSIS_BACKEND=local \
    SOLC_VERSION=0.8.20

RUN groupadd --gid 10001 appuser \
    && useradd --uid 10001 --gid 10001 --create-home --shell /bin/bash appuser

WORKDIR /app

COPY --from=builder /opt/venv /opt/venv
COPY --from=builder /usr/local/bin/solc-0.8.20 /usr/local/bin/solc
RUN chmod 0755 /usr/local/bin/solc

# Copy only the runtime source and shared schemas/deployments (never secrets)
COPY --chown=appuser:appuser analysis/ analysis/
COPY --chown=appuser:appuser agent/ agent/
COPY --chown=appuser:appuser shared/ shared/

# Writable data directory for SQLite persistence
RUN mkdir -p /app/data && chown -R appuser:appuser /app/data

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.getenv(\"PORT\", \"8000\")}/health', timeout=3)"

CMD ["sh", "-c", "uvicorn agent.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
