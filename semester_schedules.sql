CREATE TABLE IF NOT EXISTS semester_schedules (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    term text NOT NULL,
    opening_monday date NOT NULL,
    weekday smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
    teacher_id bigint NOT NULL REFERENCES users(id)
);

ALTER TABLE course_schedules ADD COLUMN IF NOT EXISTS semester_series_id bigint
    REFERENCES semester_schedules(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS semester_schedule_occurrence
    ON course_schedules(semester_series_id, class_date);
CREATE INDEX IF NOT EXISTS course_schedule_room_time
    ON course_schedules(preferred_room_id, class_date, start_time);

CREATE OR REPLACE FUNCTION guard_semester_room_use() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status NOT IN ('pending', 'approved') THEN RETURN NEW; END IF;
    PERFORM id FROM rooms WHERE id = NEW.room_id FOR UPDATE;
    IF EXISTS (
        SELECT 1 FROM course_schedules
        WHERE semester_series_id IS NOT NULL AND preferred_room_id = NEW.room_id
          AND class_date = NEW.reservation_date AND start_time < NEW.end_time AND end_time > NEW.start_time
    ) THEN
        RAISE check_violation USING CONSTRAINT = 'semester_room_occupied';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS semester_room_reservations ON reservations;
CREATE TRIGGER semester_room_reservations
BEFORE INSERT OR UPDATE OF room_id, reservation_date, start_time, end_time, status ON reservations
FOR EACH ROW EXECUTE FUNCTION guard_semester_room_use();

CREATE OR REPLACE FUNCTION guard_semester_occurrences() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF current_setting('se1151.semester_edit', true) = 'yes' THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
    END IF;
    IF TG_OP <> 'INSERT' AND OLD.semester_series_id IS NOT NULL THEN
        RAISE check_violation USING CONSTRAINT = 'semester_occurrence_locked';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF NEW.preferred_room_id IS NOT NULL THEN
        PERFORM id FROM rooms WHERE id = NEW.preferred_room_id FOR UPDATE;
        IF EXISTS (
            SELECT 1 FROM course_schedules c
            WHERE c.semester_series_id IS NOT NULL AND c.preferred_room_id = NEW.preferred_room_id
              AND c.class_date = NEW.class_date AND c.start_time < NEW.end_time AND c.end_time > NEW.start_time
        ) THEN
            RAISE check_violation USING CONSTRAINT = 'semester_room_occupied';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS semester_room_occurrences ON course_schedules;
CREATE TRIGGER semester_room_occurrences BEFORE INSERT OR UPDATE OR DELETE ON course_schedules
FOR EACH ROW EXECUTE FUNCTION guard_semester_occurrences();
