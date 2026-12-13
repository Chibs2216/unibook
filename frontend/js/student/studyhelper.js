
let studyHistory = [];
let studyMaterialsCache = {};

const STUDY_WELCOME = "Hi! I'm your study helper. Pick a course or a material above if you want answers based on it, or just ask me anything about your studies.";

function studyContext() {
    return {
        courseId: document.getElementById("studyCourse").value || null,
        materialId: document.getElementById("studyMaterial").value || null
    };
}

function aiModelNote(model) {
    return model ? ` <span class="muted small">(${escapeHtml(aiModelLabel(model))})</span>` : "";
}

function renderStudyChat(pending) {
    const log = document.getElementById("studyChatLog");
    const rows = [`<div class="chat-msg ai"><span class="muted small">AI study helper</span><div class="chat-text">${escapeHtml(STUDY_WELCOME)}</div></div>`];
    studyHistory.forEach(m => {
        rows.push(m.role === "user"
            ? `<div class="chat-msg mine"><div class="chat-text">${escapeHtml(m.content)}</div></div>`
            : `<div class="chat-msg ai"><span class="muted small">AI study helper${aiModelNote(m.model)}</span><div class="chat-text">${escapeHtml(m.content)}</div></div>`);
    });
    if (pending) rows.push(`<div class="chat-msg ai"><span class="summary-loading">Thinking...</span></div>`);
    log.innerHTML = rows.join("");
    log.scrollTop = log.scrollHeight;
}

function appendStudyError(message) {
    const log = document.getElementById("studyChatLog");
    log.insertAdjacentHTML("beforeend", `<div class="banner banner--warning" role="alert">${icon("alert")}<span>${escapeHtml(message)}</span></div>`);
    log.scrollTop = log.scrollHeight;
}

async function fillStudyMaterials(courseId, selectedId) {
    const select = document.getElementById("studyMaterial");
    if (!courseId) {
        select.innerHTML = `<option value="">No material selected</option>`;
        select.disabled = true;
        return;
    }
    if (!studyMaterialsCache[courseId]) {
        const { data, error } = await sb.from("materials")
            .select("id, title, storage_path, mime_type, body_text")
            .eq("course_id", courseId).order("created_at");
        if (error) {
            showToast(friendlyError(error), "error");
            return;
        }
        studyMaterialsCache[courseId] = (data || []).filter(m =>
            m.body_text || (m.storage_path && (m.mime_type === "application/pdf" || (m.mime_type || "").startsWith("text/"))));
    }
    const items = studyMaterialsCache[courseId];
    select.innerHTML = `<option value="">${items.length ? "Whole course (no specific material)" : "No readable materials"}</option>` +
        items.map(m => `<option value="${m.id}">${escapeHtml(m.title)}</option>`).join("");
    select.disabled = !items.length;
    if (selectedId && items.find(m => m.id === selectedId)) select.value = selectedId;
}

async function loadStudyHelper(options) {
    options = options || {};
    const courseSelect = document.getElementById("studyCourse");
    let enrollments = [];
    try {
        enrollments = await loadEnrollments();
    } catch (e) {
        showToast(friendlyError(e), "error");
    }
    const previous = options.courseId || courseSelect.value;
    courseSelect.innerHTML = `<option value="">Any topic</option>` + enrollments.map(e =>
        `<option value="${e.course.id}">${escapeHtml(e.course.code)} ${escapeHtml(e.course.title)}</option>`).join("");
    if (previous && enrollments.find(e => e.course.id === previous)) courseSelect.value = previous;

    if (options.materialId) {
        studyHistory = [];
        await fillStudyMaterials(courseSelect.value, options.materialId);
    } else if (!document.getElementById("studyMaterial").options.length || courseSelect.value === "") {
        await fillStudyMaterials(courseSelect.value, null);
    }
    fillAiModelSelects();
    renderStudyChat(false);
    document.getElementById("studyInput").focus();
}

async function sendStudyMessage(form) {
    const input = document.getElementById("studyInput");
    const text = input.value.trim();
    if (!text) return;
    const context = studyContext();

    studyHistory.push({ role: "user", content: text });
    input.value = "";
    renderStudyChat(true);

    await withBusy(form.querySelector('button[type="submit"]'), async () => {
        try {
            const result = await callFunction("study-chat", {
                messages: studyHistory.map(m => ({ role: m.role, content: m.content })),
                course_id: context.courseId,
                material_id: context.materialId,
                model: getAiModel()
            });
            studyHistory.push({ role: "assistant", content: result.reply, model: result.model || null });
            renderStudyChat(false);
        } catch (err) {
            studyHistory.pop();
            input.value = text;
            renderStudyChat(false);
            appendStudyError(["ai_disabled", "ai_unavailable", "ai_busy", "rate_limited", "unsupported", "mfa_required", "invalid_model"].includes(err.code)
                ? err.message
                : "The helper couldn't answer: " + friendlyError(err));
        }
    });
}

document.addEventListener("change", (e) => {
    if (e.target.id === "studyCourse") {
        studyHistory = [];
        fillStudyMaterials(e.target.value, null).then(() => renderStudyChat(false));
    }
    if (e.target.id === "studyMaterial") {
        studyHistory = [];
        renderStudyChat(false);
    }
});
