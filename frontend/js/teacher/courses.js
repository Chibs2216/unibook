let teacherCourses = [];
let teacherTerms = [];
let builderCourseId = "";
let builderModules = [];

const MATERIAL_MIME_BY_EXT = {
    pdf: "application/pdf", doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ppt: "application/vnd.ms-powerpoint",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    txt: "text/plain", md: "text/markdown", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
    webp: "image/webp", mp4: "video/mp4", webm: "video/webm"
};
const MATERIAL_MAX_BYTES = 52428800;

function materialMimeType(file) {
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    return MATERIAL_MIME_BY_EXT[ext] || "";
}

function materialKindFor(mime) {
    if (mime === "application/pdf") return "pdf";
    if (mime.startsWith("video/")) return "video";
    if (mime.startsWith("image/")) return "other";
    return "document";
}

async function loadTeacherCourses() {
    const list = document.querySelector(".teacher-course-list");
    if (!list) return;
    list.innerHTML = loadingHtml("Loading courses...");
    const [{ data: courses, error }, { data: terms }] = await Promise.all([
        sb.from("courses").select("id,code,title,description,term_id,term:terms(name),enrollments(count)")
            .eq("teacher_id", currentAccount.id).order("code"),
        sb.from("terms").select("id,name,is_current").order("starts_on", { ascending: false })
    ]);
    if (error) { list.innerHTML = errorHtml(friendlyError(error), "reloadCourses"); return; }
    teacherCourses = courses || [];
    teacherTerms = terms || [];
    list.innerHTML = teacherCourses.map(course => {
        const students = course.enrollments?.[0]?.count || 0;
        return `<div class="list-row-wrapper">
            <button class="list-row-main" data-action="editCourse" data-course-id="${course.id}">
                <div class="title">${escapeHtml(course.code)} — ${escapeHtml(course.title)}</div>
                <div class="meta">${escapeHtml(course.term?.name || "No term")} • ${students} student${students === 1 ? "" : "s"}</div>
            </button>${icon("edit", "icon-sm")}</div>`;
    }).join("") || emptyStateHtml("No courses yet", "Add a course to start building its content.", "courses");
}

function fillTermSelect(selected) {
    const select = document.getElementById("courseTerm");
    select.innerHTML = `<option value="">No term</option>` + teacherTerms.map(term =>
        `<option value="${term.id}">${escapeHtml(term.name)}</option>`).join("");
    const current = teacherTerms.find(term => term.is_current);
    select.value = selected !== undefined ? (selected || "") : (current ? current.id : "");
}

