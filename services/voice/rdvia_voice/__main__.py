"""Run the worker: ``python -m rdvia_voice`` (listens on 127.0.0.1:8080 unless HOST/PORT say otherwise)."""

import os

import uvicorn

from .app import create_app
from .config import load_settings
from .log import setup_logging


def main() -> None:
    settings = load_settings()
    setup_logging(settings.log_level)
    uvicorn.run(
        create_app(settings),
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8080")),
        log_config=None,
        access_log=False,  # request lines carry nothing useful and are not structured
    )


if __name__ == "__main__":
    main()
