import json
from pathlib import Path as FilePath
from secrets import token_hex
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Query, Request
from fastapi.exceptions import RequestValidationError
from psycopg.errors import ForeignKeyViolation, UniqueViolation
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, field_validator

from auth import Admin
from db import connect

router = APIRouter(tags=["管院空間查詢"])

FLOOR_MAPS_PATH = FilePath(__file__).with_name("floor_maps.json")
_floor_maps_cache: tuple[int, list[dict], dict[str, tuple[str, dict]]] | None = None


def load_floor_maps() -> tuple[list[dict], dict[str, tuple[str, dict]]]:
    """從單一 JSON 資料檔讀取樓層平面圖與固定空間設定（檔案更新時自動重新載入）。"""
    global _floor_maps_cache
    mtime = FLOOR_MAPS_PATH.stat().st_mtime_ns
    if _floor_maps_cache is not None and _floor_maps_cache[0] == mtime:
        return _floor_maps_cache[1], _floor_maps_cache[2]

    floor_maps: list[dict] = json.loads(FLOOR_MAPS_PATH.read_text(encoding="utf-8"))
    slots_by_code = {
        slot["code"]: (floor_info["floor"], slot)
        for floor_info in floor_maps
        for slot in floor_info["slots"]
    }
    _floor_maps_cache = (mtime, floor_maps, slots_by_code)
    return floor_maps, slots_by_code

RecordId = Annotated[int, Field(gt=0, le=2**63 - 1)]
RoomCode = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]
RoomName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]
FloorText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10)]
ManagerText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]

PROJECT_ROOT = FilePath(__file__).resolve().parent.parent
PANORAMA_DIR = PROJECT_ROOT / "static" / "panoramas"
PHOTO_DIR = PROJECT_ROOT / "static" / "photos"
ALLOWED_IMAGE_TYPES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}
MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_PHOTOS_PER_ROOM = 6

ROOM_COLUMNS = """
    id, code, name, capacity, building, floor, room_type,
    equipment, manager_unit, description, panorama_url, photo_urls, map_x, map_y
"""


