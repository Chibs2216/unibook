let catalogCourses = [];
let catalogDepartments = [];
let catalogTerms = [];
let catalogTeachers = [];

async function loadCatalogPage() {
    const list = document.querySelector(".admin-catalog-list");
    if (!list) return;
    list.innerHTML = loadingHtml("Loading courses...");
    const [coursesRes, deptRes, termRes, teacherRes] = await Promise.all([
        sb.from("courses").select("id,code,title,description,credits,is_published,department_id,term_id,teacher_id,department:departments(code),term:terms(name),teacher:profiles!courses_teacher_id_fkey(full_name,email)").order("code"),
        sb.from("departments").select("id,code,name").order("code"),
        sb.from("terms").select("id,name,starts_on,ends_on,is_current").order("starts_on", { ascending: false }),
        sb.from("profiles").select("id,full_name,email").eq("role", "teacher").eq("status", "active").order("full_name")
    ]);
    const failure = [coursesRes, deptRes, termRes].find(res => res.error);
    if (failure) { list.innerHTML = errorHtml(friendlyError(failure.error), "reloadCatalog"); return; }
    catalogCourses = coursesRes.data || [];
    catalogDepartments = deptRes.data || [];
    catalogTerms = termRes.data || [];
    catalogTeachers = teacherRes.data || [];
    renderCatalog();
    renderDepartments();
    renderTerms();
}

function renderCatalog() {
    const list = document.querySelector(".admin-catalog-list");
    list.innerHTML = catalogCourses.map(course => `
        <div class="list-row-wrapper">
            <button class="list-row-main" data-action="editCatalogCourse" data-course-id="${escapeHtml(course.id)}">
                <div class="title">${escapeHtml(course.code)} · ${escapeHtml(course.title)}${course.is_published ? "" : ' <span class="badge badge--not-started">Draft</span>'}</div>
                <div class="meta">${escapeHtml(course.department?.code || "No department")} • ${escapeHtml(course.term?.name || "No term")} • ${escapeHtml(course.teacher ? (course.teacher.full_name || course.teacher.email) : "No teacher")} • ${escapeHtml(fmtNumber(course.credits, 1))} credits</div>
            </button>
            <button class="btn btn-ghost btn-sm" data-action="openCourseRoster" data-course-id="${escapeHtml(course.id)}">${icon("users", "icon-sm")} Students</button>
            <button class="btn btn-ghost btn-sm" data-action="deleteCatalogCourse" data-course-id="${escapeHtml(course.id)}">${icon("trash", "icon-sm")} Delete</button>
        </div>`).join("") || emptyStateHtml("No courses yet", "Add the first course to the catalog.", "courses");
}

function renderDepartments() {
    document.querySelector(".admin-department-list").innerHTML = catalogDepartments.map(dept => `
        <div class="list-row-wrapper">
            <div class="list-row-main"><div class="title">${escapeHtml(dept.code)}</div><div class="meta">${escapeHtml(dept.name)}</div></div>
            <button class="btn btn-ghost btn-sm" data-action="deleteDepartment" data-dept-id="${escapeHtml(dept.id)}">${icon("trash", "icon-sm")} Delete</button>
        </div>`).join("") || emptyStateHtml("No departments", "Add a department to assign courses to.", "courses");
}

function renderTerms() {
    document.querySelector(".admin-term-list").innerHTML = catalogTerms.map(term => `
        <div class="list-row-wrapper">
            <div class="list-row-main"><div class="title">${escapeHtml(term.name)}${term.is_current ? ' <span class="badge badge--graded">Current</span>' : ""}</div><div class="meta">${escapeHtml(fmtDate(term.starts_on))} to ${escapeHtml(fmtDate(term.ends_on))}</div></div>
            ${term.is_current ? "" : `<button class="btn btn-ghost btn-sm" data-action="makeTermCurrent" data-term-id="${escapeHtml(term.id)}">Make current</button>`}
            <button class="btn btn-ghost btn-sm" data-action="deleteTerm" data-term-id="${escapeHtml(term.id)}">${icon("trash", "icon-sm")} Delete</button>
        </div>`).join("") || emptyStateHtml("No terms", "Add a term to assign courses to.", "calendar");
}

function optionsHtml(items, selected, label, blank) {
    return (blank ? `<option value="">${escapeHtml(blank)}</option>` : "")
        + items.map(item => `<option value="${escapeHtml(item.id)}" ${item.id === selected ? "selected" : ""}>${escapeHtml(label(item))}</option>`).join("");
}

