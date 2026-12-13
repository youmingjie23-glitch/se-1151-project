"""Batch-import classroom photos and 360 panoramas from a folder into PostgreSQL.

Expected filename patterns (case-insensitive, supports .jpg / .jpeg / .png / .webp):
- Regular photos (max 4 per room, sorted by index):
    <code>-0.jpg, <code>-1.png, <code>-2.webp, <code>-3.jpg
- 360 panorama photo:
    <code>-panoramic.jpg  (also accepts -panorama / -360)

Example:
    uv run --env-file .env python -m spaces.import_rooms "D:/room-photos"
    uv run --env-file .env python -m spaces.import_rooms "D:/room-photos" --dry-run
"""

from __future__ import annotations

import argparse
from collections import defaultdict
from pathlib import Path
import re
import shutil

from db import connect
from spaces.rooms import (
    MAX_PHOTOS_PER_ROOM,
    PANORAMA_DIR,
    PHOTO_DIR,
    load_floor_maps,
)

SUPPORTED_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
PANO_SUFFIXES = {"panoramic", "panorama", "360"}


def parse_image_filename(
    stem: str,
    known_codes: dict[str, str],
) -> tuple[str, str, int | None] | None:
    """Parse `<code >-panoramic` or `<code >-<index>` against known fixed room codes.

    Returns `(canonical_code, kind, order_index)` where `kind` is `'pano'` or `'photo'`,
    or `None` if the filename does not match any known room in floor_maps.json.
    """
    match = re.match(r"^(.+)-([A-Za-z0-9]+)$", stem.strip())
    if not match:
        return None

    raw_code, suffix = match.group(1).strip(), match.group(2).strip().lower()
    canonical = known_codes.get(raw_code.lower()) or known_codes.get(
        raw_code.removeprefix("管").lower()
    )
    if canonical is None:
        return None

    if suffix in PANO_SUFFIXES:
        return canonical, "pano", None
    if suffix.isdigit():
        return canonical, "photo", int(suffix)
    return None


def scan_folder(
    source_dir: Path,
    slots_by_code: dict[str, tuple[str, dict]],
) -> tuple[dict[str, dict], list[Path]]:
    known_codes = {code.lower(): code for code in slots_by_code}
    grouped: dict[str, dict] = defaultdict(lambda: {"photos": [], "pano": None})
    skipped: list[Path] = []

    for path in sorted(source_dir.rglob("*")):
        if not path.is_file():
            continue
        if path.suffix.lower() not in SUPPORTED_EXTS:
            continue

        parsed = parse_image_filename(path.stem, known_codes)
        if parsed is None:
            skipped.append(path)
            continue

        code, kind, index = parsed
        if kind == "pano":
            grouped[code]["pano"] = path
        else:
            grouped[code]["photos"].append((index, path))

    # Sort regular photos by numeric suffix and cap at MAX_PHOTOS_PER_ROOM
    for code, entry in grouped.items():
        entry["photos"].sort(key=lambda item: (item[0], item[1].name.lower()))
        if len(entry["photos"]) > MAX_PHOTOS_PER_ROOM:
            extra = [p for _, p in entry["photos"][MAX_PHOTOS_PER_ROOM:]]
            print(
                f"[警告] {code} 有 {len(entry['photos'])} 張一般照片，"
                f"超過上限 {MAX_PHOTOS_PER_ROOM} 張，略過：{', '.join(p.name for p in extra)}"
            )
            entry["photos"] = entry["photos"][:MAX_PHOTOS_PER_ROOM]

    return dict(sorted(grouped.items())), skipped


def copy_room_media(code: str, entry: dict) -> tuple[str | None, list[str]]:
    PANORAMA_DIR.mkdir(parents=True, exist_ok=True)
    PHOTO_DIR.mkdir(parents=True, exist_ok=True)

    safe_code = re.sub(r"[^\w.\-·]+", "_", code)
    pano_url: str | None = None
    photo_urls: list[str] = []

    pano_src: Path | None = entry["pano"]
    if pano_src is not None:
        ext = pano_src.suffix.lower()
        dest_name = f"{safe_code}-panoramic{ext}"
        dest = PANORAMA_DIR / dest_name
        if pano_src.resolve() != dest.resolve():
            shutil.copy2(pano_src, dest)
        pano_url = f"/static/panoramas/{dest_name}"

    for idx, src in entry["photos"]:
        ext = src.suffix.lower()
        dest_name = f"{safe_code}-{idx}{ext}"
        dest = PHOTO_DIR / dest_name
        if src.resolve() != dest.resolve():
            shutil.copy2(src, dest)
        photo_urls.append(f"/static/photos/{dest_name}")

    return pano_url, photo_urls


