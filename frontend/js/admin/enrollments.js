let rosterCourse = null;
let rosterRows = [];

async function openCourseRoster(element) {
    const course = catalogCourses.find(item => item.id === element.dataset.courseId);
    if (!course) return;
    rosterCourse = course;
    const panel = document.querySelector(".course-roster");
    panel.querySelector(".course-roster-title").textContent = `Students in ${course.code} · ${course.title}`;
    document.getElementById("enrollForm").reset();
    renderEnrollResult([], []);
    panel.classList.remove("hidden");
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    await loadCourseRoster();
}

function closeCourseRoster() {
    rosterCourse = null;
    document.querySelector(".course-roster").classList.add("hidden");
}

async function loadCourseRoster() {
    if (!rosterCourse) return;
    const course = rosterCourse;
    const root = document.querySelector(".course-roster-list");
    root.innerHTML = loadingHtml("Loading students...");
    const { data, error } = await sb.from("enrollments")
        .select("section,enrolled_at,student:profiles(id,full_name,email,institution_id,status)").eq("course_id", course.id);
    if (course !== rosterCourse) return;
    if (error) { root.innerHTML = errorHtml(friendlyError(error), "reloadCourseRoster"); return; }
    rosterRows = (data || []).filter(row => row.student).sort((a, b) => a.section.localeCompare(b.section)
        || (a.student.full_name || a.student.email).localeCompare(b.student.full_name || b.student.email));
    document.querySelector(".course-roster-count").textContent = `${rosterRows.length} enrolled`;
    root.innerHTML = rosterRows.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Student</th><th>ID</th><th>Section</th><th>Enrolled</th><th></th></tr></thead>
        <tbody>${rosterRows.map(({ section, enrolled_at, student }) => `<tr>
            <td>${escapeHtml(student.full_name || student.email)}${student.status === "active" ? "" : ` <span class="badge badge--not-started">${escapeHtml(capitalize(student.status))}</span>`}<div class="small muted">${escapeHtml(student.email)}</div></td>
            <td>${escapeHtml(student.institution_id || "-")}</td>
            <td>${escapeHtml(section)}</td>
            <td>${escapeHtml(fmtDate(enrolled_at))}</td>
            <td><div class="form-actions">
                <button class="btn btn-ghost btn-sm" data-action="changeStudentSection" data-student-id="${escapeHtml(student.id)}">Section</button>
                <button class="btn btn-ghost btn-sm" data-action="removeStudent" data-student-id="${escapeHtml(student.id)}">Remove</button>
            </div></td></tr>`).join("")}</tbody></table></div>`
        : emptyStateHtml("No students yet", "Add students above to give them access to this course.", "users");
}

function parseStudentList(text) {
    const seen = new Set();
    return text.split(/[\s,;]+/).filter(entry => {
        const key = entry.toLowerCase();
        if (!entry || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

async function findStudents(entries) {
    const emails = entries.filter(entry => entry.includes("@")).map(entry => entry.toLowerCase());
    const ids = entries.filter(entry => !entry.includes("@"));
    const lookup = (column, values) => values.length
        ? sb.from("profiles").select("id,email,institution_id").eq("role", "student").in(column, values)
        : { data: [], error: null };
    const [byEmail, byId] = await Promise.all([lookup("email", emails), lookup("institution_id", ids)]);
    const error = byEmail.error || byId.error;
    if (error) throw error;
    const matched = new Map();
    const unknown = [];
    const ambiguous = [];
    entries.forEach(entry => {
        const hits = entry.includes("@")
            ? byEmail.data.filter(person => person.email.toLowerCase() === entry.toLowerCase())
            : byId.data.filter(person => person.institution_id === entry);
        if (hits.length === 1) matched.set(hits[0].id, hits[0]);
        else (hits.length ? ambiguous : unknown).push(entry);
    });
    return { students: [...matched.values()], unknown, ambiguous };
}

function renderEnrollResult(unknown, ambiguous) {
    const parts = [];
    if (unknown.length) parts.push(`No student account found for: ${unknown.join(", ")}.`);
    if (ambiguous.length) parts.push(`More than one student has this ID, so use the email instead: ${ambiguous.join(", ")}.`);
    document.querySelector(".enroll-result").innerHTML = parts.length
        ? `<div class="banner banner--warning" role="alert">${icon("alert")}<span>${escapeHtml(parts.join(" "))}</span></div>` : "";
}

async function enrollStudents(form) {
    const course = rosterCourse;
    const listInput = document.getElementById("enrollList");
    const section = document.getElementById("enrollSection").value.trim().toUpperCase() || "A";
    const entries = parseStudentList(listInput.value);
    if (!course) return;
    if (!entries.length) return showToast("Enter at least one email or student ID.", "error");
    if (entries.length > 100) return showToast("Add up to 100 students at a time.", "error");
    await withBusy(form.querySelector('button[type="submit"]'), async () => {
        try {
            const { students, unknown, ambiguous } = await findStudents(entries);
            let added = 0;
            if (students.length) {
                const { data, error } = await sb.from("enrollments")
                    .upsert(students.map(student => ({ course_id: course.id, student_id: student.id, section })),
                        { onConflict: "course_id,student_id", ignoreDuplicates: true })
                    .select("student_id");
                if (error) throw error;
                added = data.length;
            }
            const already = students.length - added;
            if (students.length) showToast(`${added} student${added === 1 ? "" : "s"} enrolled.` + (already ? ` ${already} already in the course.` : ""));
            if (course !== rosterCourse) return;
            listInput.value = [...unknown, ...ambiguous].join("\n");
            renderEnrollResult(unknown, ambiguous);
            await loadCourseRoster();
        } catch (error) { showToast(friendlyError(error), "error"); }
    });
}

function changeStudentSection(element) {
    const course = rosterCourse;
    const row = rosterRows.find(item => item.student.id === element.dataset.studentId);
    if (!row) return;
    openModal({
        title: "Change section",
        bodyHtml: `<div class="field-group"><label for="newSection">Section for ${escapeHtml(row.student.full_name || row.student.email)}</label>
            <input class="field" id="newSection" maxlength="10" value="${escapeHtml(row.section)}"></div>`,
        confirmText: "Save section",
        onConfirm: async (modal) => {
            const section = modal.querySelector("#newSection").value.trim().toUpperCase();
            if (!section) { showToast("Enter a section.", "error"); return false; }
            const { error } = await sb.from("enrollments").update({ section }).eq("course_id", course.id).eq("student_id", row.student.id);
            if (error) { showToast(friendlyError(error), "error"); return false; }
            showToast("Section updated");
            loadCourseRoster();
        }
    });
}

async function removeStudent(element) {
    const course = rosterCourse;
    const row = rosterRows.find(item => item.student.id === element.dataset.studentId);
    if (!row) return;
    const name = escapeHtml(row.student.full_name || row.student.email);
    if (!await confirmDialog("Remove student", `<p>Remove ${name} from ${escapeHtml(course.code)}? They lose access to the course. Their submissions, grades and attendance are kept and come back if you enroll them again.</p>`, "Remove", true)) return;
    const { error } = await sb.from("enrollments").delete().eq("course_id", course.id).eq("student_id", row.student.id);
    if (error) return showToast(friendlyError(error), "error");
    showToast("Student removed");
    loadCourseRoster();
}

registerActions({
    openCourseRoster,
    closeCourseRoster,
    reloadCourseRoster: loadCourseRoster,
    enrollStudents,
    changeStudentSection,
    removeStudent
});
