
let studyHistory = [];
let studyMaterialsCache = {};
let studyAttachment = null;
let studyPending = false;
let studyError = null;
let studyRun = 0;
let studyDragDepth = 0;

const STUDY_WELCOME = "Hi! I'm your study helper. Pick a course or a material above, attach a PDF, or just ask me anything about your studies.";
const STUDY_MAX_PDF_BYTES = 5 * 1024 * 1024;
const STUDY_INPUT_MAX_HEIGHT = 160;
const STUDY_KNOWN_ERROR_CODES = ["ai_disabled", "ai_unavailable", "ai_busy", "rate_limited", "unsupported", "mfa_required", "invalid_model", "bad_attachment", "too_large"];

function studyContext() {
    return {
        courseId: document.getElementById("studyCourse").value || null,
        materialId: document.getElementById("studyMaterial").value || null
    };
}

function studySuggestions() {
    const context = studyContext();
    if (context.materialId) {
        return ["Summarize this material", "Quiz me with 5 questions", "Explain the key concepts simply", "Make a study plan"];
    }
    if (studyAttachment) {
        return ["Summarize this PDF", "Quiz me with 5 questions", "Explain the key concepts simply", "Make a study plan"];
    }
    return ["Help me plan my study week", "Give me effective revision techniques", "Quiz me with 5 questions", "Explain a concept I find difficult"];
}

function studyTime(ts) {
    return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function studyInline(escaped) {
    return escaped
        .replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>")
        .replace(/`([^`\n]+)`/g, "<code>$1</code>");
}

function formatStudyReply(text) {
    const lines = escapeHtml(String(text || "")).replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let para = [];
    let list = null;

    const flushPara = () => {
        if (para.length) out.push("<p>" + para.map(studyInline).join("<br>") + "</p>");
        para = [];
    };
    const flushList = () => {
        if (list) {
            const start = list.tag === "ol" && list.start > 1 ? ` start="${list.start}"` : "";
            out.push(`<${list.tag}${start}>` + list.items.map(i => `<li>${studyInline(i)}</li>`).join("") + `</${list.tag}>`);
        }
        list = null;
    };

    lines.forEach(line => {
        const bullet = line.match(/^\s*[-*•]\s+(.+)$/);
        const numbered = line.match(/^\s*(\d{1,3})[.)]\s+(.+)$/);
        const heading = line.match(/^\s*#{1,6}\s+(.+)$/);
        if (bullet || numbered) {
            flushPara();
            const tag = bullet ? "ul" : "ol";
            if (!list || list.tag !== tag) {
                flushList();
                list = { tag, items: [], start: numbered ? parseInt(numbered[1], 10) : 1 };
            }
            list.items.push(bullet ? bullet[1] : numbered[2]);
        } else if (!line.trim()) {
            flushPara();
            flushList();
        } else if (heading) {
            flushPara();
            flushList();
            out.push("<p><strong>" + studyInline(heading[1]) + "</strong></p>");
        } else {
            flushList();
            para.push(line.trim());
        }
    });
    flushPara();
    flushList();
    return out.join("");
}

function studyAvatar(kind) {
    return `<div class="study-avatar study-avatar--${kind}" aria-hidden="true">${kind === "ai" ? icon("ai") : icon("users")}</div>`;
}

function studyUserRow(text, ts) {
    return `<div class="study-row study-row--user">
        <div class="study-bubble study-bubble--user">
            <div class="study-meta"><span class="study-name">You</span><span class="study-time">${escapeHtml(studyTime(ts))}</span></div>
            <div class="study-body study-body--plain">${escapeHtml(text)}</div>
        </div>
        ${studyAvatar("user")}
    </div>`;
}

function studyAiRow(html, options) {
    options = options || {};
    const model = options.model ? `<span class="study-model-note">${escapeHtml(aiModelLabel(options.model))}</span>` : "";
    const time = options.ts ? `<span class="study-time">${escapeHtml(studyTime(options.ts))}</span>` : "";
    const copy = options.copyIndex !== undefined
        ? `<div class="study-actions"><button type="button" class="btn btn-ghost btn-sm" data-study-copy="${options.copyIndex}">${icon("copy", "icon-sm")}<span>Copy</span></button></div>`
        : "";
    return `<div class="study-row study-row--ai">
        ${studyAvatar("ai")}
        <div class="study-bubble study-bubble--ai">
            <div class="study-meta"><span class="study-name">AI study helper</span>${model}${time}</div>
            <div class="study-body">${html}</div>
            ${copy}
        </div>
    </div>`;
}

function renderStudyChat() {
    const log = document.getElementById("studyChatLog");
    const rows = [studyAiRow(`<p>${escapeHtml(STUDY_WELCOME)}</p>`)];

    studyHistory.forEach((m, index) => {
        rows.push(m.role === "user"
            ? studyUserRow(m.content, m.ts)
            : studyAiRow(formatStudyReply(m.content), { model: m.model, ts: m.ts, copyIndex: index }));
    });

    if (studyPending) {
        rows.push(`<div class="study-row study-row--ai" role="status" aria-label="The helper is typing">
            ${studyAvatar("ai")}
            <div class="study-bubble study-bubble--ai study-bubble--typing"><span class="study-dot"></span><span class="study-dot"></span><span class="study-dot"></span></div>
        </div>`);
    }

    if (studyError) {
        rows.push(studyUserRow(studyError.text, studyError.ts));
        rows.push(`<div class="study-row study-row--ai">
            ${studyAvatar("ai")}
            <div class="study-bubble study-bubble--error" role="alert">
                <div class="study-error-text">${icon("alert", "icon-sm")}<span>${escapeHtml(studyError.message)}</span></div>
                <div class="study-actions"><button type="button" class="btn btn-ghost btn-sm" data-study-retry>${icon("refresh", "icon-sm")}<span>Retry</span></button></div>
            </div>
        </div>`);
    }

    if (!studyHistory.length && !studyPending && !studyError) {
        rows.push(`<div class="study-suggest" role="group" aria-label="Suggested prompts">${studySuggestions().map(s =>
            `<button type="button" class="study-suggest-btn" data-study-suggest="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join("")}</div>`);
    }

    log.innerHTML = rows.join("");
    log.scrollTop = log.scrollHeight;
}