def _normalize_media_url(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if not cleaned.startswith(("/static/", "http://", "https://")):
        raise ValueError("照片網址須為 /static/... 或 http(s):// 開頭")
    return cleaned


def _normalize_photo_urls(values: list[str] | None) -> list[str]:
    if not values:
        return []
    cleaned: list[str] = []
    for item in values:
        url = _normalize_media_url(item)
        if url:
            cleaned.append(url)
    if len(cleaned) > MAX_PHOTOS_PER_ROOM:
        raise ValueError(f"一般照片最多只能上傳 {MAX_PHOTOS_PER_ROOM} 張")
    return cleaned


class RoomCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: RoomCode
    name: RoomName
    capacity: int | None = Field(default=None, gt=0, le=5000)
    building: ShortText = "管理學院"
    floor: FloorText = "2F"
    room_type: ShortText = "一般教室"
    equipment: str = ""
    manager_unit: ManagerText = "管理學院辦公室"
    description: str = ""
    panorama_url: str | None = None
    photo_urls: list[str] = Field(default_factory=list)
    map_x: float | None = Field(default=None, ge=0, le=100)
    map_y: float | None = Field(default=None, ge=0, le=100)

    @field_validator("equipment", "description")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("panorama_url")
    @classmethod
    def validate_panorama_url(cls, value: str | None) -> str | None:
        return _normalize_media_url(value)

    @field_validator("photo_urls")
    @classmethod
    def validate_photo_urls(cls, value: list[str]) -> list[str]:
        return _normalize_photo_urls(value)


class RoomPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: RoomCode | None = None
    name: RoomName | None = None
    capacity: int | None = Field(default=None, gt=0, le=5000)
    building: ShortText | None = None
    floor: FloorText | None = None
    room_type: ShortText | None = None
    equipment: str | None = None
    manager_unit: ManagerText | None = None
    description: str | None = None
    panorama_url: str | None = None
    photo_urls: list[str] | None = None
    map_x: float | None = Field(default=None, ge=0, le=100)
    map_y: float | None = Field(default=None, ge=0, le=100)

    @field_validator("panorama_url")
    @classmethod
    def validate_panorama_url(cls, value: str | None) -> str | None:
        return _normalize_media_url(value)

    @field_validator("photo_urls")
    @classmethod
    def validate_photo_urls(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return _normalize_photo_urls(value)


class Room(RoomCreate):
    id: int


class PanoramaUpload(BaseModel):
    panorama_url: str


class PhotoUpload(BaseModel):
    photo_url: str


@router.get("/rooms", response_model=list[Room])
def list_rooms(
    floor: Annotated[str | None, Query(max_length=10)] = None,
    room_type: Annotated[str | None, Query(max_length=50)] = None,
    min_capacity: Annotated[int | None, Query(gt=0, le=5000)] = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
):
    """公開查詢管院教室列表（不須登入）。"""
    conditions: list[str] = []
    params: list[object] = []

    if floor and floor.strip():
        conditions.append("floor = %s")
        params.append(floor.strip())
    if room_type and room_type.strip():
        conditions.append("room_type = %s")
        params.append(room_type.strip())
    if min_capacity is not None:
        conditions.append("capacity >= %s")
        params.append(min_capacity)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        conditions.append(
            "(code ILIKE %s OR name ILIKE %s OR room_type ILIKE %s "
            "OR equipment ILIKE %s OR manager_unit ILIKE %s OR description ILIKE %s)"
        )
        params.extend([pattern] * 6)

    where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    sql = f"SELECT {ROOM_COLUMNS} FROM rooms {where_clause} ORDER BY floor, code, id"
    with connect() as db:
        return db.execute(sql, params).fetchall()


@router.get("/rooms/map-layout")
def get_map_layout():
    """公開取得管院各樓層向量平面圖與固定空間配置（不須登入）。"""
    floor_maps, _ = load_floor_maps()
    return floor_maps


@router.get("/rooms/{room_id}", response_model=Room)
def get_room(room_id: Annotated[int, Path(gt=0, le=2**63 - 1)]):
    """公開查詢單一教室詳細資訊（不須登入）。"""
    with connect() as db:
        row = db.execute(
            f"SELECT {ROOM_COLUMNS} FROM rooms WHERE id = %s",
            (room_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(404, "找不到此教室")
    return row


@router.post("/rooms", response_model=Room, status_code=201)
def create_room(room: RoomCreate, admin: Admin):
    """管理員新增教室資料。"""
    payload = room.model_dump()
    _, slots_by_code = load_floor_maps()
    fixed = slots_by_code.get(payload["code"])
    if fixed is not None:
        floor_name, slot = fixed
        payload["floor"] = floor_name
        payload["map_x"] = round(slot["x"] + slot["w"] / 2, 2)
        payload["map_y"] = round(slot["y"] + slot["h"] / 2, 2)
    try:
        with connect() as db:
            return db.execute(
                f"""
                INSERT INTO rooms (
                    code, name, capacity, building, floor, room_type,
                    equipment, manager_unit, description, panorama_url, photo_urls,
                    map_x, map_y
                ) VALUES (
                    %(code)s, %(name)s, %(capacity)s, %(building)s, %(floor)s, %(room_type)s,
                    %(equipment)s, %(manager_unit)s, %(description)s, %(panorama_url)s,
                    %(photo_urls)s, %(map_x)s, %(map_y)s
                )
                RETURNING {ROOM_COLUMNS}
                """,
                payload,
            ).fetchone()
    except UniqueViolation as error:
        raise HTTPException(409, "教室編號已存在") from error


@router.patch("/rooms/{room_id}", response_model=Room)
def update_room(
    room_id: Annotated[int, Path(gt=0, le=2**63 - 1)],
    changes: RoomPatch,
    admin: Admin,
):
    """管理員修改教室資料。"""
    fields = changes.model_dump(exclude_unset=True)
    try:
        with connect() as db:
            row = db.execute(
                f"SELECT {ROOM_COLUMNS} FROM rooms WHERE id = %s FOR UPDATE",
                (room_id,),
            ).fetchone()
            if row is None:
                raise HTTPException(404, "找不到此教室")

            current = {k: v for k, v in row.items() if k != "id"}
            try:
                updated = RoomCreate.model_validate(current | fields)
            except ValidationError as error:
                raise RequestValidationError(
                    [{**item, "loc": ("body", *item["loc"])} for item in error.errors()]
                ) from error

            return db.execute(
                f"""
                UPDATE rooms
                SET code = %(code)s,
                    name = %(name)s,
                    capacity = %(capacity)s,
                    building = %(building)s,
                    floor = %(floor)s,
                    room_type = %(room_type)s,
                    equipment = %(equipment)s,
                    manager_unit = %(manager_unit)s,
                    description = %(description)s,
                    panorama_url = %(panorama_url)s,
                    photo_urls = %(photo_urls)s,
                    map_x = %(map_x)s,
                    map_y = %(map_y)s
                WHERE id = %(id)s
                RETURNING {ROOM_COLUMNS}
                """,
                {**updated.model_dump(), "id": room_id},
            ).fetchone()
    except UniqueViolation as error:
        raise HTTPException(409, "教室編號已存在") from error


@router.delete("/rooms/{room_id}", status_code=204)
def delete_room(
    room_id: Annotated[int, Path(gt=0, le=2**63 - 1)],
    admin: Admin,
):
    """管理員刪除教室資料。"""
    try:
        with connect() as db:
            deleted = db.execute(
                "DELETE FROM rooms WHERE id = %s RETURNING id",
                (room_id,),
            ).fetchone()
            if deleted is None:
                raise HTTPException(404, "找不到此教室")
    except ForeignKeyViolation as error:
        raise HTTPException(409, "此教室已被排課或其他紀錄參照，無法清空") from error


async def _save_uploaded_image(request: Request, target_dir: FilePath, prefix: str, url_prefix: str) -> str:
    content_type = (request.headers.get("content-type") or "").split(";", 1)[0].strip().lower()
    ext = ALLOWED_IMAGE_TYPES.get(content_type)
    if ext is None:
        raise HTTPException(415, "僅支援 JPG、PNG 或 WEBP 格式圖片")

    data = await request.body()
    if not data:
        raise HTTPException(400, "上傳檔案為空")
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "檔案大小不可超過 15 MB")

    target_dir.mkdir(parents=True, exist_ok=True)
    filename = f"{prefix}-{token_hex(10)}{ext}"
    (target_dir / filename).write_bytes(data)
    return f"{url_prefix}/{filename}"


@router.post("/rooms/upload-panorama", response_model=PanoramaUpload, status_code=201)
async def upload_panorama(request: Request, admin: Admin):
    """管理員上傳 360° 全景照片（JPG / PNG / WEBP，上限 15 MB）。"""
    url = await _save_uploaded_image(request, PANORAMA_DIR, "pano", "/static/panoramas")
    return PanoramaUpload(panorama_url=url)


@router.post("/rooms/upload-photo", response_model=PhotoUpload, status_code=201)
async def upload_photo(request: Request, admin: Admin):
    """管理員上傳一般教室照片（JPG / PNG / WEBP，單張上限 15 MB，每間最多 4 張）。"""
    url = await _save_uploaded_image(request, PHOTO_DIR, "photo", "/static/photos")
    return PhotoUpload(photo_url=url)
