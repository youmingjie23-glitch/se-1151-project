-- Explicitly labeled demonstration stock. Reapplying preserves any adjusted quantities.
INSERT INTO items (name, total_quantity)
VALUES ('筆電（示範庫存）', 4), ('麥克風（示範庫存）', 4),
       ('冷氣遙控器（示範庫存）', 4), ('白板筆（示範庫存）', 10),
       ('板擦（示範庫存）', 5)
ON CONFLICT (name) DO NOTHING;

UPDATE rooms
SET panorama_url = '/static/panoramas/qa-260-360-test.png'
WHERE code = '260' AND NULLIF(btrim(panorama_url), '') IS NULL;
