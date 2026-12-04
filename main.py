from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from auth import router
from reservations import router as reservations_router

STATIC_DIR = Path(__file__).with_name("static")

app = FastAPI(title="1151 SE 學期專案")
app.include_router(router)
app.include_router(reservations_router)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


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
