# Voice worker image (ADR-0011). Runs on a Compute Engine VM with host networking (WebRTC media is UDP).
FROM python:3.13-slim-bookworm

# uv from its official image, pinned (https://docs.astral.sh/uv/guides/integration/docker/).
COPY --from=ghcr.io/astral-sh/uv:0.11.32 /uv /usr/local/bin/uv

WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never

# Dependencies first (cached layer), then the package.
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
COPY rdvia_voice ./rdvia_voice
RUN uv sync --locked --no-dev

RUN useradd --system --uid 10001 --no-create-home voice
USER voice

ENV PATH=/app/.venv/bin:$PATH \
    HOST=0.0.0.0 \
    PORT=8080
EXPOSE 8080
CMD ["python", "-m", "rdvia_voice"]
