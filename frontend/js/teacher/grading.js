let teacherSubmissions = [];
let activeTeacherSubmission = null;

async function loadGradingQueue() {
    const root = document.querySelector(".grading-queue");
    if (!root) return;
    root.innerHTML = loadingHtml("Loading submissions...");
    const { data, error } = await sb.from("submissions")
        .select("id,student_id,body,file_paths,status,submitted_at,assignment:assignments!inner(title,max_points,course:courses!inner(code,teacher_id))")
        .eq("assignment.course.teacher_id", currentAccount.id).eq("status", "submitted")
        .order("submitted_at", { ascending: false });
    if (error) { root.innerHTML = errorHtml(friendlyError(error), "reloadGrading"); return; }
    const ids = [...new Set((data || []).map(item => item.student_id))];
    const { data: people } = ids.length ? await sb.from("profiles").select("id,full_name,email").in("id", ids) : { data: [] };
    const names = new Map((people || []).map(person => [person.id, person.full_name || person.email]));
    teacherSubmissions = (data || []).map(item => ({ ...item, studentName: names.get(item.student_id) || "Student" }));
    root.innerHTML = teacherSubmissions.map(item => `<div class="list-row-wrapper">
        <button class="list-row-main" data-action="openGrading" data-submission-id="${item.id}"><div class="title">${escapeHtml(item.studentName)}</div>
        <div class="meta">${escapeHtml(item.assignment.title)} · ${escapeHtml(item.assignment.course.code)} · ${escapeHtml(timeAgo(item.submitted_at))}</div></button>
        <span class="badge badge--pending">Pending</span></div>`).join("")
        || emptyStateHtml("Queue is empty", "Nothing is waiting to be graded.", "clipboard");
}

function openGrading(id) {
    activeTeacherSubmission = teacherSubmissions.find(item => item.id === id);
    if (!activeTeacherSubmission) return;
    const item = activeTeacherSubmission;
    const root = document.querySelector(".grading-detail-content");
    root.innerHTML = `<h3>${escapeHtml(item.studentName)}</h3><p class="meta">${escapeHtml(item.assignment.title)} · ${escapeHtml(item.assignment.course.code)}</p>
        <p>${escapeHtml(item.body || "No written response.")}</p>
        ${(item.file_paths || []).map(path => `<p class="small muted">${escapeHtml(path)}</p>`).join("")}
        <form data-submit="releaseGrade"><div class="field-group"><label for="gradeScore">Score (out of ${item.assignment.max_points})</label><input id="gradeScore" class="field" type="number" min="0" max="${item.assignment.max_points}" step="0.01" required></div>
        <div class="field-group"><label for="gradingFeedback">Feedback</label><textarea id="gradingFeedback" class="field"></textarea></div><button class="btn btn-primary" type="submit">Save and release</button></form>`;
    showPage("grading-detail", { title: item.studentName, subtitle: item.assignment.title });
}

async function releaseGrade(form) {
    const item = activeTeacherSubmission;
    if (!item) return;
    const score = Number(form.querySelector("#gradeScore").value);
    if (!Number.isFinite(score) || score < 0 || score > Number(item.assignment.max_points)) return showToast("Enter a valid score.", "error");
    await withBusy(form.querySelector("button"), async () => {
        const { error } = await sb.from("grades").upsert({ submission_id: item.id, score, feedback: form.querySelector("#gradingFeedback").value.trim(), graded_by: currentAccount.id, released_at: new Date().toISOString() });
        if (error) return showToast(friendlyError(error), "error");
        showToast("Grade released to " + item.studentName);
        await loadGradingQueue(); showPage("grading");
    });
}

let bulkReturnTargets = [];

async function loadBulkReturnTargets() {
    const select = document.getElementById("bulkReturnTarget");
    if (!select) return;
    const { data, error } = await sb.from("grades")
        .select("submission_id,submission:submissions!inner(assignment_id,assignment:assignments!inner(id,title,course_id,course:courses!inner(id,code,teacher_id)))")
        .is("released_at", null).eq("submission.assignment.course.teacher_id", currentAccount.id);
    if (error) return showToast(friendlyError(error), "error");
    const byAssignment = new Map();
    const byCourse = new Map();
    (data || []).forEach(row => {
        const assignment = row.submission.assignment;
        const course = assignment.course;
        if (!byAssignment.has(assignment.id)) byAssignment.set(assignment.id, { id: assignment.id, label: `${course.code} — ${assignment.title}`, count: 0 });
        byAssignment.get(assignment.id).count++;
        if (!byCourse.has(course.id)) byCourse.set(course.id, { id: course.id, label: `${course.code} — all assignments`, ids: [] });
        byCourse.get(course.id).ids.push(row.submission_id);
    });
    bulkReturnTargets = [
        ...[...byCourse.values()].map(item => ({ value: "course:" + item.id, label: `${item.label} (${item.ids.length})`, ids: item.ids })),
        ...[...byAssignment.values()].map(item => ({ value: "assignment:" + item.id, label: `${item.label} (${item.count})`, assignmentId: item.id }))
    ];
    select.innerHTML = bulkReturnTargets.map(item => `<option value="${item.value}">${escapeHtml(item.label)}</option>`).join("")
        || `<option value="">No unreleased grades</option>`;
    select.disabled = !bulkReturnTargets.length;
}

async function bulkReturnGrades(button) {
    const target = bulkReturnTargets.find(item => item.value === document.getElementById("bulkReturnTarget").value);
    if (!target) return showToast("There are no unreleased grades to return.", "error");
    if (!await confirmDialog("Release grades", `Release all saved grades for "${target.label}" to students now?`, "Release")) return;
    await withBusy(button, async () => {
        const { data, error } = target.assignmentId
            ? await sb.rpc("release_assignment_grades", { p_assignment: target.assignmentId })
            : await sb.rpc("release_grades", { p_submission_ids: target.ids });
        if (error) return showToast(friendlyError(error), "error");
        showToast(`${data || 0} grade${data === 1 ? "" : "s"} released.`, "success");
        await loadBulkReturnTargets();
    });
}

registerActions({ bulkReturn: element => bulkReturnGrades(element) });
registerPages({ grading: () => { loadGradingQueue(); loadBulkReturnTargets(); } });
