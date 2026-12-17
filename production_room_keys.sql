-- Fixed keys for every room exposed by the shared borrowing catalogue.
LOCK TABLE rooms IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE items ADD COLUMN IF NOT EXISTS is_room_key boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS items_one_fixed_key_per_room
    ON items(dedicated_room_id) WHERE is_room_key;
CREATE OR REPLACE FUNCTION provision_room_key(room_key_id bigint, room_code text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    key_id bigint;
    key_name text := room_code || ' 教室鑰匙';
BEGIN
    SELECT id INTO key_id FROM items
      WHERE dedicated_room_id = room_key_id AND (is_room_key OR name = key_name)
      ORDER BY is_room_key DESC LIMIT 1;
    IF key_id IS NULL THEN
        INSERT INTO items (name, total_quantity, dedicated_room_id, is_room_key)
        VALUES (key_name, 1, room_key_id, true)
        RETURNING id INTO key_id;
    ELSE
        UPDATE items SET total_quantity = 1, is_active = true, is_room_key = true
        WHERE id = key_id AND (total_quantity <> 1 OR NOT is_active OR NOT is_room_key);
    END IF;
    INSERT INTO room_required_items (room_id, item_id, quantity)
    VALUES (room_key_id, key_id, 1)
    ON CONFLICT (item_id) DO UPDATE SET quantity = 1
      WHERE room_required_items.room_id = EXCLUDED.room_id
        AND room_required_items.quantity <> 1;
    IF NOT EXISTS (
        SELECT 1 FROM room_required_items
        WHERE room_id = room_key_id AND item_id = key_id
    ) THEN
        RAISE EXCEPTION 'Key for room % is already assigned elsewhere', room_code;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION provision_new_room_key()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM provision_room_key(NEW.id, NEW.code);
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION retire_deleted_room_keys()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE items
    SET dedicated_room_id = NULL, is_active = false, is_room_key = false,
        name = left(name, 72) || ' [retired #' || id || ']'
    WHERE dedicated_room_id = OLD.id;
    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS provision_room_key_on_insert ON rooms;
CREATE TRIGGER provision_room_key_on_insert AFTER INSERT ON rooms
FOR EACH ROW EXECUTE FUNCTION provision_new_room_key();

DROP TRIGGER IF EXISTS retire_room_keys_on_delete ON rooms;
CREATE TRIGGER retire_room_keys_on_delete BEFORE DELETE ON rooms
FOR EACH ROW EXECUTE FUNCTION retire_deleted_room_keys();

SELECT provision_room_key(id, code) FROM rooms ORDER BY id;
