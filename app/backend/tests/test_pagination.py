"""The shared pagination helper (ELEV-64)."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from api.accounts.models import MaintenanceCompany
from api.pagination import PageParams, paginate_query


def test_paginate_query_counts_before_limit(db: Session):
    db.add_all(MaintenanceCompany(name=f"Empresa {i:02}") for i in range(12))
    db.flush()
    query = select(MaintenanceCompany).order_by(MaintenanceCompany.id)
    items, total = paginate_query(db, query, PageParams(2, 5))
    assert total == 12
    assert len(items) == 5
    assert [c.name for c in items] == [f"Empresa {i:02}" for i in range(5, 10)]
