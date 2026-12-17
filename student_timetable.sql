CREATE TABLE IF NOT EXISTS student_timetable_courses (
    student_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    course_id bigint NOT NULL REFERENCES official_courses (id) ON DELETE CASCADE,
    PRIMARY KEY (student_id, course_id)
);
