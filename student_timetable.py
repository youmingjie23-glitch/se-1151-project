from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path

from auth import Account, CurrentUser
from db import connect

router = APIRouter(prefix="/student-timetable", tags=["Student timetable"])


def require_student(account: CurrentUser) -> Account:
    if account.role != "user":
        raise HTTPException(403, "此功能限學生使用")
    return account


Student = Annotated[Account, Depends(require_student)]
CourseId = Annotated[int, Path(gt=0, le=2**63 - 1)]


@router.get("")
def timetable(student: Student):
    with connect() as db:
        courses = db.execute(
            """
            SELECT c.id, c.course_code, c.section, c.title, c.raw_time_code,
                   c.raw_teachers, c.raw_classrooms, t.course_id IS NOT NULL AS selected
            FROM official_courses c
            LEFT JOIN student_timetable_courses t ON t.course_id = c.id AND t.student_id = %s
            WHERE c.academic_year = 115 AND c.semester = 1 AND c.department = '資管系'
            ORDER BY c.course_code, c.section
            """,
            (student.id,),
        ).fetchall()
    return courses


@router.put("/{course_id}", status_code=204)
def add_course(course_id: CourseId, student: Student):
    with connect() as db:
        course = db.execute(
            """
            SELECT id FROM official_courses WHERE id = %s AND academic_year = 115
              AND semester = 1 AND department = '資管系'
            """,
            (course_id,),
        ).fetchone()
        if not course:
            raise HTTPException(404, "查無官方課程")
        db.execute(
            """
            INSERT INTO student_timetable_courses (student_id, course_id) VALUES (%s, %s)
            ON CONFLICT DO NOTHING
            """,
            (student.id, course_id),
        )


@router.delete("/{course_id}", status_code=204)
def remove_course(course_id: CourseId, student: Student):
    with connect() as db:
        db.execute(
            "DELETE FROM student_timetable_courses WHERE student_id = %s AND course_id = %s",
            (student.id, course_id),
        )
