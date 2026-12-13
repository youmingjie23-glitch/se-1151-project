CREATE TABLE IF NOT EXISTS users (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username varchar(50) NOT NULL UNIQUE,
    password_hash text NOT NULL,
    role text NOT NULL DEFAULT 'user' CONSTRAINT users_role_check CHECK (role IN ('user', 'teacher', 'admin')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at timestamptz NOT NULL DEFAULT now(),
    reviewed_at timestamptz,
    reviewed_by bigint REFERENCES users (id)
);

-- Existing accounts keep their role and have no recorded application role.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS requested_role text
    CHECK (requested_role IN ('student', 'teacher'));

-- Replace the original users_role_check on previously initialized databases.
ALTER TABLE users
    DROP CONSTRAINT IF EXISTS users_role_check,
    ADD CONSTRAINT users_role_check CHECK (role IN ('user', 'teacher', 'admin'));

CREATE TABLE IF NOT EXISTS rooms (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code varchar(50) NOT NULL UNIQUE,
    name varchar(100) NOT NULL,
    capacity integer CHECK (capacity > 0),
    building varchar(50) NOT NULL DEFAULT '管理學院',
    floor varchar(10) NOT NULL DEFAULT '2F',
    room_type varchar(50) NOT NULL DEFAULT '一般教室',
    equipment text NOT NULL DEFAULT '',
    manager_unit varchar(100) NOT NULL DEFAULT '管理學院辦公室',
    description text NOT NULL DEFAULT '',
    panorama_url text,
    photo_urls text[] NOT NULL DEFAULT '{}'::text[],
    map_x double precision CHECK (map_x IS NULL OR (map_x >= 0 AND map_x <= 100)),
    map_y double precision CHECK (map_y IS NULL OR (map_y >= 0 AND map_y <= 100))
);

-- Extend rooms on previously initialized databases without touching existing data.
ALTER TABLE rooms
    ADD COLUMN IF NOT EXISTS building varchar(50) NOT NULL DEFAULT '管理學院',
    ADD COLUMN IF NOT EXISTS floor varchar(10) NOT NULL DEFAULT '2F',
    ADD COLUMN IF NOT EXISTS room_type varchar(50) NOT NULL DEFAULT '一般教室',
    ADD COLUMN IF NOT EXISTS equipment text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS manager_unit varchar(100) NOT NULL DEFAULT '管理學院辦公室',
    ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS panorama_url text,
    ADD COLUMN IF NOT EXISTS photo_urls text[] NOT NULL DEFAULT '{}'::text[],
    ADD COLUMN IF NOT EXISTS map_x double precision,
    ADD COLUMN IF NOT EXISTS map_y double precision;

ALTER TABLE rooms
    DROP CONSTRAINT IF EXISTS rooms_map_x_check,
    ADD CONSTRAINT rooms_map_x_check CHECK (map_x IS NULL OR (map_x >= 0 AND map_x <= 100)),
    DROP CONSTRAINT IF EXISTS rooms_map_y_check,
    ADD CONSTRAINT rooms_map_y_check CHECK (map_y IS NULL OR (map_y >= 0 AND map_y <= 100));

CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash bytea PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '8 hours')
);

CREATE INDEX IF NOT EXISTS auth_sessions_expires_at_idx ON auth_sessions (expires_at);

CREATE TABLE IF NOT EXISTS official_courses (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    academic_year integer NOT NULL,
    semester smallint NOT NULL,
    department text NOT NULL,
    course_code text NOT NULL,
    section text NOT NULL,
    title text NOT NULL,
    raw_teachers text NOT NULL,
    raw_time_code text NOT NULL,
    raw_classrooms text NOT NULL,
    UNIQUE (academic_year, semester, department, course_code, section)
);

CREATE TABLE IF NOT EXISTS course_schedules (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    official_course_id bigint REFERENCES official_courses (id),
    title text NOT NULL,
    teacher_id bigint NOT NULL REFERENCES users (id),
    -- Dates and times use local time in Taiwan (Asia/Taipei).
    class_date date NOT NULL,
    start_time time NOT NULL,
    end_time time NOT NULL,
    preferred_room_id bigint REFERENCES rooms (id),
    CHECK (end_time > start_time)
);