function renderStudyChips() {
    const row = document.getElementById("studyChips");
    if (!studyAttachment) {
        row.hidden = true;
        row.innerHTML = "";
        return;
    }
    row.hidden = false;
    row.innerHTML = `<span class="study-chip">
        ${icon("materials", "icon-sm")}
        <span class="study-chip-name" title="${escapeHtml(studyAttachment.name)}">${escapeHtml(studyAttachment.name)}</span>
        <span class="study-chip-size">${escapeHtml(fmtBytes(studyAttachment.size))}</span>
        <button type="button" class="study-chip-remove" data-study-remove aria-label="Remove attached PDF"${studyPending ? " disabled" : ""}>${icon("x", "icon-sm")}</button>
    </span>`;
}

function renderStudyControls() {
    const input = document.getElementById("studyInput");
    const send = document.getElementById("studySend");
    input.disabled = studyPending;
    send.disabled = studyPending;
    send.setAttribute("aria-busy", studyPending ? "true" : "false");
    document.getElementById("studyAttachBtn").disabled = studyPending;
    renderStudyChips();
}

function setStudyAttachError(message) {
    const el = document.getElementById("studyAttachError");
    el.textContent = message || "";
    el.hidden = !message;
}

function resizeStudyInput() {
    const input = document.getElementById("studyInput");
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, STUDY_INPUT_MAX_HEIGHT) + "px";
}

function resetStudyConversation() {
    studyRun++;
    studyHistory = [];
    studyError = null;
    studyPending = false;
}

function clearStudyChat() {
    resetStudyConversation();
    studyAttachment = null;
    setStudyAttachError("");
    document.getElementById("studyFile").value = "";
    renderStudyControls();
    renderStudyChat();
}

function readStudyFile(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const result = String(reader.result || "");
            const comma = result.indexOf(",");
            resolve(comma === -1 ? "" : result.slice(comma + 1));
        };
        reader.onerror = () => reject(reader.error || new Error("read failed"));
        reader.readAsDataURL(file);
    });
}

async function attachStudyFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length || studyPending) return;
    setStudyAttachError("");
    if (files.length > 1) {
        setStudyAttachError("Attach one PDF at a time.");
        return;
    }
    const file = files[0];
    const isPdf = /\.pdf$/i.test(file.name) && (!file.type || file.type === "application/pdf");
    if (!isPdf) {
        setStudyAttachError("Only PDF files can be attached. Choose a file ending in .pdf.");
        return;
    }
    if (!file.size) {
        setStudyAttachError("That file is empty.");
        return;
    }
    if (file.size > STUDY_MAX_PDF_BYTES) {
        setStudyAttachError(`That PDF is ${fmtBytes(file.size)}. The limit is ${fmtBytes(STUDY_MAX_PDF_BYTES)}.`);
        return;
    }
    let data;
    try {
        data = await readStudyFile(file);
    } catch (e) {
        setStudyAttachError("We couldn't read that file. Try again or pick a different one.");
        return;
    }
    let looksLikePdf = false;
    try { looksLikePdf = atob(data.slice(0, 8)).slice(0, 5) === "%PDF-"; } catch (e) { looksLikePdf = false; }
    if (!looksLikePdf) {
        setStudyAttachError("That file doesn't look like a valid PDF.");
        return;
    }
    studyAttachment = { name: file.name, size: file.size, data_base64: data };
    renderStudyChips();
    if (!studyHistory.length) renderStudyChat();
    document.getElementById("studyInput").focus();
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
        resetStudyConversation();
        await fillStudyMaterials(courseSelect.value, options.materialId);
    } else if (!document.getElementById("studyMaterial").options.length || courseSelect.value === "") {
        await fillStudyMaterials(courseSelect.value, null);
    }
    fillAiModelSelects();
    renderStudyControls();
    renderStudyChat();
    document.getElementById("studyInput").focus();
}

