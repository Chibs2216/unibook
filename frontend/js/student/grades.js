let gradeInsightsData = null;

const RISK_LABELS = { on_track: ["On track", "badge--graded"], watch: ["Keep an eye", "badge--warning"], at_risk: ["At risk", "badge--danger"] };

function renderGradeOutlook(insights) {
    if (!insights || !insights.courses || !insights.courses.length) return "";
    const rows = insights.courses.map(c => {
        const risk = RISK_LABELS[c.risk] || RISK_LABELS.on_track;
        let next = "-";
        if (c.next_letter && c.needed_avg_pct !== null && c.needed_avg_pct !== undefined) {
            next = c.needed_avg_pct <= 100
                ? `${escapeHtml(c.next_letter)}: average ${fmtNumber(Math.max(c.needed_avg_pct, 0), 1)}% on the remaining work`
                : `${escapeHtml(c.next_letter)} is out of reach this course`;
        } else if (c.next_letter) {
            next = `${escapeHtml(c.next_letter)} needs more graded work`;
        } else {
            next = "Top grade band";
        }
        const notes = [];
        if (c.overdue) notes.push(`${c.overdue} overdue`);
        if (c.upcoming) notes.push(`${c.upcoming} to do`);
        if (c.attendance_pct !== null && c.attendance_pct < 85) notes.push(`attendance ${fmtNumber(c.attendance_pct, 0)}%`);
        return `<tr>
            <td>${escapeHtml(c.code)} ${escapeHtml(c.title)}</td>
            <td class="num">${c.current_pct !== null ? fmtNumber(c.current_pct, 1) + "%" : "-"}</td>
            <td class="num"><strong>${fmtNumber(c.projected_pct, 1)}%</strong> ${escapeHtml(c.projected_letter || "")}</td>
            <td class="num">${fmtNumber(c.worst_case_pct, 0)}% to ${fmtNumber(c.best_case_pct, 0)}%</td>
            <td>${next}</td>
            <td><span class="badge ${risk[1]}">${risk[0]}</span>${notes.length ? `<div class="muted small">${notes.join(", ")}</div>` : ""}</td>
        </tr>`;
    }).join("");
    return `
        <div class="panel" id="gradeOutlook">
            <div class="section-head">
                <h3 class="panel-title">${icon("ai")} Grade outlook</h3>
                <span class="tag tag--purple">Projected GPA ${insights.projected_gpa !== null ? Number(insights.projected_gpa).toFixed(2) : "-"}</span>
            </div>
            <div class="table-wrap"><table>
                <thead><tr><th>Course</th><th class="num">So far</th><th class="num">Projected</th><th class="num">Range</th><th>Next grade</th><th>Status</th></tr></thead>
                <tbody>${rows}</tbody>
            </table></div>
            <p class="field-hint">Estimates only. They assume your remaining work scores like your recent results and use released grades and recorded attendance. Courses with no released grade yet are left out.</p>
            <div id="gradeAdvice" aria-live="polite"></div>
            <div class="form-actions">${aiModelSelectHtml()}<button class="btn btn-ghost" data-action="getGradeAdvice">${icon("ai", "icon-sm")} Get AI study advice</button></div>
        </div>`;
}

async function getGradeAdvice(button) {
    const box = document.getElementById("gradeAdvice");
    if (!box) return;
    box.innerHTML = `<p class="summary-loading">Preparing your study advice. This can take a few seconds...</p>`;
    await withBusy(button, async () => {
        try {
            const result = await callFunction("grade-prediction", { model: getAiModel() });
            if (result.advice) {
                box.innerHTML = `<div class="material-summary"><strong>AI study advice</strong>${result.model ? ` <span class="muted small">(${escapeHtml(aiModelLabel(result.model))})</span>` : ""}
                    <p class="material-text" style="margin-top: var(--space-2); white-space: pre-line;">${escapeHtml(result.advice)}</p>
                    <p class="field-hint">AI advice can be wrong. Check it against your syllabus and talk to your teacher when unsure.</p></div>`;
            } else {
                const reasons = {
                    no_grades: "There are no released grades to base advice on yet.",
                    ai_unavailable: "AI advice isn't set up yet. The projections above still work.",
                    ai_disabled: "AI features are turned off by your administrator. The projections above still work.",
                    ai_busy: "The AI service is busy. Try again in a minute.",
                    ai_error: "The AI service couldn't write advice right now. Try again later."
                };
                box.innerHTML = `<div class="banner banner--warning" role="alert">${icon("alert")}<span>${escapeHtml(reasons[result.reason] || "No advice was returned.")}</span></div>`;
            }
        } catch (err) {
            box.innerHTML = `<div class="banner banner--warning" role="alert">${icon("alert")}<span>${escapeHtml(err.code === "rate_limited" || err.code === "mfa_required" || err.code === "invalid_model" ? err.message : "The advice couldn't be created: " + friendlyError(err))}</span></div>`;
        }
    });
}