function openCourseForm(mode, course) {
    const form = document.querySelector(".course-builder-form");
    if (!form) return;
    course = course || {};
    form.dataset.editingCourseId = course.id || "";
    form.querySelector(".course-form-title").textContent = mode === "add" ? "Add Course" : "Edit Course";
    document.getElementById("courseCode").value = course.code || "";
    document.getElementById("courseTitle").value = course.title || "";
    document.getElementById("courseDescription").value = course.description || "";
    fillTermSelect(mode === "add" ? undefined : course.term_id);
    form.classList.remove("hidden");
    if (mode === "add") hideCourseContentBuilder();
    else openCourseContentBuilder(course.id);
    form.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function editTeacherCourse(element) {
    const course = teacherCourses.find(item => item.id === element.dataset.courseId);
    if (course) openCourseForm("edit", course);
}

async function saveTeacherCourse(button) {
    const form = document.querySelector(".course-builder-form");
    const code = document.getElementById("courseCode").value.trim();
    const title = document.getElementById("courseTitle").value.trim();
    const description = document.getElementById("courseDescription").value.trim();
    const termId = document.getElementById("courseTerm").value || null;
    if (!code || !title) return showToast("Course code and title are required.", "error");
    const editingId = form.dataset.editingCourseId;
    await withBusy(button, async () => {
        const fields = { code, title, description, term_id: termId };
        const query = editingId
            ? sb.from("courses").update(fields).eq("id", editingId).select("id").single()
            : sb.from("courses").insert({ ...fields, teacher_id: currentAccount.id }).select("id").single();
        const { data, error } = await query;
        if (error) return showToast(friendlyError(error), "error");
        showToast(editingId ? "Course updated." : "Course added.", "success");
        await loadTeacherCourses();
        if (!editingId) {
            form.dataset.editingCourseId = data.id;
            form.querySelector(".course-form-title").textContent = "Edit Course";
            openCourseContentBuilder(data.id);
        }
    });
}

function hideCourseContentBuilder() {
    builderCourseId = "";
    document.querySelector(".course-content-builder")?.classList.add("hidden");
}

function cancelTeacherCourse() {
    document.querySelector(".course-builder-form")?.classList.add("hidden");
    hideCourseContentBuilder();
}

async function openCourseContentBuilder(courseId) {
    builderCourseId = courseId;
    document.querySelector(".course-content-builder")?.classList.remove("hidden");
    await reloadCourseContent();
}

async function reloadCourseContent() {
    const courseId = builderCourseId;
    if (!courseId) return;
    const [modules, materials, assignments] = await Promise.all([
        sb.from("course_modules").select("id,title,position").eq("course_id", courseId).order("position").order("created_at"),
        sb.from("materials").select("id,title,kind,module_id,storage_path,external_url,size_bytes").eq("course_id", courseId).order("created_at"),
        sb.from("assignments").select("id,title,kind,due_at,max_points").eq("course_id", courseId).order("due_at", { nullsFirst: false })
    ]);
    if (courseId !== builderCourseId) return;
    const failed = modules.error || materials.error || assignments.error;
    if (failed) return showToast(friendlyError(failed), "error");
    builderModules = modules.data || [];
    const root = document.querySelector(".course-content-builder");
    root.querySelector(".course-modules-list").innerHTML = builderModules.map(item => `
        <div class="list-row-wrapper"><div class="list-row-main"><div class="title">${escapeHtml(item.title)}</div></div>
        <button class="btn btn-ghost btn-sm" data-action="deleteModule" data-id="${item.id}" aria-label="Delete module">${icon("trash", "icon-sm")}</button></div>`).join("")
        || `<p class="muted small">No modules yet.</p>`;
    document.getElementById("materialModule").innerHTML = `<option value="">No module</option>` +
        builderModules.map(item => `<option value="${item.id}">${escapeHtml(item.title)}</option>`).join("");
    const moduleName = new Map(builderModules.map(item => [item.id, item.title]));
    root.querySelector(".course-materials-list").innerHTML = (materials.data || []).map(item => `
        <div class="list-row-wrapper"><div class="list-row-main"><div class="title">${escapeHtml(item.title)}</div>
        <div class="meta">${escapeHtml(capitalize(item.kind))}${item.module_id && moduleName.get(item.module_id) ? " · " + escapeHtml(moduleName.get(item.module_id)) : ""}${item.size_bytes ? " · " + fmtBytes(item.size_bytes) : ""}</div></div>
        <button class="btn btn-ghost btn-sm" data-action="deleteMaterial" data-id="${item.id}" data-path="${escapeHtml(item.storage_path || "")}" aria-label="Delete material">${icon("trash", "icon-sm")}</button></div>`).join("")
        || `<p class="muted small">No materials yet.</p>`;
    root.querySelector(".course-assignments-list").innerHTML = (assignments.data || []).map(item => `
        <div class="list-row-wrapper"><div class="list-row-main"><div class="title">${escapeHtml(item.title)}</div>
        <div class="meta">${escapeHtml(KIND_LABELS[item.kind] || item.kind)} · ${escapeHtml(fmtNumber(item.max_points, 2))} pts · ${item.due_at ? escapeHtml(fmtDateTime(item.due_at)) : "No due date"}</div></div>
        <button class="btn btn-ghost btn-sm" data-action="deleteAssignment" data-id="${item.id}" aria-label="Delete assignment">${icon("trash", "icon-sm")}</button></div>`).join("")
        || `<p class="muted small">No assignments yet.</p>`;
}

async function addCourseModule(button) {
    const input = document.getElementById("moduleTitle");
    const title = input.value.trim();
    if (!builderCourseId || !title) return showToast("Enter a module title.", "error");
    const position = builderModules.reduce((max, item) => Math.max(max, item.position), -1) + 1;
    await withBusy(button, async () => {
        const { error } = await sb.from("course_modules").insert({ course_id: builderCourseId, title, position });
        if (error) return showToast(friendlyError(error), "error");
        input.value = "";
        await reloadCourseContent();
    });
}

async function deleteCourseModule(element) {
    if (!await confirmDialog("Delete module", "Materials in this module are kept but become unassigned.", "Delete", true)) return;
    const { error } = await sb.from("course_modules").delete().eq("id", element.dataset.id);
    if (error) return showToast(friendlyError(error), "error");
    await reloadCourseContent();
}

function materialFields() {
    return {
        title: document.getElementById("materialTitle").value.trim(),
        moduleId: document.getElementById("materialModule").value || null
    };
}

async function uploadCourseMaterial(file) {
    if (!builderCourseId) return showToast("Open a course first.", "error");
    const mime = materialMimeType(file);
    if (!mime) return showToast("That file type is not supported.", "error");
    if (file.size > MATERIAL_MAX_BYTES) return showToast("Files must be 50 MB or smaller.", "error");
    const { title, moduleId } = materialFields();
    const safeName = file.name.replace(/[^A-Za-z0-9._-]+/g, "_");
    const path = `${builderCourseId}/${crypto.randomUUID()}-${safeName}`;
    const zone = document.getElementById("materialDropzone");
    zone.setAttribute("aria-busy", "true");
    try {
        const { error: uploadError } = await sb.storage.from("course-materials").upload(path, file, { contentType: mime });
        if (uploadError) return showToast(friendlyError(uploadError), "error");
        const { error } = await sb.from("materials").insert({
            course_id: builderCourseId, module_id: moduleId, title: title || file.name,
            kind: materialKindFor(mime), storage_path: path, mime_type: mime, size_bytes: file.size
        });
        if (error) {
            await sb.storage.from("course-materials").remove([path]);
            return showToast(friendlyError(error), "error");
        }
        document.getElementById("materialTitle").value = "";
        showToast("Material uploaded.", "success");
        await reloadCourseContent();
    } finally {
        zone.removeAttribute("aria-busy");
    }
}

async function addMaterialLink(button) {
    const url = document.getElementById("materialUrl").value.trim();
    const { title, moduleId } = materialFields();
    if (!builderCourseId) return;
    if (!/^https?:\/\//i.test(url)) return showToast("Enter a link starting with http:// or https://", "error");
    await withBusy(button, async () => {
        const { error } = await sb.from("materials").insert({
            course_id: builderCourseId, module_id: moduleId, title: title || url, kind: "link", external_url: url
        });
        if (error) return showToast(friendlyError(error), "error");
        document.getElementById("materialUrl").value = "";
        document.getElementById("materialTitle").value = "";
        await reloadCourseContent();
    });
}

async function deleteCourseMaterial(element) {
    if (!await confirmDialog("Delete material", "Students will no longer see this material.", "Delete", true)) return;
    const { error } = await sb.from("materials").delete().eq("id", element.dataset.id);
    if (error) return showToast(friendlyError(error), "error");
    if (element.dataset.path) await sb.storage.from("course-materials").remove([element.dataset.path]);
    await reloadCourseContent();
}

async function addCourseAssignment(form) {
    if (!builderCourseId) return;
    const title = document.getElementById("assignmentTitle").value.trim();
    const points = Number(document.getElementById("assignmentPoints").value);
    const due = document.getElementById("assignmentDue").value;
    if (!title) return showToast("Enter an assignment title.", "error");
    if (!Number.isFinite(points) || points <= 0) return showToast("Max points must be greater than zero.", "error");
    await withBusy(form.querySelector("button[type=submit]"), async () => {
        const { error } = await sb.from("assignments").insert({
            course_id: builderCourseId, title, kind: document.getElementById("assignmentKind").value,
            description: document.getElementById("assignmentDescription").value.trim(),
            due_at: due ? new Date(due).toISOString() : null, max_points: points
        });
        if (error) return showToast(friendlyError(error), "error");
        form.reset();
        document.getElementById("assignmentPoints").value = 100;
        showToast("Assignment added.", "success");
        await reloadCourseContent();
    });
}

async function deleteCourseAssignment(element) {
    if (!await confirmDialog("Delete assignment", "This also deletes every student submission and grade for it. This cannot be undone.", "Delete", true)) return;
    const { error } = await sb.from("assignments").delete().eq("id", element.dataset.id);
    if (error) return showToast(friendlyError(error), "error");
    await reloadCourseContent();
}

document.addEventListener("change", event => {
    if (event.target.id !== "materialFile") return;
    const file = event.target.files[0];
    event.target.value = "";
    if (file) uploadCourseMaterial(file);
});

document.addEventListener("dragover", event => {
    const zone = event.target.closest && event.target.closest("#materialDropzone");
    if (!zone) return;
    event.preventDefault();
    zone.classList.add("dropzone-active");
});
document.addEventListener("dragleave", event => {
    const zone = event.target.closest && event.target.closest("#materialDropzone");
    if (zone) zone.classList.remove("dropzone-active");
});
document.addEventListener("drop", event => {
    const zone = event.target.closest && event.target.closest("#materialDropzone");
    if (!zone) return;
    event.preventDefault();
    zone.classList.remove("dropzone-active");
    const file = event.dataTransfer.files[0];
    if (file) uploadCourseMaterial(file);
});
document.addEventListener("keydown", event => {
    if ((event.key === "Enter" || event.key === " ") && event.target.id === "materialDropzone") {
        event.preventDefault();
        document.getElementById("materialFile").click();
    }
});

registerActions({
    newCourse: () => openCourseForm("add"),
    editCourse: editTeacherCourse,
    saveCourse: element => saveTeacherCourse(element),
    cancelCourse: cancelTeacherCourse,
    reloadCourses: loadTeacherCourses,
    addModule: element => addCourseModule(element),
    deleteModule: deleteCourseModule,
    addMaterialLink: element => addMaterialLink(element),
    deleteMaterial: deleteCourseMaterial,
    pickMaterialFile: () => document.getElementById("materialFile").click(),
    addAssignment: addCourseAssignment,
    deleteAssignment: deleteCourseAssignment
});

registerPages({ courses: loadTeacherCourses });
