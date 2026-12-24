const ATTENDANCE_STATUSES = ["present", "late", "absent", "excused"];
const ATTENDANCE_PAGE_SIZE = 1000;

let attendanceCourses = [];
let attendanceRoster = [];
let attendanceMarks = new Map();
let attendanceHistory = [];
let attendanceSelection = { courseId: "", date: "" };
let attendanceDirty = false;
let attendanceRequest = 0;

function todayIso() {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

async function loadAttendancePage() {
    const select = document.getElementById("attendanceCourse");
    const dateInput = document.getElementById("attendanceDate");
    const root = document.querySelector(".attendance-roster");
    if (!select || !dateInput || !root) return;
    root.innerHTML = loadingHtml("Loading your classes...");
    const { data, error } = await sb.from("courses").select("id,code,title").eq("teacher_id", currentAccount.id).order("code");
    if (error) { root.innerHTML = errorHtml(friendlyError(error), "reloadAttendance"); return; }
    attendanceCourses = data || [];
    const previous = attendanceSelection.courseId;
    select.innerHTML = attendanceCourses.map(course =>
        `<option value="${course.id}">${escapeHtml(course.code)} — ${escapeHtml(course.title)}</option>`).join("");
    select.disabled = !attendanceCourses.length;
    if (!attendanceCourses.length) {
        root.innerHTML = emptyStateHtml("No courses", "You can take attendance once you teach a course.", "courses");
        document.querySelector(".attendance-history").innerHTML = "";
        setAttendanceControls(false);
        return;
    }
    if (attendanceCourses.some(course => course.id === previous)) select.value = previous;
    dateInput.max = todayIso();
    if (!dateInput.value) dateInput.value = attendanceSelection.date || todayIso();
    await loadAttendanceSession();
}

async function fetchAttendanceHistory(courseId) {
    const rows = [];
    for (let from = 0; ; from += ATTENDANCE_PAGE_SIZE) {
        const { data, error } = await sb.from("attendance").select("student_id,session_date,status").eq("course_id", courseId)
            .order("session_date", { ascending: false }).order("student_id").range(from, from + ATTENDANCE_PAGE_SIZE - 1);
        if (error) return { data: null, error };
        rows.push(...(data || []));
        if (!data || data.length < ATTENDANCE_PAGE_SIZE) return { data: rows, error: null };
    }
}

async function loadAttendanceSession() {
    const courseId = document.getElementById("attendanceCourse").value;
    const date = document.getElementById("attendanceDate").value;
    const root = document.querySelector(".attendance-roster");
    const request = ++attendanceRequest;
    attendanceSelection = { courseId, date };
    attendanceDirty = false;
    setAttendanceControls(false);
    root.innerHTML = loadingHtml("Loading students...");
    const [rosterRes, historyRes] = await Promise.all([
        sb.from("enrollments").select("section,student:profiles(id,full_name,email,institution_id)").eq("course_id", courseId),
        fetchAttendanceHistory(courseId)
    ]);
    if (request !== attendanceRequest) return;
    const failed = rosterRes.error || historyRes.error;
    if (failed) { root.innerHTML = errorHtml(friendlyError(failed), "reloadAttendance"); return; }
    attendanceHistory = historyRes.data;
    attendanceRoster = (rosterRes.data || []).filter(row => row.student)
        .map(row => ({ ...row.student, section: row.section, name: row.student.full_name || row.student.email }))
        .sort((a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name));
    attendanceMarks = new Map(attendanceHistory.filter(row => row.session_date === date).map(row => [row.student_id, row.status]));
    renderAttendanceRoster();
    renderAttendanceHistory();
}

function setAttendanceControls(enabled) {
    document.querySelectorAll('[data-page="attendance"] [data-needs-roster]').forEach(button => { button.disabled = !enabled; });
    if (!enabled) document.querySelector(".attendance-summary").textContent = "";
}

function renderAttendanceRoster() {
    const root = document.querySelector(".attendance-roster");
    if (!attendanceRoster.length) {
        root.innerHTML = emptyStateHtml("No students enrolled", "Students appear here once they are enrolled in this course.", "users");
        return;
    }
    root.innerHTML = `<div class="table-wrap"><table>
        <thead><tr><th>Student</th><th>Section</th><th>Status</th></tr></thead>
        <tbody>${attendanceRoster.map(student => `<tr>
            <td>${escapeHtml(student.name)}<div class="small muted">${escapeHtml(student.institution_id || student.email)}</div></td>
            <td>${escapeHtml(student.section)}</td>
            <td><div class="attendance-options" role="radiogroup" aria-label="Attendance for ${escapeHtml(student.name)}">
                ${ATTENDANCE_STATUSES.map(status => `<label class="attendance-option attendance-option--${status}">
                    <input type="radio" name="attendance-${student.id}" value="${status}" data-attendance-student="${student.id}"${attendanceMarks.get(student.id) === status ? " checked" : ""}>
                    <span>${capitalize(status)}</span></label>`).join("")}
            </div></td></tr>`).join("")}</tbody></table></div>`;
    setAttendanceControls(true);
    renderAttendanceSummary();
}

function countAttendance(statuses) {
    const counts = { present: 0, late: 0, absent: 0, excused: 0 };
    statuses.forEach(status => { counts[status]++; });
    return counts;
}

function renderAttendanceSummary() {
    const statuses = attendanceRoster.map(student => attendanceMarks.get(student.id)).filter(Boolean);
    const counts = countAttendance(statuses);
    const unmarked = attendanceRoster.length - statuses.length;
    document.querySelector(".attendance-summary").textContent =
        ATTENDANCE_STATUSES.map(status => `${counts[status]} ${status}`).join(" · ") + (unmarked ? ` · ${unmarked} not marked` : "");
}

function renderAttendanceHistory() {
    const root = document.querySelector(".attendance-history");
    const sessions = new Map();
    attendanceHistory.forEach(row => {
        if (!sessions.has(row.session_date)) sessions.set(row.session_date, []);
        sessions.get(row.session_date).push(row.status);
    });
    document.querySelector('[data-action="exportAttendance"]').disabled = !sessions.size;
    root.innerHTML = [...sessions.entries()].map(([date, statuses]) => {
        const counts = countAttendance(statuses);
        return `<div class="list-row-wrapper">
            <button class="list-row-main" data-action="openAttendanceDate" data-date="${escapeHtml(date)}">
                <div class="title">${escapeHtml(fmtDate(date))}</div>
                <div class="meta">${ATTENDANCE_STATUSES.map(status => `${counts[status]} ${status}`).join(" · ")}</div></button>
            <button class="btn btn-ghost btn-sm" data-action="deleteAttendanceDate" data-date="${escapeHtml(date)}" aria-label="Delete attendance for ${escapeHtml(fmtDate(date))}">${icon("trash", "icon-sm")}</button></div>`;
    }).join("") || emptyStateHtml("No classes recorded", "Saved attendance for this course appears here.", "calendar");
}

async function changeAttendanceSelection() {
    const select = document.getElementById("attendanceCourse");
    const dateInput = document.getElementById("attendanceDate");
    if (!dateInput.value || dateInput.value > todayIso()) {
        dateInput.value = attendanceSelection.date;
        return showToast("Choose today or an earlier date.", "error");
    }
    if (attendanceDirty) {
        const next = { courseId: select.value, date: dateInput.value };
        select.value = attendanceSelection.courseId;
        dateInput.value = attendanceSelection.date;
        if (!await confirmDialog("Discard changes", "<p>The attendance on this page has not been saved. Discard it?</p>", "Discard", true)) return;
        select.value = next.courseId;
        dateInput.value = next.date;
    }
    await loadAttendanceSession();
}

function markAllPresent() {
    attendanceRoster.forEach(student => { if (!attendanceMarks.has(student.id)) attendanceMarks.set(student.id, "present"); });
    attendanceDirty = true;
    renderAttendanceRoster();
}

async function saveAttendance(button) {
    const { courseId, date } = attendanceSelection;
    const rows = attendanceRoster.filter(student => attendanceMarks.has(student.id)).map(student => ({
        course_id: courseId, student_id: student.id, session_date: date,
        status: attendanceMarks.get(student.id), recorded_by: currentAccount.id
    }));
    if (!rows.length) return showToast("Mark at least one student first.", "error");
    await withBusy(button, async () => {
        const { error } = await sb.from("attendance").upsert(rows, { onConflict: "course_id,student_id,session_date" });
        if (error) return showToast(friendlyError(error), "error");
        const unmarked = attendanceRoster.length - rows.length;
        showToast(`Attendance saved for ${rows.length} student${rows.length === 1 ? "" : "s"}.` + (unmarked ? ` ${unmarked} not marked.` : ""));
        attendanceDirty = false;
        if (courseId === attendanceSelection.courseId && date === attendanceSelection.date) await loadAttendanceSession();
    });
}

async function openAttendanceDate(element) {
    document.getElementById("attendanceDate").value = element.dataset.date;
    await changeAttendanceSelection();
    document.querySelector(".attendance-panel").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function deleteAttendanceDate(element) {
    const { courseId } = attendanceSelection;
    const date = element.dataset.date;
    if (!await confirmDialog("Delete attendance", `<p>Delete the attendance for ${escapeHtml(fmtDate(date))}? Every student's attendance percentage is recalculated without it.</p>`, "Delete", true)) return;
    const { error } = await sb.from("attendance").delete().eq("course_id", courseId).eq("session_date", date);
    if (error) return showToast(friendlyError(error), "error");
    showToast("Attendance deleted");
    if (attendanceDirty && date !== attendanceSelection.date) {
        attendanceHistory = attendanceHistory.filter(row => row.session_date !== date);
        renderAttendanceHistory();
    } else {
        await loadAttendanceSession();
    }
}

function csvCell(value) {
    let text = String(value === null || value === undefined ? "" : value);
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function attendanceCsv(roster, history) {
    const dates = [...new Set(history.map(row => row.session_date))].sort();
    const byStudent = new Map(roster.map(student => [student.id, new Map()]));
    history.forEach(row => byStudent.get(row.student_id)?.set(row.session_date, row.status));
    const lines = [["Name", "Email", "ID", "Section", ...dates, "Attendance %"]];
    roster.forEach(student => {
        const marks = byStudent.get(student.id);
        const attended = [...marks.values()].filter(status => status === "present" || status === "late").length;
        lines.push([student.name, student.email, student.institution_id, student.section,
            ...dates.map(date => marks.get(date) || ""), marks.size ? (100 * attended / marks.size).toFixed(1) : ""]);
    });
    return lines.map(line => line.map(csvCell).join(",")).join("\r\n");
}

function exportAttendance() {
    const course = attendanceCourses.find(item => item.id === attendanceSelection.courseId);
    if (!course) return;
    const blob = new Blob(["\ufeff" + attendanceCsv(attendanceRoster, attendanceHistory)], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `attendance-${course.code.replace(/[^A-Za-z0-9_-]+/g, "_")}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

document.addEventListener("change", event => {
    if (event.target.id === "attendanceCourse" || event.target.id === "attendanceDate") return changeAttendanceSelection();
    const studentId = event.target.dataset?.attendanceStudent;
    if (!studentId) return;
    attendanceMarks.set(studentId, event.target.value);
    attendanceDirty = true;
    renderAttendanceSummary();
});

window.addEventListener("beforeunload", event => {
    if (attendanceDirty) event.preventDefault();
});

registerActions({
    reloadAttendance: loadAttendancePage,
    markAllPresent,
    saveAttendance: element => saveAttendance(element),
    openAttendanceDate,
    deleteAttendanceDate,
    exportAttendance
});
registerPages({ attendance: () => { if (!attendanceDirty) loadAttendancePage(); } });
