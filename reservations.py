from collections import defaultdict
from datetime import date, datetime, time, timedelta
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Header, HTTPException, Path, Query
from psycopg import errors as pg_errors
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from auth import Admin, CurrentUser, Room
from db import connect

router = APIRouter(prefix="/reservations", tags=["Reservations"])

ReservationId = Annotated[int, Path(gt=0, le=2**63 - 1)]
TAIPEI_TZ = ZoneInfo("Asia/Taipei")
StockReason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


def today_taipei() -> date:
    return datetime.now(TAIPEI_TZ).date()


class ItemCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=100)
    total_quantity: int = Field(ge=0, le=100000)
    is_active: bool = True
    dedicated_room_id: int | None = Field(default=None, gt=0, le=2**63 - 1)
    reason: StockReason = "Initial stock"

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("物品名稱不可為空白")
        return cleaned


class ItemOut(BaseModel):
    id: int
    name: str
    total_quantity: int
    is_active: bool
    dedicated_room_id: int | None = None
    is_room_key: bool = False


class ReservationItemInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_id: int = Field(gt=0, le=2**63 - 1)
    quantity: int = Field(gt=0, le=100000)


class ReservationCreate(BaseModel):
    # 禁止額外欄位（例如 user_id、status），防止前端偽造申請人或審核狀態
    model_config = ConfigDict(extra="forbid")

    room_id: int = Field(gt=0, le=2**63 - 1)
    reservation_date: date
    start_time: time
    end_time: time
    purpose: str = Field(default="", max_length=200)
    items: list[ReservationItemInput] = Field(default_factory=list)

    @field_validator("purpose")
    @classmethod
    def clean_purpose(cls, value: str) -> str:
        return value.strip()

    @model_validator(mode="after")
    def validate_time_range(self):
        if self.start_time >= self.end_time:
            raise ValueError("開始時間必須早於結束時間")
        return self


