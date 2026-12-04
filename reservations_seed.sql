-- 1151 SE 期末專題｜第二模組測試資料 SQL
-- 注意：請勿直接對共用正式 Neon 資料庫執行不需要的測試帳號或假預約；
-- 本檔案僅供本地測試資料庫或團隊確認後匯入示範教室與可借用物品。

INSERT INTO rooms (code, name, capacity) VALUES
    ('CM101', '管院 CM101 研討室', 40),
    ('CM202', '管院 CM202 個案教室', 60),
    ('CM305', '管院 CM305 會議室', 20)
ON CONFLICT (code) DO NOTHING;

INSERT INTO items (name, total_quantity, is_active) VALUES
    ('無線麥克風組', 6, true),
    ('投影機遙控器', 4, true),
    ('HDMI 轉接線', 8, true),
    ('延長線', 5, true),
    ('白板筆與板擦組', 10, true),
    ('舊型 VGA 轉接頭（停用示範）', 2, false)
ON CONFLICT (name) DO NOTHING;
