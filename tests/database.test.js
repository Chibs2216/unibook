import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { COURSES, USERS, createDatabase } from "./setup.js";

let db, query, as;

before(async () => { ({ db, query, as } = await createDatabase()); });
after(() => db.close());

const MARK_ATTENDANCE = `insert into public.attendance (course_id, student_id, session_date, status)
    values ($1, $2, $3, $4)
    on conflict (course_id, student_id, session_date) do update set status = excluded.status
    returning status`;

const SUBMISSION = `select s.id from public.submissions s join public.assignments a on a.id = s.assignment_id
    where a.course_id = $1 and s.student_id = $2 and s.status = 'submitted' limit 1`;

test("letter grades follow the UGC scale at each boundary", async () => {
    const scale = [[80, "A+"], [79.99, "A"], [70, "A-"], [65, "B+"], [60, "B"], [55, "B-"], [50, "C+"], [45, "C"], [40, "D"], [39.99, "F"]];
    for (const [score, letter] of scale) {
        const [row] = await query("select public.letter_grade($1) as letter", [score]);
        assert.equal(row.letter, letter, `${score}%`);
    }
});

test("a teacher records attendance and can correct it", async () => {
    const mark = status => as(USERS.arif, MARK_ATTENDANCE, [COURSES.web, USERS.fahim, "2026-08-03", status]);
    assert.equal((await mark("absent"))[0].status, "absent");
    assert.equal((await mark("late"))[0].status, "late");
    const rows = await query("select status, recorded_by from public.attendance where student_id = $1 and session_date = '2026-08-03'", [USERS.fahim]);
    assert.deepEqual(rows, [{ status: "late", recorded_by: USERS.arif }]);
});

test("only the course teacher can record attendance", async () => {
    for (const user of [USERS.shirin, USERS.fahim]) {
        await assert.rejects(as(user, MARK_ATTENDANCE, [COURSES.web, USERS.fahim, "2026-08-04", "present"]), /row-level security/);
    }
});

test("students see only their own attendance", async () => {
    const rows = await as(USERS.fahim, "select distinct student_id from public.attendance");
    assert.deepEqual(rows, [{ student_id: USERS.fahim }]);
});

test("attendance percentage counts present and late as attended", async () => {
    const [{ dashboard }] = await as(USERS.fahim, "select public.student_dashboard() as dashboard");
    const [{ expected }] = await query(`select round(100.0 * count(*) filter (where status in ('present', 'late')) / count(*), 1)::float as expected
        from public.attendance where student_id = $1`, [USERS.fahim]);
    assert.equal(Number(dashboard.attendance_pct), expected);
});

test("an admin enrolls a student, who then gets the course and a notification", async () => {
    const enrolled = () => as(USERS.sadia, "select course_id from public.enrollments where course_id = $1", [COURSES.dataStructures]);
    assert.equal((await enrolled()).length, 0);
    await as(USERS.admin, "insert into public.enrollments (course_id, student_id, section) values ($1, $2, 'B')", [COURSES.dataStructures, USERS.sadia]);
    assert.equal((await enrolled()).length, 1);
    const notes = await as(USERS.sadia, "select title from public.notifications where title = 'You were enrolled in CSE-2201'");
    assert.equal(notes.length, 1);
});

test("students cannot enroll themselves", async () => {
    await query("delete from public.enrollments where course_id = $1 and student_id = $2", [COURSES.dataStructures, USERS.sadia]);
    await assert.rejects(as(USERS.sadia, "insert into public.enrollments (course_id, student_id) values ($1, $2)", [COURSES.dataStructures, USERS.sadia]), /row-level security/);
});

test("a saved grade stays hidden until the teacher releases it", async () => {
    const [{ id }] = await query(SUBMISSION, [COURSES.web, USERS.nusrat]);
    const visible = () => as(USERS.nusrat, "select score::float as score from public.grades where submission_id = $1", [id]);

    await as(USERS.arif, "insert into public.grades (submission_id, score, feedback) values ($1, 15, 'Good')", [id]);
    const [draft] = await query("select status from public.submissions where id = $1", [id]);
    assert.equal(draft.status, "graded");
    assert.deepEqual(await visible(), []);

    const [{ released }] = await as(USERS.arif, "select public.release_grades(array[$1]::uuid[]) as released", [id]);
    assert.equal(released, 1);
    assert.deepEqual(await visible(), [{ score: 15 }]);
});

test("a score above the maximum is refused", async () => {
    const [{ id }] = await query(`select g.submission_id as id from public.grades g join public.submissions s on s.id = g.submission_id
        join public.assignments a on a.id = s.assignment_id where a.course_id = $1 limit 1`, [COURSES.web]);
    await assert.rejects(as(USERS.arif, "update public.grades set score = 999 where submission_id = $1", [id]), /higher than the maximum/);
});

test("students cannot change their own role", async () => {
    await assert.rejects(as(USERS.fahim, "update public.profiles set role = 'admin' where id = $1", [USERS.fahim]));
    const [{ role }] = await query("select role from public.profiles where id = $1", [USERS.fahim]);
    assert.equal(role, "student");
});
