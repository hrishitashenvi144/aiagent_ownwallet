
# Containerized Static Analysis Sandbox for AuditAgent

FROM python:3.11-slim

LABEL maintainer="AuditAgent Team <team@auditagent.local>"
LABEL description="Hardened execution sandbox for Slither, Aderyn, and Solidity compilers"

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV SOLC_VERSION=0.8.20

# Install minimal operating system dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    git \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Install Python analysis tools
RUN pip install --no-cache-dir \
    slither-analyzer==0.10.2 \
    solc-select \
    pydantic

# Create the unprivileged sandbox user
RUN useradd -m -u 1001 sandboxuser

# IMPORTANT:
# Configure solc-select to use the sandbox user's home directory.
ENV HOME=/home/sandboxuser

# Install Solidity compiler in the correct home directory.
# Change ownership so the sandbox user can access the files.
RUN mkdir -p "${HOME}/.solc-select" \
    && solc-select install ${SOLC_VERSION} \
    && solc-select use ${SOLC_VERSION} \
    && chown -R sandboxuser:sandboxuser "${HOME}/.solc-select"

WORKDIR /home/sandboxuser/app

COPY . /home/sandboxuser/app

RUN chown -R sandboxuser:sandboxuser /home/sandboxuser/app

# Run all analysis as a non-root user
USER sandboxuser

# Start the analysis runner
ENTRYPOINT ["slither"]
