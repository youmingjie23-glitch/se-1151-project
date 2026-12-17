from datetime import date, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path
from pydantic import Field

from auth import Account
from db import connect
from schedules import RecordId, ScheduleCreate, require_teacher

router = APIRouter(prefix="/semester-schedules", tags=["Semester schedules"])
Teacher = Annotated[Account, Depends(require_teacher)]
SeriesId = Annotated[int, Path(gt=0, le=2**63 - 1)]
TERM_START = date(2026, 9, 7)
WEEKS = 16


class SemesterSchedule(ScheduleCreate):
    term: Literal["115-1"]
    weekday: Annotated[int, Field(ge=1, le=7)]
    preferred_room_id: RecordId
    # The inherited range validation applies; the client supplies no class date.
    class_date: date = TERM_START

    def dates(self):
        first = TERM_START + timedelta(days=self.weekday - 1)
        return [first + timedelta(weeks=i) for i in range(WEEKS)]


def find_series(db, series_id, teacher_id):
    row = db.execute("SELECT * FROM semester_schedules WHERE id=%s AND teacher_id=%s FOR UPDATE",
                     (series_id, teacher_id)).fetchone()
    if not row:
        raise HTTPException(404, "找不到學期排課")
    return row


def check_conflicts(db, course, series_id):
    rows = db.execute(
        """
        SELECT d.day, d.week, 'schedule' AS source
        FROM unnest(%(dates)s::date[]) WITH ORDINALITY d(day,week)
        JOIN course_schedules c ON c.class_date=d.day AND c.preferred_room_id=%(room)s
        WHERE c.start_time < %(end)s AND c.end_time > %(start)s
          AND (%(series)s::bigint IS NULL OR c.semester_series_id IS DISTINCT FROM %(series)s)
        UNION
        SELECT d.day, d.week, 'reservation'
        FROM unnest(%(dates)s::date[]) WITH ORDINALITY d(day,week)
        JOIN reservations r ON r.reservation_date=d.day AND r.room_id=%(room)s
        WHERE r.status='approved' AND r.start_time < %(end)s AND r.end_time > %(start)s
        ORDER BY week, source
        """, {"dates": course.dates(), "room": course.preferred_room_id, "series": series_id,
              "start": course.start_time, "end": course.end_time},
    ).fetchall()
    if rows:
        raise HTTPException(409, detail={"conflicts": [
            {"week": row["week"], "date": row["day"].isoformat(), "source": row["source"]} for row in rows
        ]})


@router.get("")
def list_series(teacher: Teacher):
    with connect() as db:
        return db.execute(
            """
            SELECT s.id, s.term, s.weekday, s.opening_monday, c.title, c.official_course_id,
                   c.preferred_room_id, c.start_time, c.end_time, r.code AS room_code, r.name AS room_name
            FROM semester_schedules s
            JOIN LATERAL (
                SELECT title, official_course_id, preferred_room_id, start_time, end_time
                FROM course_schedules WHERE semester_series_id=s.id ORDER BY class_date LIMIT 1
            ) c ON true
            JOIN rooms r ON r.id=c.preferred_room_id
            WHERE s.teacher_id=%s ORDER BY s.id DESC
            """, (teacher.id,),
        ).fetchall()


@router.post("/check", status_code=204)
def check_series(course: SemesterSchedule, teacher: Teacher, series_id: int | None = None):
    with connect() as db:
        if series_id is not None:
            find_series(db, series_id, teacher.id)
        check_conflicts(db, course, series_id)


def save_series(course, teacher, series_id=None):
    with connect() as db:
        if series_id is not None:
            find_series(db, series_id, teacher.id)
        if not db.execute("SELECT id FROM rooms WHERE id=%s FOR UPDATE", (course.preferred_room_id,)).fetchone():
            raise HTTPException(404, "找不到教室")
        if course.official_course_id is not None and not db.execute(
            "SELECT id FROM official_courses WHERE id=%s AND academic_year=115 AND semester=1",
            (course.official_course_id,),
        ).fetchone():
            raise HTTPException(404, "找不到本學期官方課程")
        check_conflicts(db, course, series_id)
        db.execute("SELECT set_config('se1151.semester_edit', 'yes', true)")
        if series_id is None:
            series_id = db.execute(
                "INSERT INTO semester_schedules(term,opening_monday,weekday,teacher_id) VALUES(%s,%s,%s,%s) RETURNING id",
                (course.term, TERM_START, course.weekday, teacher.id),
            ).fetchone()["id"]
            db.execute(
                """
                INSERT INTO course_schedules (semester_series_id, title, official_course_id, teacher_id,
                    preferred_room_id, start_time, end_time, class_date)
                SELECT %s,%s,%s,%s,%s,%s,%s,d FROM unnest(%s::date[]) d
                """, (series_id, course.title, course.official_course_id, teacher.id,
                      course.preferred_room_id, course.start_time, course.end_time, course.dates()),
            )
        else:
            db.execute("UPDATE semester_schedules SET weekday=%s WHERE id=%s", (course.weekday, series_id))
            db.execute(
                """
                WITH occurrences AS (
                    SELECT id, row_number() OVER (ORDER BY class_date) AS week
                    FROM course_schedules WHERE semester_series_id=%s
                )
                UPDATE course_schedules c SET title=%s, official_course_id=%s, preferred_room_id=%s,
                    start_time=%s, end_time=%s, class_date=d.day
                FROM occurrences o JOIN unnest(%s::date[]) WITH ORDINALITY d(day,week) USING (week)
                WHERE c.id=o.id
                """, (series_id, course.title, course.official_course_id, course.preferred_room_id,
                      course.start_time, course.end_time, course.dates()),
            )
    return {"id": series_id, "dates": course.dates()}


@router.post("", status_code=201)
def create_series(course: SemesterSchedule, teacher: Teacher):
    return save_series(course, teacher)


@router.put("/{series_id}")
def update_series(series_id: SeriesId, course: SemesterSchedule, teacher: Teacher):
    return save_series(course, teacher, series_id)


@router.delete("/{series_id}", status_code=204)
def delete_series(series_id: SeriesId, teacher: Teacher):
    with connect() as db:
        find_series(db, series_id, teacher.id)
        db.execute("SELECT set_config('se1151.semester_edit', 'yes', true)")
        db.execute("DELETE FROM semester_schedules WHERE id=%s", (series_id,))
