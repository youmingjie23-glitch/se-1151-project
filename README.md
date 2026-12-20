# 暨大管院空間管理系統（1151 SE）

整合空間查詢、預約借用、課程排課，三個模組共用 FastAPI、PostgreSQL、帳號、教室資料及登入狀態。

- 正式展示站：https://se-1151-preview-xi.vercel.app/spaces
- GitHub：https://github.com/youmingjie23-glitch/se-1151-project
- 本機評閱入口：http://127.0.0.1:8000/spaces

## 模組與角色操作

| 入口 | 操作 |
| --- | --- |
| `/spaces` | 訪客可搜尋、瀏覽 2D/3D 平面圖、教室詳情、一般照片及 260 的 360° 測試圖。從詳情點「借用」可帶入教室。管理員可管理教室。 |
| `/ui` | 學生、教師登入後可選教室、日期、起訖節次，必借鑰匙自動帶入，加借物品可多選，送出後查看個人借用紀錄。管理員可審核、登記領用及歸還、管理庫存及查看異動。 |
| `/calendar` | 登入者可看週曆。學生可搜尋官方課程及建立自己的課表；教師可管理個人排課並建立 16 週學期排課；管理員可新增、調整、指派和刪除排課、查看衝突及拖放改期。 |

頁首提供共用登入、註冊、登出、繁中／English、深淺色及通知。新註冊帳號選學生或教師，待管理員核准後才可登入；教師權限需經管理員核准。已登入者在同一分頁切換模組會保留登入狀態。API 說明在 `/docs`。

## 安裝與啟動（Python 3.10+，建議 3.12）

以下命令在 repo 根目錄執行。Windows PowerShell 範例：

```powershell
git clone https://github.com/youmingjie23-glitch/se-1151-project.git
cd se-1151-project
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt "python-dotenv[cli]" pytest
```

助教將 Moodle 私密附件中的評閱 `.env` 放到 repo 根目錄（與 `db.py` 同層）。使用自行建立的 PostgreSQL 時，可複製 `.env.example` 成 `.env`，填入自己的連線資訊。程式讀取環境變數 `DATABASE_URL`，以下透過 python-dotenv 載入檔案。

本次 Moodle 附件對應獨立 Neon 評閱庫 se1151_review，已初始化並準備 24 間教室（含 213、260）、24 把固定鑰匙、6 種加借物品及 33 筆官方課程，以及已核准的管理員、教師、學生帳號。可直接啟動，使用私密繳交說明提供的三種帳號登入：

```powershell
python -m dotenv run -- python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

開啟 http://127.0.0.1:8000/spaces 、 http://127.0.0.1:8000/ui 或 http://127.0.0.1:8000/calendar 。停止服務用 Ctrl+C。測試用 `python -m pytest -q`。

## 空資料庫初始化與遷移

請使用專用測試資料庫。以下依序執行，每支 SQL 在獨立交易中提交，任一步失敗即停止。需有 PostgreSQL 的建表及建立 btree_gist extension 權限。

```powershell
python -m dotenv run -- python -m db init
python -m dotenv run -- python -c "from pathlib import Path; from db import connect; files=('reservations_schema.sql','notifications_schema.sql','student_timetable.sql','semester_schedules.sql','production_room_keys.sql'); print('Applying:', files); db=connect(); db.autocommit=False; [ (db.execute(Path(f).read_text(encoding='utf-8')), db.commit()) for f in files ]; db.close()"
```

| 檔案 | 說明 |
| --- | --- |
| schema.sql | 由 db init 載入，建立及更新帳號、教室、session、官方課程、單次排課 |
| reservations_schema.sql | 借用、庫存及教室必借品 |
| notifications_schema.sql | 通知、借還提醒（依賴借用表） |
| student_timetable.sql | 學生私人課表，依賴官方課程 |
| semester_schedules.sql | 學期排課與借用占用檢查，依賴借用表 |
| production_room_keys.sql | 最新固定鑰匙規則，教室自動配置 1 把專用鑰匙 |
| preview_room_keys.sql | 舊 Preview 遷移，歷史版本，略過；不要覆蓋最新版鑰匙函式 |
| reservations_seed.sql | 選擇性測試教室與物品 |
| demo_parity_seed.sql | 選擇性示範物品及 260 全景設定（需已有 260 教室） |

獨立空庫如需示範種子：

```powershell
python -m dotenv run -- python -c "from pathlib import Path; from db import connect; db=connect(); db.execute(Path('reservations_seed.sql').read_text(encoding='utf-8')); db.commit(); db.close()"
python -m dotenv run -- python -c "from pathlib import Path; from db import connect; db=connect(); db.execute(Path('demo_parity_seed.sql').read_text(encoding='utf-8')); db.commit(); db.close()"
python -m dotenv run -- python -m db create-admin admin
```

管理員密碼由終端機互動輸入。學生與教師可透過頁首註冊，再由管理員審核。

平面圖 `spaces/floor_maps.json`、校方一般照片索引 `static/school-room-photos.json`、同站照片素材與 260 的示範全景圖已納入 repo。空庫如需新增其他教室，透過管理員介面建檔；可用自有的教室照片目錄 `python -m dotenv run -- python -m spaces.import_rooms <照片資料夾> --dry-run` 預覽，確認後移除 --dry-run 匯入。原版官方課程 XML 未納入 GitHub，`import_ncnu_courses.py` 需要另備暨大 115-1 XML，且只允許本機 localhost/127.0.0.1 的 se1151 資料庫；此空庫 XML 匯入流程本次尚未驗證。本次評閱庫的 33 筆資料由既有獨立 Preview 的官方課程表複製，無需再匯入。

通知在成功操作後產生。若需離線借還提醒，另設定每分鐘工作程序執行 `python -m dotenv run -- python -m notifications`（每次檢查），或在評閱資料庫定時執行 `SELECT send_reservation_reminders();`。Neon 函式版本使用 reminder-worker，需設定 DATABASE_URL、REMINDER_DATABASE_NAME 與私密 REMINDER_TRIGGER_KEY；現有 worker 僅允許 neondb 或 se1151_preview，評閱本機請使用 Python 檢查方式。時間均以臺灣時間解讀。

## 組員分工

| 學號 | 姓名 | GitHub Username | 實際分工 |
| --- | --- | --- | --- |
| 113213020 | 陳孝齊 | youmingjie23-glitch | 課程排課、共用登入與資料庫、補齊功能、跨模組整合、測試與部署 |
| 113213025 | 陳宥孝 | anguscow0508 | 預約借用模組開發、協助專案收尾 |
| 112213022 | 王子豪 | Lenz0501 | 空間查詢模組的初期開發 |

完整評閱連線與測試帳號透過 Moodle 私密附件提供。請勿將 .env 或帳密提交至 GitHub。
