from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from psycopg.errors import CheckViolation

from auth import router
from notifications import router as notifications_router
from reservations import router as reservations_router
from schedules import router as schedules_router
from semester_schedules import router as semester_schedules_router
from spaces.rooms import router as rooms_router
from student_timetable import router as student_timetable_router

app = FastAPI(title="1151 SE 學期專案")
app.include_router(router)
app.include_router(rooms_router)
app.include_router(schedules_router)
app.include_router(reservations_router)
app.include_router(notifications_router)
app.include_router(student_timetable_router)
app.include_router(semester_schedules_router)


@app.exception_handler(CheckViolation)
async def room_occupancy_error(request: Request, error: CheckViolation):
    if error.diag.constraint_name == "semester_room_occupied":
        return JSONResponse(status_code=409, content={"detail": "該教室此時段已由學期排課占用。"})
    if error.diag.constraint_name == "semester_occurrence_locked":
        return JSONResponse(status_code=409, content={"detail": "請從學期排課修改整組上課場次。"})
    raise error

STATIC_DIR = Path(__file__).with_name("static")
(STATIC_DIR / "panoramas").mkdir(parents=True, exist_ok=True)
(STATIC_DIR / "photos").mkdir(parents=True, exist_ok=True)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/spaces", response_class=FileResponse, include_in_schema=False)
def spaces():
    return FileResponse(Path(__file__).parent / "spaces" / "spaces.html", media_type="text/html")


@app.get("/spaces/spaces.css", response_class=FileResponse, include_in_schema=False)
def spaces_css():
    return FileResponse(Path(__file__).parent / "spaces" / "spaces.css", media_type="text/css")


@app.get("/spaces/spaces.js", response_class=FileResponse, include_in_schema=False)
def spaces_js():
    return FileResponse(Path(__file__).parent / "spaces" / "spaces.js", media_type="application/javascript")


@app.get("/spaces/spaces3d.js", response_class=FileResponse, include_in_schema=False)
def spaces_3d_js():
    return FileResponse(Path(__file__).parent / "spaces" / "spaces3d.js", media_type="application/javascript")


@app.get("/calendar", response_class=FileResponse, include_in_schema=False)
def calendar():
    return FileResponse(Path(__file__).with_name("calendar.html"), media_type="text/html")


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, error: RequestValidationError):
    details = [
        {"loc": item["loc"], "msg": item["msg"], "type": item["type"]}
        for item in error.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": details})


@app.get("/")
def home():
    return {"message": "FastAPI 啟動成功"}


@app.get("/ui", include_in_schema=False)
def ui_page():
    return FileResponse(STATIC_DIR / "index.html")
