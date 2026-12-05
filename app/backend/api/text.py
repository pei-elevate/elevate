"""Text helpers for search."""

import unicodedata


def normalize(text: str) -> str:
    """The text without accents and in case-folded form, so "São" and "sao" match."""
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(c for c in decomposed if not unicodedata.combining(c)).casefold()
