let analyticsData = new Map();

async function loadTeacherAnalytics() {
    const body = document.querySelector(".analytics-summary-body");
    const select = document.getElementById("analyticsCourse");
    const detail = document.querySelector(".analytics-detail");
    if (!body || !select || !detail) return;
    body.innerHTML = `<tr><td colspan="5">${loadingHtml("Loading analytics...")}</td></tr>`;
    const { data: courses, error } = await sb.from("courses").select("id,code,title").eq("teacher_id", currentAccount.id).order("code");
    if (error) { body.innerHTML = `<tr><td colspan="5">${errorHtml(friendlyError(error), "reloadAnalytics")}</td></tr>`; return; }
    if (!courses.length) {
        body.innerHTML = `<tr><td colspan="5">${emptyStateHtml("No courses", "Analytics appear once you teach a course.", "courses")}</td></tr>`;
        select.innerHTML = "";
        detail.innerHTML = "";
        return;
    }
    const results = await Promise.all(courses.map(course => sb.rpc("course_analytics", { p_course: course.id })));
    analyticsData = new Map();
    body.innerHTML = courses.map((course, i) => {
        const { data, error: rpcError } = results[i];
        if (rpcError) return `<tr><td>${escapeHtml(course.code)} — ${escapeHtml(course.title)}</td><td colspan="4">${escapeHtml(friendlyError(rpcError))}</td></tr>`;
        analyticsData.set(course.id, { course, data });
        return `<tr><td>${escapeHtml(course.code)} — ${escapeHtml(course.title)}</td><td>${fmtNumber(data.enrolled)}</td>
            <td>${analyticsPct(data.average_pct)}${data.average_pct == null ? "" : " (" + escapeHtml(analyticsLetter(data.average_pct)) + ")"}</td>
            <td>${analyticsPct(data.submission_rate)}</td><td>${analyticsPct(data.attendance_rate)}</td></tr>`;
    }).join("");
    const previous = select.value;
    select.innerHTML = courses.filter(course => analyticsData.has(course.id))
        .map(course => `<option value="${course.id}">${escapeHtml(course.code)} — ${escapeHtml(course.title)}</option>`).join("");
    if (previous && analyticsData.has(previous)) select.value = previous;
    renderAnalyticsDetail(select.value);
}

function analyticsPct(value) {
    return value === null || value === undefined ? "-" : fmtNumber(value, 1) + "%";
}

function analyticsLetter(pct) {
    const p = Number(pct);
    const scale = [[80, "A+"], [75, "A"], [70, "A-"], [65, "B+"], [60, "B"], [55, "B-"], [50, "C+"], [45, "C"], [40, "D"]];
    const hit = scale.find(([min]) => p >= min);
    return hit ? hit[1] : "F";
}

function renderAnalyticsDetail(courseId) {
    const detail = document.querySelector(".analytics-detail");
    const entry = analyticsData.get(courseId);
    if (!entry) { detail.innerHTML = emptyStateHtml("No data", "Select a course to see its analytics.", "courses"); return; }
    const { data } = entry;
    const letters = Object.keys(data.grade_distribution || {}).sort();
    const assignments = data.assignments || [];
    detail.innerHTML = `
        <div class="cards">
            <div class="card card--purple"><div class="card-body"><h3>Enrolled</h3><strong>${fmtNumber(data.enrolled)}</strong><p>Students</p></div></div>
            <div class="card card--blue"><div class="card-body"><h3>Average</h3><strong>${analyticsPct(data.average_pct)}</strong><p>Course average</p></div></div>
            <div class="card card--green"><div class="card-body"><h3>Submissions</h3><strong>${analyticsPct(data.submission_rate)}</strong><p>Submission rate</p></div></div>
            <div class="card card--orange"><div class="card-body"><h3>Attendance</h3><strong>${analyticsPct(data.attendance_rate)}</strong><p>Attendance rate</p></div></div>
        </div>
        <h4>Grade distribution</h4><div class="analytics-chart-grades"></div>
        <h4>Average score by assignment</h4><div class="analytics-chart-assignments"></div>
        <h4>Attendance by student</h4>
        <table><thead><tr><th>Student</th><th>Average</th><th>Attendance</th><th>Missing work</th></tr></thead><tbody>
        ${(data.students || []).map(s => `<tr><td>${escapeHtml(s.full_name || s.email)}</td><td>${analyticsPct(s.percentage)}${s.letter ? " (" + escapeHtml(s.letter) + ")" : ""}</td>
            <td>${analyticsPct(s.attendance_pct)}</td><td>${fmtNumber(s.missing)}</td></tr>`).join("")
            || `<tr><td colspan="4">No students enrolled.</td></tr>`}
        </tbody></table>`;
    const gradesRoot = detail.querySelector(".analytics-chart-grades");
    if (letters.length) renderBarChart(gradesRoot, letters.map(l => ({ label: l, value: Number(data.grade_distribution[l]) })), { unit: "students", ariaLabel: "Grade distribution" });
    else gradesRoot.innerHTML = `<p class="muted small">No graded work yet.</p>`;
    const scored = assignments.filter(a => a.average_pct !== null && a.average_pct !== undefined);
    const lineRoot = detail.querySelector(".analytics-chart-assignments");
    if (scored.length) renderLineChart(lineRoot, scored.map((a, i) => ({ label: "#" + (i + 1), value: Number(a.average_pct) })),
        { min: 0, max: 100, format: v => Math.round(v) + "%", ariaLabel: "Average score by assignment: " + scored.map((a, i) => `#${i + 1} ${a.title}`).join(", ") });
    else lineRoot.innerHTML = `<p class="muted small">No graded assignments yet.</p>`;
}

registerActions({ reloadAnalytics: loadTeacherAnalytics });
document.addEventListener("change", event => {
    if (event.target.id === "analyticsCourse") renderAnalyticsDetail(event.target.value);
});
registerPages({ analytics: loadTeacherAnalytics });