class ReservationReview(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["approved", "rejected"]
    review_comment: str = Field(default="", max_length=500)

    @field_validator("review_comment")
    @classmethod
    def clean_comment(cls, value: str) -> str:
        return value.strip()


class ReservationItemDetail(BaseModel):
    item_id: int
    item_name: str
    quantity: int


class ReservationDetail(BaseModel):
    id: int
    user_id: int
    username: str
    room_id: int
    room_code: str
    room_name: str
    reservation_date: date
    start_time: time
    end_time: time
    purpose: str
    status: Literal["pending", "approved", "rejected"]
    review_comment: str | None
    reviewed_by: int | None
    reviewed_by_username: str | None
    reviewed_at: datetime | None
    checked_out_at: datetime | None
    checked_out_by: int | None
    checked_out_by_username: str | None
    returned_at: datetime | None
    returned_by: int | None
    returned_by_username: str | None
    created_at: datetime
    items: list[ReservationItemDetail]


class WeeklySlot(BaseModel):
    id: int
    reservation_date: date
    start_time: time
    end_time: time
    status: Literal["approved"]
    is_mine: bool
    checked_out: bool
    returned: bool


class CoursePreference(BaseModel):
    id: int
    start_time: time
    end_time: time
    overlaps_approved_reservation: bool
    occupied: bool = False


class WeeklyDay(BaseModel):
    date: date
    weekday: int
    slots: list[WeeklySlot]
    course_preferences: list[CoursePreference]


class WeeklyScheduleResponse(BaseModel):
    room: Room
    week_start: date
    week_end: date
    days: list[WeeklyDay]


def calculate_peak_usage(
    intervals: list[tuple[time, time, int]],
    target_start: time,
    target_end: time,
) -> int:
    """Compute exact peak concurrent item usage within [target_start, target_end)."""
    events: list[tuple[time, int]] = []
    for start, end, qty in intervals:
        clamped_start = max(start, target_start)
        clamped_end = min(end, target_end)
        if clamped_start < clamped_end and qty > 0:
            events.append((clamped_start, qty))
            events.append((clamped_end, -qty))
    # 同一時間點先釋放歸還量 (-qty) 再計入借出量 (+qty)，允許相鄰時段接續借用
    events.sort(key=lambda event: (event[0], event[1]))
    current = 0
    peak = 0
    for _, delta in events:
        current += delta
        if current > peak:
            peak = current
    return peak


def _fetch_reservation_details(
    db,
    where_clause: str,
    params: tuple,
    order_clause: str = "r.reservation_date DESC, r.start_time DESC, r.id DESC",
) -> list[ReservationDetail]:
    rows = db.execute(
        f"""
        SELECT
            r.id,
            r.user_id,
            u.username,
            r.room_id,
            rm.code AS room_code,
            rm.name AS room_name,
            r.reservation_date,
            r.start_time,
            r.end_time,
            r.purpose,
            r.status,
            r.review_comment,
            r.reviewed_by,
            rev.username AS reviewed_by_username,
            r.reviewed_at,
            r.checked_out_at,
            r.checked_out_by,
            co.username AS checked_out_by_username,
            r.returned_at,
            r.returned_by,
            ret.username AS returned_by_username,
            r.created_at
        FROM reservations AS r
        JOIN users AS u ON u.id = r.user_id
        JOIN rooms AS rm ON rm.id = r.room_id
        LEFT JOIN users AS rev ON rev.id = r.reviewed_by
        LEFT JOIN users AS co ON co.id = r.checked_out_by
        LEFT JOIN users AS ret ON ret.id = r.returned_by
        WHERE {where_clause}
        ORDER BY {order_clause}
        """,
        params,
    ).fetchall()

    if not rows:
        return []

    reservation_ids = [row["id"] for row in rows]
    item_rows = db.execute(
        """
        SELECT
            ri.reservation_id,
            ri.item_id,
            i.name AS item_name,
            ri.quantity
        FROM reservation_items AS ri
        JOIN items AS i ON i.id = ri.item_id
        WHERE ri.reservation_id = ANY(%s)
        ORDER BY ri.reservation_id, ri.item_id
        """,
        (reservation_ids,),
    ).fetchall()

    items_by_reservation: dict[int, list[ReservationItemDetail]] = defaultdict(list)
    for item in item_rows:
        items_by_reservation[item["reservation_id"]].append(
            ReservationItemDetail(
                item_id=item["item_id"],
                item_name=item["item_name"],
                quantity=item["quantity"],
            )
        )

    return [
        ReservationDetail.model_validate(
            {**row, "items": items_by_reservation.get(row["id"], [])}
        )
        for row in rows
    ]


def _fetch_single_reservation_detail(db, reservation_id: int) -> ReservationDetail:
    results = _fetch_reservation_details(db, "r.id = %s", (reservation_id,))
    if not results:
        raise HTTPException(404, "找不到預約紀錄")
    return results[0]


@router.get("/items", response_model=list[ItemOut])
def list_items(
    account: CurrentUser,
    include_inactive: bool = False,
):
    if include_inactive and account.role != "admin":
        raise HTTPException(403, "僅管理員可查看未開放借用的物品")

    with connect() as db:
        if include_inactive:
            return db.execute(
                "SELECT id, name, total_quantity, is_active, dedicated_room_id, is_room_key FROM items ORDER BY id"
            ).fetchall()
        return db.execute(
            """
            SELECT id, name, total_quantity, is_active FROM items
            WHERE is_active = true AND dedicated_room_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM room_required_items WHERE item_id = items.id)
            ORDER BY id
            """
        ).fetchall()


@router.post("/items", response_model=ItemOut, status_code=201)
def create_item(payload: ItemCreate, admin: Admin):
    with connect() as db:
        if payload.dedicated_room_id is not None:
            _require_room(db, payload.dedicated_room_id, lock="FOR SHARE")
        row = db.execute(
            """
            INSERT INTO items (name, total_quantity, is_active, dedicated_room_id)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (name) DO NOTHING
            RETURNING id, name, total_quantity, is_active, dedicated_room_id
            """,
            (payload.name, payload.total_quantity, payload.is_active, payload.dedicated_room_id),
        ).fetchone()
        if row is None:
            raise HTTPException(409, "物品名稱已存在")
        _record_stock_change(db, row["id"], admin.id, 0, payload.total_quantity, payload.reason)
    return row


class StockAdjustment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    delta: int = Field(ge=-100000, le=100000)
    reason: StockReason


class RequiredQuantity(BaseModel):
    quantity: int = Field(gt=0, le=100000)


def _require_room(db, room_id: int, lock: str = ""):
    row = db.execute(f"SELECT id FROM rooms WHERE id = %s {lock}", (room_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "找不到指定教室")


def _record_stock_change(db, item_id: int, actor_id: int, before: int, after: int, reason: str):
    db.execute(
        """
        INSERT INTO item_stock_changes (item_id, changed_by, previous_quantity, new_quantity, reason)
        VALUES (%s, %s, %s, %s, %s)
        """,
        (item_id, actor_id, before, after, reason),
    )


@router.patch("/items/{item_id}/stock", response_model=ItemOut)
def adjust_stock(item_id: ReservationId, adjustment: StockAdjustment, admin: Admin):
    with connect() as db:
        item = db.execute(
            "SELECT id, name, total_quantity, is_room_key FROM items WHERE id = %s FOR UPDATE", (item_id,)
        ).fetchone()
        if item is None:
            raise HTTPException(404, "找不到指定物品。")
        if item["is_room_key"]:
            raise HTTPException(409, "教室鑰匙固定 1 把，無法調整。")
        updated_quantity = item["total_quantity"] + adjustment.delta
        if adjustment.delta == 0 or not 0 <= updated_quantity <= 100000:
            raise HTTPException(422, "增減量不可為零，且調整後庫存須介於 0 至 100000。")
        updated = db.execute(
            """
            UPDATE items SET total_quantity = %s WHERE id = %s
            RETURNING id, name, total_quantity, is_active, dedicated_room_id
            """,
            (updated_quantity, item_id),
        ).fetchone()
        _record_stock_change(db, item_id, admin.id, item["total_quantity"], updated_quantity, adjustment.reason)
    return updated


@router.get("/items/{item_id}/stock-history")
def stock_history(item_id: ReservationId, admin: Admin):
    with connect() as db:
        return db.execute(
            """
            SELECT c.changed_at, u.username AS operator, c.previous_quantity, c.new_quantity,
                   c.delta, c.reason
            FROM item_stock_changes AS c JOIN users AS u ON u.id = c.changed_by
            WHERE c.item_id = %s ORDER BY c.id DESC
            """,
            (item_id,),
        ).fetchall()


@router.get("/rooms/{room_id}/equipment")
def room_equipment(room_id: ReservationId, account: CurrentUser):
    with connect() as db:
        room = db.execute("SELECT equipment FROM rooms WHERE id = %s", (room_id,)).fetchone()
        if room is None:
            raise HTTPException(404, "找不到指定教室")
        required = db.execute(
            """
            SELECT r.item_id, r.quantity, i.name, i.is_active, i.total_quantity, i.is_room_key
            FROM room_required_items AS r JOIN items AS i ON i.id = r.item_id
            WHERE r.room_id = %s ORDER BY r.item_id
            """,
            (room_id,),
        ).fetchall()
    return {"equipment": room["equipment"], "required": required}


@router.put("/rooms/{room_id}/required-items/{item_id}")
def set_required_item(room_id: ReservationId, item_id: ReservationId, payload: RequiredQuantity, admin: Admin):
    with connect() as db:
        _require_room(db, room_id, lock="FOR UPDATE")
        item = db.execute(
            "SELECT dedicated_room_id, total_quantity, is_active, is_room_key FROM items WHERE id = %s FOR UPDATE",
            (item_id,),
        ).fetchone()
        if item is None:
            raise HTTPException(404, "找不到指定物品。")
        if item["is_room_key"]:
            raise HTTPException(409, "教室鑰匙固定 1 把，無法調整。")
        if item["dedicated_room_id"] not in (None, room_id):
            raise HTTPException(409, "此物品專屬於另一間教室。")
        if not item["is_active"] or payload.quantity > item["total_quantity"]:
            raise HTTPException(409, "物品已停用或必借數量超過庫存。")
        row = db.execute(
            """
            INSERT INTO room_required_items (room_id, item_id, quantity) VALUES (%s, %s, %s)
            ON CONFLICT (item_id) DO UPDATE SET quantity = EXCLUDED.quantity
            WHERE room_required_items.room_id = EXCLUDED.room_id RETURNING item_id
            """,
            (room_id, item_id, payload.quantity),
        ).fetchone()
        if row is None:
            raise HTTPException(409, "此物品專屬於另一間教室。")
    return row


@router.delete("/rooms/{room_id}/required-items/{item_id}", status_code=204)
def remove_required_item(room_id: ReservationId, item_id: ReservationId, admin: Admin):
    with connect() as db:
        _require_room(db, room_id, lock="FOR UPDATE")
        fixed = db.execute(
            "SELECT id FROM items WHERE id=%s AND dedicated_room_id=%s AND is_room_key",
            (item_id, room_id),
        ).fetchone()
        if fixed:
            raise HTTPException(409, "教室鑰匙固定 1 把，無法調整。")
        db.execute("DELETE FROM room_required_items WHERE room_id=%s AND item_id=%s", (room_id, item_id))


def _item_usage(db, item_ids, on_date, start_time, end_time, exclude_id=0):
    intervals = defaultdict(list)
    if item_ids:
        rows = db.execute(
            """
            SELECT ri.item_id, r.start_time, r.end_time, ri.quantity
            FROM reservation_items AS ri
            JOIN reservations AS r ON r.id = ri.reservation_id
            WHERE r.id <> %s
              AND r.status = 'approved'
              AND r.returned_at IS NULL
              AND r.reservation_date = %s
              AND r.start_time < %s
              AND r.end_time > %s
              AND ri.item_id = ANY(%s)
            """,
            (exclude_id, on_date, end_time, start_time, item_ids),
        ).fetchall()
        for row in rows:
            intervals[row["item_id"]].append((row["start_time"], row["end_time"], row["quantity"]))
    return intervals


@router.get("/items/availability")
def item_availability(account: CurrentUser, on_date: date, start_time: time, end_time: time):
    if start_time.tzinfo or end_time.tzinfo or start_time >= end_time:
        raise HTTPException(422, "請選擇有效的本地時段。")
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        items = db.execute("SELECT id, total_quantity FROM items WHERE is_active ORDER BY id").fetchall()
        intervals = _item_usage(db, [row["id"] for row in items], on_date, start_time, end_time)
        return [
            {"item_id": row["id"], "available_quantity": max(
                0, row["total_quantity"] - calculate_peak_usage(intervals[row["id"]], start_time, end_time)
            )}
            for row in items
        ]


@router.get("/weekly", response_model=WeeklyScheduleResponse)
def weekly_schedule(
    account: CurrentUser,
    room_id: Annotated[int, Query(gt=0, le=2**63 - 1)],
    week_start: date | None = None,
):
    ref_date = week_start or today_taipei()
    monday = ref_date - timedelta(days=ref_date.weekday())
    sunday = monday + timedelta(days=6)

    with connect() as db:
        room = db.execute(
            "SELECT id, code, name, capacity FROM rooms WHERE id = %s",
            (room_id,),
        ).fetchone()
        if room is None:
            raise HTTPException(404, "找不到指定教室")

        rows = db.execute(
            """
            SELECT
                id,
                user_id,
                reservation_date,
                start_time,
                end_time,
                checked_out_at,
                returned_at
            FROM reservations
            WHERE room_id = %s
              AND status = 'approved'
              AND reservation_date BETWEEN %s AND %s
            ORDER BY reservation_date ASC, start_time ASC, id ASC
            """,
            (room_id, monday, sunday),
        ).fetchall()

        preferences = db.execute(
            """
            SELECT id, class_date, start_time, end_time, semester_series_id
            FROM course_schedules
            WHERE preferred_room_id = %s AND class_date BETWEEN %s AND %s
            ORDER BY class_date, start_time, id
            """,
            (room_id, monday, sunday),
        ).fetchall()

    slots_by_day: dict[date, list[WeeklySlot]] = defaultdict(list)
    for row in rows:
        slots_by_day[row["reservation_date"]].append(
            WeeklySlot(
                id=row["id"],
                reservation_date=row["reservation_date"],
                start_time=row["start_time"],
                end_time=row["end_time"],
                status="approved",
                is_mine=(row["user_id"] == account.id),
                checked_out=(row["checked_out_at"] is not None),
                returned=(row["returned_at"] is not None),
            )
        )

    preferences_by_day: dict[date, list[CoursePreference]] = defaultdict(list)
    for row in preferences:
        day = row["class_date"]
        preferences_by_day[day].append(
            CoursePreference(
                id=row["id"],
                start_time=row["start_time"],
                end_time=row["end_time"],
                occupied=row.get("semester_series_id") is not None,
                overlaps_approved_reservation=any(
                    row["start_time"] < slot.end_time and slot.start_time < row["end_time"]
                    for slot in slots_by_day[day]
                ),
            )
        )

    days = [
        WeeklyDay(
            date=monday + timedelta(days=offset),
            weekday=offset + 1,
            slots=slots_by_day.get(monday + timedelta(days=offset), []),
            course_preferences=preferences_by_day.get(monday + timedelta(days=offset), []),
        )
        for offset in range(7)
    ]

    return WeeklyScheduleResponse(
        room=Room.model_validate(room),
        week_start=monday,
        week_end=sunday,
        days=days,
    )


@router.post("", response_model=ReservationDetail, status_code=201)
def create_reservation(
    payload: ReservationCreate,
    account: CurrentUser,
    idempotency_key: Annotated[UUID | None, Header()] = None,
):
    optional_ids = {item.item_id for item in payload.items}
    if len(payload.items) != len(optional_ids):
        raise HTTPException(400, "借用物品清單不可重複指定同一物品")

    with connect() as db:
        if idempotency_key is not None:
            db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
                       (f"booking:{account.id}:{idempotency_key}",))
            existing = db.execute(
                """
                SELECT reservation_id FROM reservation_request_keys
                WHERE user_id = %s AND request_key = %s
                """, (account.id, idempotency_key),
            ).fetchone()
            if existing:
                return _fetch_single_reservation_detail(db, existing["reservation_id"])

        _require_room(db, payload.room_id, lock="FOR UPDATE")
        room_rules = db.execute(
            """
            SELECT item_id, room_id, quantity FROM room_required_items
            WHERE room_id = %s OR item_id = ANY(%s)
            """,
            (payload.room_id, list(optional_ids)),
        ).fetchall()
        if any(row["item_id"] in optional_ids for row in room_rules):
            raise HTTPException(400, "必借物品由系統自動帶入。")
        requested_items = [
            *payload.items,
            *(ReservationItemInput(item_id=row["item_id"], quantity=row["quantity"]) for row in room_rules),
        ]
        item_ids = [item.item_id for item in requested_items]

        if item_ids:
            db_items = db.execute(
                "SELECT id, name, total_quantity, is_active, dedicated_room_id FROM items WHERE id = ANY(%s)",
                (item_ids,),
            ).fetchall()
            items_map = {row["id"]: row for row in db_items}
            for requested in requested_items:
                item_row = items_map.get(requested.item_id)
                if item_row is None:
                    raise HTTPException(404, f"找不到指定物品（ID: {requested.item_id}）")
                if item_row.get("dedicated_room_id") is not None and requested.item_id in optional_ids:
                    raise HTTPException(400, "教室專用物品無法另行加借。")
                if not item_row["is_active"]:
                    raise HTTPException(400, f"物品「{item_row['name']}」目前未開放借用")
                if requested.quantity > item_row["total_quantity"]:
                    raise HTTPException(
                        409,
                        f"物品「{item_row['name']}」借用數量超過可借用總數（{item_row['total_quantity']}）",
                    )

        inserted = db.execute(
            """
            INSERT INTO reservations (
                user_id,
                room_id,
                reservation_date,
                start_time,
                end_time,
                purpose,
                status
            )
            VALUES (%s, %s, %s, %s, %s, %s, 'pending')
            RETURNING id
            """,
            (
                account.id,
                payload.room_id,
                payload.reservation_date,
                payload.start_time,
                payload.end_time,
                payload.purpose,
            ),
        ).fetchone()

        reservation_id = inserted["id"]
        if idempotency_key is not None:
            db.execute(
                "INSERT INTO reservation_request_keys (user_id, request_key, reservation_id) VALUES (%s, %s, %s)",
                (account.id, idempotency_key, reservation_id),
            )
        for requested in requested_items:
            db.execute(
                """
                INSERT INTO reservation_items (reservation_id, item_id, quantity)
                VALUES (%s, %s, %s)
                """,
                (reservation_id, requested.item_id, requested.quantity),
            )

        return _fetch_single_reservation_detail(db, reservation_id)


@router.get("/my", response_model=list[ReservationDetail])
def my_reservations(
    account: CurrentUser,
    status: Literal["pending", "approved", "rejected"] | None = None,
):
    where_clause = "r.user_id = %s"
    params: list[object] = [account.id]
    if status is not None:
        where_clause += " AND r.status = %s"
        params.append(status)

    with connect() as db:
        return _fetch_reservation_details(
            db,
            where_clause,
            tuple(params),
            order_clause="r.created_at DESC, r.id DESC",
        )


@router.get("/admin/pending", response_model=list[ReservationDetail])
def admin_pending_reservations(admin: Admin):
    with connect() as db:
        return _fetch_reservation_details(
            db,
            "r.status = 'pending'",
            (),
            order_clause="r.reservation_date ASC, r.start_time ASC, r.id ASC",
        )


@router.get("/admin/checkout-pending", response_model=list[ReservationDetail])
def admin_checkout_pending(admin: Admin):
    with connect() as db:
        return _fetch_reservation_details(
            db,
            "r.status = 'approved' AND r.checked_out_at IS NULL",
            (),
            order_clause="r.reservation_date ASC, r.start_time ASC, r.id ASC",
        )


@router.get("/admin/return-pending", response_model=list[ReservationDetail])
def admin_return_pending(admin: Admin):
    with connect() as db:
        return _fetch_reservation_details(
            db,
            "r.status = 'approved' AND r.checked_out_at IS NOT NULL AND r.returned_at IS NULL",
            (),
            order_clause="r.reservation_date ASC, r.start_time ASC, r.id ASC",
        )


@router.get("/admin/all", response_model=list[ReservationDetail])
def admin_all_reservations(
    admin: Admin,
    status: Literal["pending", "approved", "rejected"] | None = None,
    room_id: Annotated[int | None, Query(gt=0, le=2**63 - 1)] = None,
    user_id: Annotated[int | None, Query(gt=0, le=2**63 - 1)] = None,
    date_from: date | None = None,
    date_to: date | None = None,
):
    conditions = ["1=1"]
    params: list[object] = []

    if status is not None:
        conditions.append("r.status = %s")
        params.append(status)
    if room_id is not None:
        conditions.append("r.room_id = %s")
        params.append(room_id)
    if user_id is not None:
        conditions.append("r.user_id = %s")
        params.append(user_id)
    if date_from is not None:
        conditions.append("r.reservation_date >= %s")
        params.append(date_from)
    if date_to is not None:
        conditions.append("r.reservation_date <= %s")
        params.append(date_to)

    with connect() as db:
        return _fetch_reservation_details(
            db,
            " AND ".join(conditions),
            tuple(params),
            order_clause="r.reservation_date DESC, r.start_time DESC, r.id DESC",
        )


@router.get("/{reservation_id}", response_model=ReservationDetail)
def get_reservation(reservation_id: ReservationId, account: CurrentUser):
    with connect() as db:
        detail = _fetch_single_reservation_detail(db, reservation_id)
    if account.role != "admin" and detail.user_id != account.id:
        raise HTTPException(403, "無權限查看其他使用者的借用紀錄")
    return detail


@router.patch("/{reservation_id}/review", response_model=ReservationDetail)
def review_reservation(
    reservation_id: ReservationId,
    payload: ReservationReview,
    admin: Admin,
):
    with connect() as db:
        # 鎖定順序：reservation -> room -> items (依 item_id 排序)，避免並行審核發生死鎖或競爭
        target = db.execute(
            """
            SELECT id, room_id, reservation_date, start_time, end_time, status
            FROM reservations
            WHERE id = %s
            FOR UPDATE
            """,
            (reservation_id,),
        ).fetchone()
        if target is None:
            raise HTTPException(404, "找不到預約紀錄")
        if target["status"] != "pending":
            raise HTTPException(409, "此預約已完成審核，不可重複審核")

        if payload.status == "approved":
            room_row = db.execute(
                "SELECT id FROM rooms WHERE id = %s FOR UPDATE",
                (target["room_id"],),
            ).fetchone()
            if room_row is None:
                raise HTTPException(404, "找不到指定教室")

            room_conflict = db.execute(
                """
                SELECT id
                FROM reservations
                WHERE id <> %s
                  AND room_id = %s
                  AND status = 'approved'
                  AND reservation_date = %s
                  AND start_time < %s
                  AND end_time > %s
                LIMIT 1
                """,
                (
                    reservation_id,
                    target["room_id"],
                    target["reservation_date"],
                    target["end_time"],
                    target["start_time"],
                ),
            ).fetchone()
            if room_conflict is not None:
                raise HTTPException(409, "該教室於此時段已有已核准的預約，不可重複核准")

            requested_items = db.execute(
                """
                SELECT item_id, quantity
                FROM reservation_items
                WHERE reservation_id = %s
                ORDER BY item_id
                """,
                (reservation_id,),
            ).fetchall()

            if requested_items:
                item_ids = [row["item_id"] for row in requested_items]
                locked_items = db.execute(
                    """
                    SELECT id, name, total_quantity, is_active
                    FROM items
                    WHERE id = ANY(%s)
                    ORDER BY id
                    FOR UPDATE
                    """,
                    (item_ids,),
                ).fetchall()
                items_map = {row["id"]: row for row in locked_items}

                intervals_by_item = _item_usage(
                    db, item_ids, target["reservation_date"], target["start_time"],
                    target["end_time"], exclude_id=reservation_id,
                )

                for req in requested_items:
                    item_info = items_map.get(req["item_id"])
                    if item_info is None:
                        raise HTTPException(404, f"找不到指定物品（ID: {req['item_id']}）")
                    if not item_info["is_active"]:
                        raise HTTPException(
                            409,
                            f"物品「{item_info['name']}」目前已停用，無法核准借用",
                        )

                    peak_used = calculate_peak_usage(
                        intervals_by_item.get(req["item_id"], []),
                        target["start_time"],
                        target["end_time"],
                    )
                    if peak_used + req["quantity"] > item_info["total_quantity"]:
                        raise HTTPException(
                            409,
                            f"物品「{item_info['name']}」於此時段可借庫存不足"
                            f"（總數 {item_info['total_quantity']}、重疊時段最高已佔用 {peak_used}、本次申請 {req['quantity']}）",
                        )

        try:
            updated = db.execute(
                """
                UPDATE reservations
                SET status = %s,
                    review_comment = %s,
                    reviewed_by = %s,
                    reviewed_at = now()
                WHERE id = %s AND status = 'pending'
                RETURNING id
                """,
                (
                    payload.status,
                    payload.review_comment,
                    admin.id,
                    reservation_id,
                ),
            ).fetchone()
        except pg_errors.ExclusionViolation:
            raise HTTPException(409, "該教室於此時段已有已核准的預約，不可重複核准")

        if updated is None:
            raise HTTPException(409, "此預約已完成審核，不可重複審核")

        return _fetch_single_reservation_detail(db, reservation_id)


@router.patch("/{reservation_id}/checkout", response_model=ReservationDetail)
def checkout_reservation(reservation_id: ReservationId, admin: Admin):
    with connect() as db:
        target = db.execute(
            """
            SELECT id, room_id, status, checked_out_at, returned_at
            FROM reservations
            WHERE id = %s
            FOR UPDATE
            """,
            (reservation_id,),
        ).fetchone()
        if target is None:
            raise HTTPException(404, "找不到預約紀錄")
        if target["status"] != "approved":
            raise HTTPException(409, "僅已核准的預約可辦理領用登記")
        if target["checked_out_at"] is not None:
            raise HTTPException(409, "此預約已完成領用登記，不可重複領用")

        # Serialize physical handovers of the same key, including different bookings.
        key = db.execute(
            "SELECT id FROM items WHERE dedicated_room_id = %s AND is_room_key FOR UPDATE",
            (target["room_id"],),
        ).fetchone()
        if key:
            outstanding = db.execute(
                """
                SELECT r.id FROM reservation_items ri
                JOIN reservations r ON r.id = ri.reservation_id
                WHERE ri.item_id = %s AND r.id <> %s
                  AND r.checked_out_at IS NOT NULL AND r.returned_at IS NULL
                LIMIT 1
                """,
                (key["id"], reservation_id),
            ).fetchone()
            if outstanding:
                raise HTTPException(409, f"教室鑰匙尚未歸還（借用紀錄 #{outstanding['id']}）。")
            # Approved bookings made before key provisioning may have no key line.
            db.execute(
                """
                INSERT INTO reservation_items (reservation_id, item_id, quantity)
                VALUES (%s, %s, 1) ON CONFLICT DO NOTHING
                """,
                (reservation_id, key["id"]),
            )

        updated = db.execute(
            """
            UPDATE reservations
            SET checked_out_at = now(),
                checked_out_by = %s
            WHERE id = %s
              AND status = 'approved'
              AND checked_out_at IS NULL
            RETURNING id
            """,
            (admin.id, reservation_id),
        ).fetchone()
        if updated is None:
            raise HTTPException(409, "此預約目前無法辦理領用登記")

        return _fetch_single_reservation_detail(db, reservation_id)


@router.patch("/{reservation_id}/return", response_model=ReservationDetail)
def return_reservation(reservation_id: ReservationId, admin: Admin):
    with connect() as db:
        target = db.execute(
            """
            SELECT id, status, checked_out_at, returned_at
            FROM reservations
            WHERE id = %s
            FOR UPDATE
            """,
            (reservation_id,),
        ).fetchone()
        if target is None:
            raise HTTPException(404, "找不到預約紀錄")
        if target["status"] != "approved":
            raise HTTPException(409, "僅已核准的預約可辦理歸還登記")
        if target["checked_out_at"] is None:
            raise HTTPException(409, "此預約尚未領用，不可直接辦理歸還")
        if target["returned_at"] is not None:
            raise HTTPException(409, "此預約已完成歸還登記，不可重複歸還")

        updated = db.execute(
            """
            UPDATE reservations
            SET returned_at = now(),
                returned_by = %s
            WHERE id = %s
              AND status = 'approved'
              AND checked_out_at IS NOT NULL
              AND returned_at IS NULL
            RETURNING id
            """,
            (admin.id, reservation_id),
        ).fetchone()
        if updated is None:
            raise HTTPException(409, "此預約目前無法辦理歸還登記")

        return _fetch_single_reservation_detail(db, reservation_id)