function openCatalogForm(course) {
    const form = document.querySelector(".catalog-form");
    if (!form) return;
    form.dataset.editingCatalogId = course ? course.id : "";
    form.querySelector(".catalog-form-title").textContent = course ? "Edit Course" : "Add Course";
    document.getElementById("catalogCourseCode").value = course ? course.code : "";
    document.getElementById("catalogCourseTitle").value = course ? course.title : "";
    document.getElementById("catalogCourseCredits").value = course ? course.credits : 3;
    document.getElementById("catalogCourseDescription").value = course ? course.description || "" : "";
    document.getElementById("catalogCoursePublished").checked = course ? course.is_published : true;
    document.getElementById("catalogCourseDept").innerHTML = optionsHtml(catalogDepartments, course?.department_id, d => `${d.code} - ${d.name}`, "No department");
    const currentTerm = catalogTerms.find(term => term.is_current);
    document.getElementById("catalogCourseTerm").innerHTML = optionsHtml(catalogTerms, course ? course.term_id : currentTerm?.id, t => t.name, "No term");
    const teachers = catalogTeachers.slice();
    if (course?.teacher_id && !teachers.some(t => t.id === course.teacher_id)) {
        teachers.push({ id: course.teacher_id, full_name: course.teacher?.full_name, email: course.teacher?.email });
    }
    document.getElementById("catalogCourseTeacher").innerHTML = optionsHtml(teachers, course?.teacher_id, t => t.full_name || t.email, "Unassigned");
    form.classList.remove("hidden");
    form.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function editCatalogCourse(element) {
    const course = catalogCourses.find(item => item.id === element.dataset.courseId);
    if (course) openCatalogForm(course);
}

function cancelCatalogForm() {
    document.querySelector(".catalog-form").classList.add("hidden");
}

async function saveCatalogCourse(form) {
    const editingId = form.dataset.editingCatalogId;
    const record = {
        code: document.getElementById("catalogCourseCode").value.trim(),
        title: document.getElementById("catalogCourseTitle").value.trim(),
        credits: Number(document.getElementById("catalogCourseCredits").value),
        description: document.getElementById("catalogCourseDescription").value.trim(),
        department_id: document.getElementById("catalogCourseDept").value || null,
        term_id: document.getElementById("catalogCourseTerm").value || null,
        teacher_id: document.getElementById("catalogCourseTeacher").value || null,
        is_published: document.getElementById("catalogCoursePublished").checked
    };
    if (!record.code || !record.title) return showToast("Course code and title are required.", "error");
    await withBusy(form.querySelector('button[type="submit"]'), async () => {
        const { error } = editingId
            ? await sb.from("courses").update(record).eq("id", editingId)
            : await sb.from("courses").insert(record);
        if (error) return showToast(error.code === "23505" ? "That course code already exists in this term." : friendlyError(error), "error");
        showToast(editingId ? "Course updated" : "Course added");
        cancelCatalogForm();
        loadCatalogPage();
    });
}

async function deleteCatalogCourse(element) {
    const course = catalogCourses.find(item => item.id === element.dataset.courseId);
    if (!course) return;
    if (!await confirmDialog("Delete course", `<p>Delete ${escapeHtml(course.code)} · ${escapeHtml(course.title)}? Its enrollments, materials, assignments and submissions are deleted with it. This cannot be undone.</p>`, "Delete course", true)) return;
    const { error } = await sb.from("courses").delete().eq("id", course.id);
    if (error) return showToast(friendlyError(error), "error");
    showToast("Course deleted");
    loadCatalogPage();
}

async function addDepartment(form) {
    const code = document.getElementById("deptCode").value.trim().toUpperCase();
    const name = document.getElementById("deptName").value.trim();
    if (!code || !name) return;
    const { error } = await sb.from("departments").insert({ code, name });
    if (error) return showToast(friendlyError(error), "error");
    form.reset();
    showToast("Department added");
    loadCatalogPage();
}

async function deleteDepartment(element) {
    const dept = catalogDepartments.find(item => item.id === element.dataset.deptId);
    if (!dept || !await confirmDialog("Delete department", `<p>Delete ${escapeHtml(dept.code)} - ${escapeHtml(dept.name)}?</p>`, "Delete", true)) return;
    const { error } = await sb.from("departments").delete().eq("id", dept.id);
    if (error) return showToast(error.code === "23503" ? "Courses still use this department. Reassign or delete them first." : friendlyError(error), "error");
    showToast("Department deleted");
    loadCatalogPage();
}

async function addTerm(form) {
    const name = document.getElementById("termName").value.trim();
    const starts_on = document.getElementById("termStart").value;
    const ends_on = document.getElementById("termEnd").value;
    if (!name || !starts_on || !ends_on) return;
    if (ends_on <= starts_on) return showToast("The end date must be after the start date.", "error");
    const { error } = await sb.from("terms").insert({ name, starts_on, ends_on });
    if (error) return showToast(friendlyError(error), "error");
    form.reset();
    showToast("Term added");
    loadCatalogPage();
}

async function makeTermCurrent(element) {
    const clear = await sb.from("terms").update({ is_current: false }).eq("is_current", true);
    if (clear.error) return showToast(friendlyError(clear.error), "error");
    const { error } = await sb.from("terms").update({ is_current: true }).eq("id", element.dataset.termId);
    if (error) return showToast(friendlyError(error), "error");
    showToast("Current term updated");
    loadCatalogPage();
}

async function deleteTerm(element) {
    const term = catalogTerms.find(item => item.id === element.dataset.termId);
    if (!term || !await confirmDialog("Delete term", `<p>Delete ${escapeHtml(term.name)}?</p>`, "Delete", true)) return;
    const { error } = await sb.from("terms").delete().eq("id", term.id);
    if (error) return showToast(error.code === "23503" ? "Courses still use this term. Reassign or delete them first." : friendlyError(error), "error");
    showToast("Term deleted");
    loadCatalogPage();
}
