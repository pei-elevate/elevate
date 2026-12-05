"""The shared pagination and sorting helpers (ELEV-64)."""

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.accounts.models import MaintenanceCompany
from api.pagination import (
    PageParams,
    SortParams,
    paginate_list,
    paginate_query,
    sort_params,
)


def test_paginate_list_slices_and_counts():
    items, total = paginate_list(list(range(25)), PageParams(page=3, size=10))
    assert items == [20, 21, 22, 23, 24]
    assert total == 25


def test_paginate_list_past_the_end_is_empty_with_total():
    assert paginate_list([1, 2], PageParams(page=5, size=10)) == ([], 2)


def test_sort_params_rejects_unknown_field():
    dep = sort_params(frozenset({"reference"}))
    with pytest.raises(HTTPException) as e:
        dep(sort="owner", dir="asc")
    assert e.value.status_code == 422


def test_sort_params_desc():
    dep = sort_params(frozenset({"reference"}))
    assert dep(sort="reference", dir="desc") == SortParams("reference", True)


def test_sort_params_without_sort():
    assert sort_params(frozenset({"reference"}))(sort=None, dir="asc") == SortParams(None, False)


def test_paginate_query_counts_before_limit(db: Session):
    db.add_all(MaintenanceCompany(name=f"Empresa {i:02}") for i in range(12))
    db.flush()
    query = select(MaintenanceCompany).order_by(MaintenanceCompany.id)
    items, total = paginate_query(db, query, PageParams(2, 5))
    assert total == 12
    assert len(items) == 5
    assert [c.name for c in items] == [f"Empresa {i:02}" for i in range(5, 10)]
