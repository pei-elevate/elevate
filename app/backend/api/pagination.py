"""Pagination and sorting shared by the list endpoints (ELEV-64).

A list answers with one page of items and the total that matches the filters, so the
frontend never needs the whole list.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Annotated, Any, Literal

from fastapi import HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session


class Page[T](BaseModel):
    items: list[T]
    total: int
    page: int
    size: int


@dataclass(frozen=True)
class PageParams:
    page: int
    size: int

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.size


def page_params(
    page: Annotated[int, Query(ge=1)] = 1,
    size: Annotated[int, Query(ge=1, le=100)] = 10,
) -> PageParams:
    return PageParams(page, size)


@dataclass(frozen=True)
class SortParams:
    # None keeps the list's default order.
    field: str | None
    descending: bool


def sort_params(allowed: frozenset[str]) -> Callable[..., SortParams]:
    """A dependency that reads sort and dir, accepting only the fields in allowed."""

    def dependency(sort: str | None = None, dir: Literal["asc", "desc"] = "asc") -> SortParams:
        if sort is not None and sort not in allowed:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                f"sort must be one of: {', '.join(sorted(allowed))}",
            )
        return SortParams(sort, dir == "desc")

    return dependency


def paginate_list[T](items: Sequence[T], params: PageParams) -> tuple[list[T], int]:
    """The page of a list already in memory, and the list's length."""
    return list(items[params.offset : params.offset + params.size]), len(items)


def paginate_query(db: Session, stmt: Select, params: PageParams) -> tuple[list[Any], int]:
    """The page of a query's results, and how many results the query has in all."""
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    page = db.scalars(stmt.limit(params.size).offset(params.offset)).unique()
    return list(page), total
