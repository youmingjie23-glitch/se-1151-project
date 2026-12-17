-- 1151 SE 期末專題｜第二模組（空間／物品預約借用系統）資料庫結構
-- 注意：請在已執行 schema.sql（users、rooms、auth_sessions）的 PostgreSQL / Neon 資料庫中執行本檔案。

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS items (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name varchar(100) NOT NULL UNIQUE,
    total_quantity integer NOT NULL CHECK (total_quantity >= 0),
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reservations (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users (id),
    room_id bigint NOT NULL REFERENCES rooms (id),
    reservation_date date NOT NULL,
    start_time time NOT NULL,
    end_time time NOT NULL,
    purpose text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    review_comment text,
    reviewed_by bigint REFERENCES users (id),
    reviewed_at timestamptz,
    checked_out_at timestamptz,
    checked_out_by bigint REFERENCES users (id),
    returned_at timestamptz,
    returned_by bigint REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT reservations_time_order_chk CHECK (start_time < end_time),
    CONSTRAINT reservations_review_state_chk CHECK (
        (status = 'pending' AND reviewed_at IS NULL AND reviewed_by IS NULL)
        OR (status IN ('approved', 'rejected') AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL)
    ),
    CONSTRAINT reservations_checkout_state_chk CHECK (
        (checked_out_at IS NULL AND checked_out_by IS NULL)
        OR (checked_out_at IS NOT NULL AND checked_out_by IS NOT NULL AND status = 'approved')
    ),
    CONSTRAINT reservations_return_state_chk CHECK (
        (returned_at IS NULL AND returned_by IS NULL)
        OR (
            returned_at IS NOT NULL
            AND returned_by IS NOT NULL
            AND checked_out_at IS NOT NULL
            AND returned_at >= checked_out_at
        )
    )
);

-- 資料庫層級防呆：同一教室於已核准狀態下不可有重疊時段（[start, end) 半開區間允許相鄰時段）
ALTER TABLE reservations
    DROP CONSTRAINT IF EXISTS reservations_no_room_overlap;

ALTER TABLE reservations
    ADD CONSTRAINT reservations_no_room_overlap
    EXCLUDE USING gist (
        room_id WITH =,
        tsrange(reservation_date + start_time, reservation_date + end_time, '[)') WITH &&
    )
    WHERE (status = 'approved');

CREATE TABLE IF NOT EXISTS reservation_items (
    reservation_id bigint NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
    item_id bigint NOT NULL REFERENCES items (id),
    quantity integer NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (reservation_id, item_id)
);

CREATE INDEX IF NOT EXISTS reservations_weekly_room_idx
    ON reservations (room_id, reservation_date, status, start_time, end_time);

CREATE INDEX IF NOT EXISTS reservations_user_created_idx
    ON reservations (user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS reservations_status_date_idx
    ON reservations (status, reservation_date, start_time);

CREATE INDEX IF NOT EXISTS reservation_items_item_idx
    ON reservation_items (item_id);
ALTER TABLE items ADD COLUMN IF NOT EXISTS dedicated_room_id bigint REFERENCES rooms (id);
ALTER TABLE items ADD COLUMN IF NOT EXISTS is_room_key boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS room_required_items (
    room_id bigint NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
    item_id bigint PRIMARY KEY REFERENCES items (id),
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100000)
);

CREATE INDEX IF NOT EXISTS room_required_items_room_idx ON room_required_items (room_id);

CREATE TABLE IF NOT EXISTS item_stock_changes (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_id bigint NOT NULL REFERENCES items (id),
    changed_by bigint NOT NULL REFERENCES users (id),
    changed_at timestamptz NOT NULL DEFAULT now(),
    previous_quantity integer NOT NULL CHECK (previous_quantity >= 0),
    new_quantity integer NOT NULL CHECK (new_quantity >= 0),
    delta integer GENERATED ALWAYS AS (new_quantity - previous_quantity) STORED,
    reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500)
);

CREATE INDEX IF NOT EXISTS item_stock_changes_item_idx ON item_stock_changes (item_id, id DESC);