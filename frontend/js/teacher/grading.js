let teacherSubmissions = [];
let activeTeacherSubmission = null;

const GRADING_VIEWS = {
    submitted: { badge: "pending", label: "Pending", empty: ["Queue is empty", "Nothing is waiting to be graded."] },
    graded: { badge: "submitted", label: "Saved, not released", empty: ["No saved grades", "Grades you save without releasing appear here."] },
    returned: { badge: "graded", label: "Released", empty: ["Nothing released yet", "Released grades appear here."] }
};

async function loadGradingQueue() {
    const root = document.querySelector(".grading-queue");
    if (!root) return;
    const status = document.getElementById("gradingFilter").value;
    const view = GRADING_VIEWS[status];
    root.innerHTML = loadingHtml("Loading submissions...");
    const { data, error } = await sb.from("submissions")
        .select("id,student_id,body,file_paths,status,submitted_at,grades(score,feedback,released_at),assignment:assignments!inner(title,max_points,course:courses!inner(code,teacher_id))")
        .eq("assignment.course.teacher_id", currentAccount.id).eq("status", status)
        .order("submitted_at", { ascending: false }).limit(200);
    if (status !== document.getElementById("gradingFilter").value) return;
    if (error) { root.innerHTML = errorHtml(friendlyError(error), "reloadGrading"); return; }
    const ids = [...new Set((data || []).map(item => item.student_id))];
    const { data: people } = ids.length ? await sb.from("profiles").select("id,full_name,email").in("id", ids) : { data: [] };
    if (status !== document.getElementById("gradingFilter").value) return;
    const names = new Map((people || []).map(person => [person.id, person.full_name || person.email]));
    teacherSubmissions = (data || []).map(item => ({
        ...item,
        grade: Array.isArray(item.grades) ? item.grades[0] || null : item.grades,
        studentName: names.get(item.student_id) || "Student"
    }));
    root.innerHTML = teacherSubmissions.map(item => `<div class="list-row-wrapper">
        <button class="list-row-main" data-action="openGrading" data-submission-id="${item.id}"><div class="title">${escapeHtml(item.studentName)}</div>
        <div class="meta">${escapeHtml(item.assignment.title)} · ${escapeHtml(item.assignment.course.code)} · ${escapeHtml(timeAgo(item.submitted_at))}${item.grade ? ` · ${escapeHtml(fmtNumber(item.grade.score, 2))} / ${escapeHtml(fmtNumber(item.assignment.max_points, 2))}` : ""}</div></button>
        <span class="badge badge--${view.badge}">${view.label}</span></div>`).join("")
        || emptyStateHtml(view.empty[0], view.empty[1], "clipboard");
}

function submissionFileName(path) {
    return path.split("/").pop();
}

function openGrading(id) {
    activeTeacherSubmission = teacherSubmissions.find(item => item.id === id);
    if (!activeTeacherSubmission) return;
    const item = activeTeacherSubmission;
    const released = !!(item.grade && item.grade.released_at);
    const files = item.file_paths || [];
    const root = document.querySelector(".grading-detail-content");
    root.innerHTML = `<h3>${escapeHtml(item.studentName)}</h3><p class="meta">${escapeHtml(item.assignment.title)} · ${escapeHtml(item.assignment.course.code)}</p>
        <p class="grading-response">${escapeHtml(item.body || "No written response.")}</p>
        ${files.length ? `<div class="form-actions grading-files">${files.map(path => `<button class="btn btn-ghost btn-sm" type="button" data-action="openSubmissionFile" data-path="${escapeHtml(path)}">${icon("download", "icon-sm")} ${escapeHtml(submissionFileName(path))}</button>`).join("")}</div>` : ""}
        <form data-submit="saveGrade"><div class="field-group"><label for="gradeScore">Score (out of ${escapeHtml(fmtNumber(item.assignment.max_points, 2))})</label><input id="gradeScore" class="field" type="number" min="0" max="${item.assignment.max_points}" step="0.01" value="${item.grade ? escapeHtml(item.grade.score) : ""}" required></div>
        <div class="field-group"><label for="gradingFeedback">Feedback</label><textarea id="gradingFeedback" class="field">${escapeHtml(item.grade ? item.grade.feedback : "")}</textarea></div>
        <div class="form-actions">${released
            ? `<button class="btn btn-primary" type="submit" value="update">Update released grade</button>`
            : `<button class="btn btn-primary" type="submit" value="release">Save and release</button><button class="btn btn-ghost" type="submit" value="draft">Save without releasing</button>`}</div>
        <p class="field-hint">${released ? "The student already sees this grade. Changes show to them straight away." : "The student sees nothing until you release the grade."}</p></form>`;
    showPage("grading-detail", { nav: "grading", title: item.studentName, subtitle: item.assignment.title });
}

async function openSubmissionFile(element) {
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    await withBusy(element, async () => {
        const { data, error } = await sb.storage.from("submissions").createSignedUrl(element.dataset.path, 600);
        if (error) {
            if (tab) tab.close();
            return showToast("The file couldn't be opened: " + friendlyError(error), "error");
        }
        if (tab) tab.location.href = data.signedUrl;
        else window.location.href = data.signedUrl;
    });
}

async function saveGrade(form, event) {
    const item = activeTeacherSubmission;
    if (!item) return;
    const button = event.submitter || form.querySelector("button[type=submit]");
    const mode = button.value;
    const score = Number(form.querySelector("#gradeScore").value);
    if (!Number.isFinite(score) || score < 0 || score > Number(item.assignment.max_points)) return showToast("Enter a valid score.", "error");
    const record = { submission_id: item.id, score, feedback: form.querySelector("#gradingFeedback").value.trim(), graded_by: currentAccount.id, graded_at: new Date().toISOString() };
    if (mode === "release") record.released_at = record.graded_at;
    await withBusy(button, async () => {
        const { error } = await sb.from("grades").upsert(record);
        if (error) return showToast(friendlyError(error), "error");
        showToast({
            release: "Grade released to " + item.studentName,
            draft: "Grade saved. Release it from Bulk Return or by opening it again.",
            update: "Released grade updated"
        }[mode]);
        showPage("grading");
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
        await Promise.all([loadBulkReturnTargets(), loadGradingQueue()]);
    });
}

document.addEventListener("change", event => {
    if (event.target.id === "gradingFilter") loadGradingQueue();
});

registerActions({ bulkReturn: element => bulkReturnGrades(element), openSubmissionFile, saveGrade });
registerPages({ grading: () => { loadGradingQueue(); loadBulkReturnTargets(); } });
