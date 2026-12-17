CREATE TABLE IF NOT EXISTS notifications (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind text NOT NULL,
    subject_id bigint NOT NULL,
    event_key text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz,
    UNIQUE (user_id, kind, subject_id, event_key)
);

CREATE INDEX IF NOT EXISTS notifications_inbox_idx ON notifications (user_id, id DESC);
CREATE INDEX IF NOT EXISTS notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS reservation_request_keys (
    user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    request_key uuid NOT NULL,
    reservation_id bigint NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, request_key)
);

CREATE OR REPLACE FUNCTION notify_account_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status = 'pending' THEN
            INSERT INTO notifications (user_id, kind, subject_id, event_key, payload)
            SELECT id, 'registration', NEW.id, '', jsonb_build_object('username', NEW.username)
            FROM users WHERE role = 'admin' AND status = 'approved'
            ON CONFLICT DO NOTHING;
        END IF;
    ELSIF OLD.status = 'pending' AND NEW.status = 'approved' THEN
        INSERT INTO notifications (user_id, kind, subject_id, event_key, payload)
        VALUES (NEW.id, 'account_approved', NEW.id, '', '{}')
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notify_accounts ON users;
CREATE TRIGGER notify_accounts AFTER INSERT OR UPDATE OF status ON users
FOR EACH ROW EXECUTE FUNCTION notify_account_change();

CREATE OR REPLACE FUNCTION reservation_notice_payload(booking reservations)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'room', r.name, 'code', r.code, 'name_en', to_jsonb(r)->>'official_name_en',
        'date', booking.reservation_date, 'start', booking.start_time, 'end', booking.end_time,
        'items', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('name', i.name, 'id', i.id, 'quantity', ri.quantity) ORDER BY i.id)
            FROM reservation_items ri JOIN items i ON i.id = ri.item_id
            WHERE ri.reservation_id = booking.id
        ), '[]'::jsonb)
    ) FROM rooms r WHERE r.id = booking.room_id;
$$;

CREATE OR REPLACE FUNCTION notify_reservation_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status = 'pending' THEN
            INSERT INTO notifications (user_id, kind, subject_id, event_key, payload)
            SELECT id, 'reservation_requested', NEW.id, '', reservation_notice_payload(NEW)
            FROM users WHERE role = 'admin' AND status = 'approved'
            ON CONFLICT DO NOTHING;
        END IF;
    ELSIF OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected') THEN
        INSERT INTO notifications (user_id, kind, subject_id, event_key, payload)
        VALUES (NEW.user_id, 'reservation_' || NEW.status, NEW.id, '',
                reservation_notice_payload(NEW) || jsonb_build_object('comment', NEW.review_comment))
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notify_reservations ON reservations;
CREATE TRIGGER notify_reservations AFTER INSERT OR UPDATE OF status ON reservations
FOR EACH ROW EXECUTE FUNCTION notify_reservation_change();

CREATE OR REPLACE FUNCTION notify_schedule_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF current_setting('se1151.admin_schedule_edit', true) = 'yes' AND OLD IS DISTINCT FROM NEW THEN
        INSERT INTO notifications (user_id, kind, subject_id, event_key, payload)
        VALUES (NEW.teacher_id, 'schedule_changed', NEW.id, pg_current_xact_id()::text,
               jsonb_build_object('title', NEW.title, 'date', NEW.class_date, 'start', NEW.start_time, 'end', NEW.end_time))
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notify_schedule_edits ON course_schedules;
CREATE TRIGGER notify_schedule_edits AFTER UPDATE ON course_schedules
FOR EACH ROW EXECUTE FUNCTION notify_schedule_change();

CREATE OR REPLACE FUNCTION send_reservation_reminders(check_at timestamptz DEFAULT now())
RETURNS integer LANGUAGE sql AS $$
    WITH due AS MATERIALIZED (
        SELECT b,
               CASE WHEN b.checked_out_at IS NULL THEN 'pickup_reminder' ELSE 'return_reminder' END AS kind
        FROM reservations b
        WHERE b.status = 'approved' AND b.returned_at IS NULL
          AND b.reservation_date BETWEEN (check_at AT TIME ZONE 'Asia/Taipei')::date
                                    AND ((check_at AT TIME ZONE 'Asia/Taipei') + interval '30 minutes')::date
          AND (check_at AT TIME ZONE 'Asia/Taipei') >= b.reservation_date
                + CASE WHEN b.checked_out_at IS NULL THEN b.start_time ELSE b.end_time END - interval '30 minutes'
          AND (check_at AT TIME ZONE 'Asia/Taipei') < b.reservation_date
                + CASE WHEN b.checked_out_at IS NULL THEN b.start_time ELSE b.end_time END
        FOR UPDATE OF b SKIP LOCKED
    ), inserted AS (
        INSERT INTO notifications (user_id, kind, subject_id, event_key, payload, created_at)
        SELECT (b).user_id, kind, (b).id, '', reservation_notice_payload(b), check_at
        FROM due
        ON CONFLICT DO NOTHING
        RETURNING 1
    )
    SELECT count(*)::integer FROM inserted;
$$;
