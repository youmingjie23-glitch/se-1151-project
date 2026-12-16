from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Query, Response

from auth import CurrentUser
from db import connect

router = APIRouter(prefix="/notifications", tags=["notifications"])


@router.get("")
def inbox(account: CurrentUser, response: Response,
          before: Annotated[int | None, Query(gt=0, le=2**63 - 1)] = None):
    response.headers["Cache-Control"] = "no-store"
    with connect() as db:
        rows = db.execute(
            """
            SELECT id, kind, subject_id, payload, created_at, read_at
            FROM notifications
            WHERE user_id = %s AND (%s::bigint IS NULL OR id < %s)
            ORDER BY id DESC LIMIT 51
            """, (account.id, before, before),
        ).fetchall()
        unread = db.execute(
            "SELECT count(*) AS total FROM notifications WHERE user_id = %s AND read_at IS NULL",
            (account.id,),
        ).fetchone()["total"]
    return {"notifications": rows[:50], "unread": unread,
            "next_before": rows[49]["id"] if len(rows) > 50 else None}


@router.patch("/read-all", status_code=204)
def read_all(account: CurrentUser):
    with connect() as db:
        db.execute(
            "UPDATE notifications SET read_at = now() WHERE user_id = %s AND read_at IS NULL",
            (account.id,),
        )


@router.patch("/{notification_id}/read", status_code=204)
def read_one(notification_id: Annotated[int, Path(gt=0, le=2**63 - 1)], account: CurrentUser):
    with connect() as db:
        row = db.execute(
            """
            UPDATE notifications SET read_at = COALESCE(read_at, now())
            WHERE id = %s AND user_id = %s RETURNING id
            """, (notification_id, account.id),
        ).fetchone()
        if row is None:
            raise HTTPException(404, "找不到通知")


def run_reminders(check_at: datetime | None = None) -> int:
    with connect() as db:
        result = db.execute(
            "SELECT send_reservation_reminders(COALESCE(%s, now())) AS sent", (check_at,),
        ).fetchone()
    return result["sent"]


if __name__ == "__main__":
    print(run_reminders())
