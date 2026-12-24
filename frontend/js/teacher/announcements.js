async function loadTeacherAnnouncementForm() {
    const select = document.getElementById("announcementAudience");
    if (!select) return;
    const { data, error } = await sb.from("courses").select("id,code,title").eq("teacher_id", currentAccount.id).order("code");
    if (error) return showToast(friendlyError(error), "error");
    select.innerHTML = (data || []).map(course => `<option value="${course.id}">${escapeHtml(course.code)} — ${escapeHtml(course.title)}</option>`).join("") || "<option value=\"\">No assigned courses</option>";
}

async function loadSentAnnouncements() {
    const root = document.querySelector(".announcements-sent");
    if (!root) return;
    root.innerHTML = loadingHtml("Loading announcements...");
    const { data, error } = await sb.from("announcements").select("id,title,body,section,send_email,created_at,course:courses(code)")
        .eq("author_id", currentAccount.id).order("created_at", { ascending: false }).limit(50);
    if (error) { root.innerHTML = errorHtml(friendlyError(error), "reloadAnnouncements"); return; }
    root.innerHTML = (data || []).map(item => `<div class="list-row-wrapper">
        <div class="list-row-main"><div class="title">${escapeHtml(item.title)}</div>
        <div class="meta">${escapeHtml(item.course?.code || "Everyone")}${item.section ? ` · Section ${escapeHtml(item.section)}` : ""} · ${escapeHtml(fmtDateTime(item.created_at))}${item.send_email ? " · Emailed" : ""}</div>
        <p class="announcement-text">${escapeHtml(item.body)}</p></div>
        <button class="btn btn-ghost btn-sm" data-action="deleteAnnouncement" data-id="${item.id}" aria-label="Delete ${escapeHtml(item.title)}">${icon("trash", "icon-sm")}</button></div>`).join("")
        || emptyStateHtml("Nothing sent yet", "Announcements you send appear here.", "megaphone");
}

async function deleteAnnouncement(element) {
    if (!await confirmDialog("Delete announcement", "<p>Remove this announcement from the course page? Notifications and emails already sent are not recalled.</p>", "Delete", true)) return;
    const { error } = await sb.from("announcements").delete().eq("id", element.dataset.id);
    if (error) return showToast(friendlyError(error), "error");
    showToast("Announcement deleted");
    loadSentAnnouncements();
}

async function sendTeacherAnnouncement() {
    const title = document.getElementById("announcementTitle").value.trim();
    const body = document.getElementById("announcementBody").value.trim();
    const courseId = document.getElementById("announcementAudience").value;
    if (!title || !body || !courseId) return showToast("Choose a course and enter a title and message.", "error");
    const { error } = await sb.from("announcements").insert({ title, body, course_id: courseId, author_id: currentAccount.id, send_email: document.getElementById("announcementEmail").checked });
    if (error) return showToast(friendlyError(error), "error");
    document.getElementById("announcementTitle").value = "";
    document.getElementById("announcementBody").value = "";
    showToast("Announcement sent");
    loadSentAnnouncements();
}
