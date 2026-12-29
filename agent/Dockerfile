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
    ca-certificates \
    curl \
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

# Install pinned Solidity 0.8.20 static binary via curl (avoids solc-select urllib HTTP 403),
# verify official SHA-256 checksum, and register in /opt/venv/.solc-select as well.
ARG SOLC_0_8_20_SHA256="0479d44fdf9c501c25337fdc540419f1593b884a87b47f023da4f1c700fda782"
RUN (curl -fsSL --retry 3 "https://binaries.soliditylang.org/linux-amd64/solc-linux-amd64-v0.8.20+commit.a1b79de6" -o /usr/local/bin/solc-0.8.20 \
        || curl -fsSL --retry 3 "https://github.com/argotorg/solidity/releases/download/v0.8.20/solc-static-linux" -o /usr/local/bin/solc-0.8.20) \
    && echo "${SOLC_0_8_20_SHA256}  /usr/local/bin/solc-0.8.20" | sha256sum -c - \
    && chmod 0755 /usr/local/bin/solc-0.8.20 \
    && /usr/local/bin/solc-0.8.20 --version \
    && mkdir -p /opt/venv/.solc-select/artifacts/solc-0.8.20 \
    && cp /usr/local/bin/solc-0.8.20 /opt/venv/.solc-select/artifacts/solc-0.8.20/solc-0.8.20 \
    && printf "0.8.20" > /opt/venv/.solc-select/global-version


FROM python:3.11-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/usr/local/bin:/opt/venv/bin:$PATH" \
    VIRTUAL_ENV="/opt/venv" \
    PYTHONPATH="/app/agent:/app/analysis" \
    PORT=8000 \
    ANALYSIS_BACKEND=local \
    SOLC_VERSION=0.8.20 \
    DATABASE_PATH=/app/data/auditagent.db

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

# Writable data directory (and /app workdir for relative DATABASE_PATH=auditagent.db)
RUN mkdir -p /app/data && chown -R appuser:appuser /app/data && chown appuser:appuser /app

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.getenv(\"PORT\", \"8000\")}/health', timeout=3)"

CMD ["sh", "-c", "uvicorn agent.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