registerActions({ getGradeAdvice: (el) => getGradeAdvice(el) });

async function loadGrades() {
    const root = document.getElementById("gradesRoot");
    root.innerHTML = loadingHtml();
    const [{ data, error }, outlook] = await Promise.all([
        sb.from("course_results").select("*").eq("student_id", currentAccount.id),
        sb.rpc("grade_insights")
    ]);
    gradeInsightsData = outlook && !outlook.error ? outlook.data : null;
    if (error) {
        root.innerHTML = errorHtml(friendlyError(error), "reloadGrades");
        return;
    }
    if (!data.length) {
        root.innerHTML = `<div class="panel">${emptyStateHtml("No grades yet", "Your results appear here once you are enrolled and teachers release grades.", "progress")}</div>`;
        return;
    }

    const terms = {};
    data.forEach(r => {
        const key = r.term_id || "none";
        if (!terms[key]) terms[key] = { name: r.term_name || "No term", starts: r.term_starts_on || "", rows: [] };
        terms[key].rows.push(r);
    });
    const ordered = Object.values(terms).sort((a, b) => b.starts.localeCompare(a.starts));

    let totalPoints = 0, totalCredits = 0;
    data.forEach(r => { if (r.grade_point !== null) { totalPoints += r.grade_point * r.credits; totalCredits += Number(r.credits); } });

    root.innerHTML = `
        <div class="banner">${icon("progress")}<span>Cumulative GPA: <strong>${totalCredits ? (totalPoints / totalCredits).toFixed(2) : "-"}</strong> over ${fmtNumber(totalCredits, 1)} graded credits. Results use released grades only and update as teachers release more.</span></div>
        ${renderGradeOutlook(gradeInsightsData)}
        ${ordered.map(term => {
            let pts = 0, cr = 0;
            term.rows.forEach(r => { if (r.grade_point !== null) { pts += r.grade_point * r.credits; cr += Number(r.credits); } });
            return `
                <div class="panel">
                    <div class="section-head">
                        <h3>${escapeHtml(term.name)}</h3>
                        <span class="tag tag--purple">Term GPA ${cr ? (pts / cr).toFixed(2) : "-"}</span>
                    </div>
                    <div class="table-wrap"><table>
                        <thead><tr><th>Course</th><th class="num">Credits</th><th class="num">Score</th><th>Grade</th><th class="num">Grade point</th><th>Status</th></tr></thead>
                        <tbody>
                            ${term.rows.sort((a, b) => a.code.localeCompare(b.code)).map(r => `
                                <tr>
                                    <td><button class="link-btn" data-action="viewCourse" data-course-id="${r.course_id}" data-tab="grades">${escapeHtml(r.code)}</button> ${escapeHtml(r.title)}</td>
                                    <td class="num">${fmtNumber(r.credits, 1)}</td>
                                    <td class="num">${r.percentage !== null ? fmtNumber(r.percentage, 1) + "%" : "-"}</td>
                                    <td>${r.letter ? escapeHtml(r.letter) : "-"}</td>
                                    <td class="num">${r.grade_point !== null ? Number(r.grade_point).toFixed(2) : "-"}</td>
                                    <td>${r.graded_items ? `<span class="badge badge--graded">${r.graded_items} released</span>` : '<span class="badge badge--not-started">Pending</span>'}</td>
                                </tr>`).join("")}
                        </tbody>
                    </table></div>
                </div>`;
        }).join("")}`;
}
