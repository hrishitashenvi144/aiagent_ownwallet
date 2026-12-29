# Containerized Static Analysis Sandbox for AuditAgent

FROM python:3.11.11-slim

LABEL maintainer="AuditAgent Team <team@auditagent.local>"
LABEL description="Hardened execution sandbox for Slither and Solidity compilers"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SOLC_VERSION=0.8.20

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl=7.88.1-10+deb12u12 \
    && rm -rf /var/lib/apt/lists/* || (apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*)

# Pinned Python analysis tools
RUN pip install --no-cache-dir \
    slither-analyzer==0.10.2 \
    solc-select==1.0.4 \
    pydantic==2.10.6

# Unprivileged sandbox user (UID/GID 1001)
RUN groupadd -g 1001 sandboxuser \
    && useradd -m -u 1001 -g 1001 -s /usr/sbin/nologin sandboxuser

ENV HOME=/home/sandboxuser

RUN mkdir -p "${HOME}/.solc-select" \
    && solc-select install ${SOLC_VERSION} \
    && solc-select use ${SOLC_VERSION} \
    && chown -R sandboxuser:sandboxuser "${HOME}/.solc-select"

WORKDIR /home/sandboxuser/app

COPY . /home/sandboxuser/app

RUN chown -R sandboxuser:sandboxuser /home/sandboxuser/app

USER 1001:1001

ENTRYPOINT ["slither"]
