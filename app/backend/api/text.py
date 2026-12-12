"""Text helpers for search."""


def escape_like(text: str) -> str:
    """So that % and _ typed by the user are searched for, not used as wildcards (with
    escape="\\" in the LIKE)."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