async function runStudyRequest() {
    const run = ++studyRun;
    const context = studyContext();
    const payload = {
        messages: studyHistory.map(m => ({ role: m.role, content: m.content })),
        course_id: context.courseId,
        material_id: context.materialId,
        model: getAiModel()
    };
    if (studyAttachment) {
        payload.attachment = { name: studyAttachment.name, mime: "application/pdf", data_base64: studyAttachment.data_base64 };
    }

    studyPending = true;
    renderStudyControls();
    renderStudyChat();

    let result = null;
    let failure = null;
    try {
        result = await callFunction("study-chat", payload);
    } catch (err) {
        failure = err;
    }
    if (run !== studyRun) return;

    studyPending = false;
    if (failure) {
        const failed = studyHistory.pop();
        studyError = {
            text: failed.content,
            ts: failed.ts,
            message: STUDY_KNOWN_ERROR_CODES.includes(failure.code)
                ? failure.message
                : "The helper couldn't answer: " + friendlyError(failure)
        };
    } else {
        studyHistory.push({ role: "assistant", content: result.reply, model: result.model || null, ts: Date.now() });
    }
    renderStudyControls();
    renderStudyChat();
    document.getElementById("studyInput").focus();
}

async function sendStudyMessage(form, presetText) {
    if (studyPending) return;
    const input = document.getElementById("studyInput");
    const fromInput = typeof presetText !== "string";
    const text = (fromInput ? input.value : presetText).trim();
    if (!text) return;

    studyError = null;
    studyHistory.push({ role: "user", content: text, ts: Date.now() });
    if (fromInput) {
        input.value = "";
        resizeStudyInput();
    }
    await runStudyRequest();
}

async function retryStudyMessage() {
    if (studyPending || !studyError) return;
    const failed = studyError;
    studyError = null;
    studyHistory.push({ role: "user", content: failed.text, ts: Date.now() });
    await runStudyRequest();
}

async function copyStudyReply(button) {
    const message = studyHistory[Number(button.dataset.studyCopy)];
    if (!message) return;
    let copied = false;
    try {
        await navigator.clipboard.writeText(message.content);
        copied = true;
    } catch (e) {
        const area = document.createElement("textarea");
        area.value = message.content;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        try { copied = document.execCommand("copy"); } catch (err) { copied = false; }
        area.remove();
    }
    const label = button.querySelector("span");
    label.textContent = copied ? "Copied" : "Copy failed";
    setTimeout(() => { label.textContent = "Copy"; }, 1600);
}

document.addEventListener("click", (e) => {
    const target = e.target.closest("[data-study-copy], [data-study-retry], [data-study-suggest], [data-study-remove], #studyAttachBtn");
    if (!target) return;
    if (target.id === "studyAttachBtn") {
        document.getElementById("studyFile").click();
    } else if (target.hasAttribute("data-study-copy")) {
        copyStudyReply(target);
    } else if (target.hasAttribute("data-study-retry")) {
        retryStudyMessage();
    } else if (target.hasAttribute("data-study-suggest")) {
        sendStudyMessage(null, target.dataset.studySuggest);
    } else if (target.hasAttribute("data-study-remove") && !studyPending) {
        studyAttachment = null;
        setStudyAttachError("");
        document.getElementById("studyFile").value = "";
        renderStudyChips();
        if (!studyHistory.length) renderStudyChat();
    }
});

document.addEventListener("keydown", (e) => {
    if (e.target.id !== "studyInput" || e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    e.target.form.requestSubmit();
});

document.addEventListener("input", (e) => {
    if (e.target.id === "studyInput") resizeStudyInput();
});

document.addEventListener("change", (e) => {
    if (e.target.id === "studyCourse") {
        resetStudyConversation();
        renderStudyControls();
        fillStudyMaterials(e.target.value, null).then(() => renderStudyChat());
    }
    if (e.target.id === "studyMaterial") {
        resetStudyConversation();
        renderStudyControls();
        renderStudyChat();
    }
    if (e.target.id === "studyFile") {
        attachStudyFiles(e.target.files).then(() => { e.target.value = ""; });
    }
});

function studyDragHasFiles(e) {
    return e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
}

document.addEventListener("dragenter", (e) => {
    const zone = e.target.closest && e.target.closest("#studyDrop");
    if (!zone || !studyDragHasFiles(e)) return;
    e.preventDefault();
    studyDragDepth++;
    zone.classList.add("is-dragging");
});

document.addEventListener("dragover", (e) => {
    const zone = e.target.closest && e.target.closest("#studyDrop");
    if (!zone || !studyDragHasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = studyPending ? "none" : "copy";
});

document.addEventListener("dragleave", (e) => {
    const zone = e.target.closest && e.target.closest("#studyDrop");
    if (!zone) return;
    studyDragDepth = Math.max(0, studyDragDepth - 1);
    if (!studyDragDepth) zone.classList.remove("is-dragging");
});

document.addEventListener("drop", (e) => {
    const zone = e.target.closest && e.target.closest("#studyDrop");
    if (!zone) return;
    e.preventDefault();
    studyDragDepth = 0;
    zone.classList.remove("is-dragging");
    attachStudyFiles(e.dataTransfer.files);
});
