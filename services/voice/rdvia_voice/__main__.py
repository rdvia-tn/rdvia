"""Run the worker: ``python -m rdvia_voice`` (listens on 127.0.0.1:8080 unless HOST/PORT say otherwise)."""

import os

import uvicorn

from .config import load_settings
from .log import setup_logging


def main() -> None:
    settings = load_settings()
    # Before Pipecat is imported: it logs at import time, and every line must go through the JSON logger.
    setup_logging(settings.log_level)
    from .app import create_app  # noqa: PLC0415

    uvicorn.run(
        create_app(settings),
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8080")),
        log_config=None,
        access_log=False,  # request lines carry nothing useful and are not structured
    )


if __name__ == "__main__":
    main()
