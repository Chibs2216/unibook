let enrollmentsCache = null;
let assignmentsCache = null;
let openCourse = null;
let openAssignmentId = null;
let hostelProfile = null;
let openConnectionId = null;
let chatChannel = null;

const AI_MODEL_CHOICES = [
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "Best quality, slowest" },
    { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", hint: "Balanced" },
    { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite", hint: "Fastest, cheapest" }
];
const AI_MODEL_KEY = "unibook.aiModel";
const AI_MODEL_DEFAULT = "gemini-2.5-flash";

function getAiModel() {
    let saved = null;
    try { saved = localStorage.getItem(AI_MODEL_KEY); } catch (e) {  }
    return AI_MODEL_CHOICES.some(m => m.id === saved) ? saved : AI_MODEL_DEFAULT;
}

function aiModelLabel(id) {
    const found = AI_MODEL_CHOICES.find(m => m.id === id);
    return found ? found.label : String(id || "");
}

function aiModelOptionsHtml() {
    const current = getAiModel();
    return AI_MODEL_CHOICES.map(m =>
        `<option value="${escapeHtml(m.id)}"${m.id === current ? " selected" : ""}>${escapeHtml(m.label)} (${escapeHtml(m.hint)})</option>`).join("");
}

function aiModelSelectHtml(extraClass) {
    return `<select class="field ai-model-select ${extraClass || ""}" aria-label="AI model" title="AI model" style="width:auto;max-width:100%;">${aiModelOptionsHtml()}</select>`;
}

function fillAiModelSelects() {
    document.querySelectorAll("select.ai-model-select").forEach(sel => {
        if (!sel.options.length) sel.innerHTML = aiModelOptionsHtml();
        sel.value = getAiModel();
    });
}

document.addEventListener("change", (e) => {
    if (!e.target.classList || !e.target.classList.contains("ai-model-select")) return;
    if (!AI_MODEL_CHOICES.some(m => m.id === e.target.value)) return;
    try { localStorage.setItem(AI_MODEL_KEY, e.target.value); } catch (err) {  }
    fillAiModelSelects();
});

const SUBMISSION_MAX_BYTES = 25 * 1024 * 1024;
const SUBMISSION_TYPES = [
    "application/pdf", "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/zip", "application/x-zip-compressed",
    "text/plain", "text/markdown", "image/png", "image/jpeg", "image/webp"
];

const LIFESTYLE_LABELS = { quiet: "Quiet", balanced: "Balanced", social: "Social" };
const SLEEP_LABELS = { early: "Early riser", flexible: "Flexible", late: "Night owl" };
const GENDER_LABELS = { male: "Male", female: "Female", other: "Other", prefer_not_to_say: "Prefer not to say" };

async function loadEnrollments(force) {
    if (enrollmentsCache && !force) return enrollmentsCache;
    const { data, error } = await sb
        .from("enrollments")
        .select("section, course:courses(id, code, title, description, syllabus, credits, term:terms(id, name, is_current, starts_on), teacher:profiles!courses_teacher_id_fkey(full_name, email))")
        .eq("student_id", currentAccount.id);
    if (error) throw error;
    enrollmentsCache = (data || []).filter(e => e.course);
    enrollmentsCache.sort((a, b) => (b.course.term?.starts_on || "").localeCompare(a.course.term?.starts_on || "") || a.course.code.localeCompare(b.course.code));
    return enrollmentsCache;
}

function one(value) {
    return Array.isArray(value) ? (value[0] || null) : (value || null);
}

async function loadAssignments(force) {
    if (assignmentsCache && !force) return assignmentsCache;
    const { data, error } = await sb
        .from("assignments")
        .select("id, title, description, kind, due_at, max_points, rubric, allow_late, course:courses(id, code, title), submissions(id, status, body, file_paths, submitted_at, grades(score, feedback, rubric_scores, released_at))")
        .order("due_at", { ascending: true, nullsFirst: false });
    if (error) throw error;
    assignmentsCache = (data || []).map(a => {
        const submission = one(a.submissions);
        const grade = submission ? one(submission.grades) : null;
        return Object.assign(a, { submission, grade });
    });
    return assignmentsCache;
}

function assignmentState(a) {
    if (a.grade && a.grade.released_at) return { key: "graded", label: "Graded", badge: "graded" };
    if (a.submission) return { key: "submitted", label: a.submission.status === "submitted" ? "Submitted" : "Awaiting grade", badge: "submitted" };
    if (a.due_at && new Date(a.due_at) < new Date()) return { key: "todo", label: "Overdue", badge: "danger" };
    return { key: "todo", label: "Not started", badge: "not-started" };
}
