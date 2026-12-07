"""Structured JSON logs (one object per line) with call context.

Privacy (Law 2004-63): never log phone numbers, provider call ids, SDP or what was said. Fields are passed
explicitly; Pipecat's own logs are limited to warnings because its debug output includes transcripts.
"""

import json
import logging
import sys
import time
from typing import Any

from loguru import logger as _loguru

_logger = logging.getLogger("rdvia_voice")


class _JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "severity": record.levelname,
            "message": record.getMessage(),
            "time": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(record.created)) + "Z",
        }
        fields = getattr(record, "fields", None)
        if isinstance(fields, dict):
            entry.update(fields)
        if record.exc_info and record.exc_info[1] is not None:
            entry["error"] = type(record.exc_info[1]).__name__
        return json.dumps(entry, ensure_ascii=False)


def setup_logging(level: str = "INFO") -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(_JsonFormatter())
    _logger.handlers[:] = [handler]
    _logger.setLevel(level)
    _logger.propagate = False
    # Pipecat logs with loguru, transcripts included at debug level: keep warnings and errors only, without text.
    _loguru.remove()
    _loguru.add(
        lambda m: _logger.warning("pipecat", extra={"fields": {"component": m.record["name"]}}),
        level="WARNING",
    )


class Log:
    """A logger bound to context fields (``correlationId``, ``callId``)."""

    def __init__(self, **context: Any) -> None:
        self._context = context

    def child(self, **context: Any) -> "Log":
        return Log(**{**self._context, **context})

    def _emit(self, level: int, message: str, fields: dict[str, Any], exc: bool = False) -> None:
        _logger.log(level, message, extra={"fields": {**self._context, **fields}}, exc_info=exc)

    def info(self, message: str, **fields: Any) -> None:
        self._emit(logging.INFO, message, fields)

    def warn(self, message: str, **fields: Any) -> None:
        self._emit(logging.WARNING, message, fields)

    def error(self, message: str, *, exc: bool = False, **fields: Any) -> None:
        self._emit(logging.ERROR, message, fields, exc)
