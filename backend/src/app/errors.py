from datetime import datetime, timezone


class AppError(Exception):
    """Error de negocio con código HTTP y mensaje en español para el usuario."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