def upsert_rooms(
    grouped: dict[str, dict],
    slots_by_code: dict[str, tuple[str, dict]],
) -> tuple[int, int]:
    inserted = 0
    updated = 0

    sql = """
        INSERT INTO rooms (
            code, name, building, floor, room_type,
            manager_unit, panorama_url, photo_urls, map_x, map_y
        ) VALUES (
            %(code)s, %(name)s, '管理學院', %(floor)s, %(room_type)s,
            '管理學院辦公室', %(panorama_url)s, %(photo_urls)s, %(map_x)s, %(map_y)s
        )
        ON CONFLICT (code) DO UPDATE SET
            panorama_url = COALESCE(EXCLUDED.panorama_url, rooms.panorama_url),
            photo_urls = CASE
                WHEN cardinality(EXCLUDED.photo_urls) > 0 THEN EXCLUDED.photo_urls
                ELSE rooms.photo_urls
            END
        RETURNING (xmax = 0) AS was_inserted
    """

    with connect() as db, db.cursor() as cur:
        for code, entry in grouped.items():
            floor_name, slot = slots_by_code[code]
            pano_url, photo_urls = copy_room_media(code, entry)
            row = cur.execute(
                sql,
                {
                    "code": code,
                    "name": f"{code} {slot['label']}",
                    "floor": floor_name,
                    "room_type": slot["default_type"],
                    "panorama_url": pano_url,
                    "photo_urls": photo_urls,
                    "map_x": round(slot["x"] + slot["w"] / 2, 2),
                    "map_y": round(slot["y"] + slot["h"] / 2, 2),
                },
            ).fetchone()
            if row["was_inserted"]:
                inserted += 1
            else:
                updated += 1

    return inserted, updated


def main() -> None:
    parser = argparse.ArgumentParser(
        description="掃描資料夾中的教室照片（<code>-0, <code>-1...、<code>-panoramic）並批次匯入資料庫。"
    )
    parser.add_argument("folder", type=Path, help="存放教室圖片的資料夾路徑（支援子資料夾）")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="只預覽掃描與對應結果，不複製檔案也不寫入資料庫",
    )
    args = parser.parse_args()

    if not args.folder.exists() or not args.folder.is_dir():
        parser.exit(1, f"找不到資料夾：{args.folder}\n")

    _, slots_by_code = load_floor_maps()
    grouped, skipped = scan_folder(args.folder, slots_by_code)

    if not grouped:
        print("資料夾內沒有找到符合命名規則且屬於管院平面圖的圖片。")
    else:
        print(f"掃描完成，共對應到 {len(grouped)} 間教室：")
        for code, entry in grouped.items():
            floor_name, slot = slots_by_code[code]
            photo_names = [p.name for _, p in entry["photos"]]
            pano_name = entry["pano"].name if entry["pano"] else "無"
            print(
                f"  - [{floor_name}] {code} {slot['label']}｜"
                f"一般照片 ({len(photo_names)}): {', '.join(photo_names) or '無'}｜"
                f"360°: {pano_name}"
            )

    if skipped:
        print(f"\n略過 {len(skipped)} 個不符合規則或非固定空間編號的圖片檔：")
        for p in skipped:
            print(f"  - {p.relative_to(args.folder)}")

    if args.dry_run or not grouped:
        if args.dry_run:
            print("\n（--dry-run 預覽模式：未複製檔案，也未寫入資料庫）")
        return

    inserted, updated = upsert_rooms(grouped, slots_by_code)
    print(f"\n匯入完成！新增 {inserted} 間、更新 {updated} 間教室資料（圖片已複製至 static/）。")


if __name__ == "__main__":
    main()
