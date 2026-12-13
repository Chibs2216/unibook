const LOG_PAGE_SIZE = 50;
const LOG_LABELS = {
    "user.created": "Account created",
    "user.role_changed": "Role changed",
    "user.status_changed": "Account status changed",
    "user.mfa_reset": "MFA reset by admin",
    "user.password_reset_sent": "Password reset email sent",
    "grade.released": "Grade released",
    "course.created": "Course created",
    "course.updated": "Course updated",
    "course.deleted": "Course deleted",
    "settings.updated": "System setting changed",
    "hostel.report_resolved": "Hostel report resolved",
    "hostel.report_dismissed": "Hostel report dismissed",
    "hostel.report_removed": "Hostel listing removed"
};
let logEntries = [];
let logCursor = null;

function logActionLabel(action) {
    if (LOG_LABELS[action]) return LOG_LABELS[action];
    const text = String(action || "event").replace(/[._]/g, " ");
    return capitalize(text);
}

function logDetailText(entry) {
    if (entry.source === "auth") return "";
    const d = entry.details || {};
    const parts = [];
    if (d.from !== undefined && d.to !== undefined) parts.push(`${d.from} to ${d.to}`);
    if (d.key) parts.push(d.key);
    if (d.email && entry.action !== "user.role_changed" && entry.action !== "user.status_changed") parts.push(d.email);
    if (d.code) parts.push(d.code + (d.title ? " " + d.title : ""));
    if (d.role) parts.push(d.role);
    if (entry.target_type === "app_setting" && entry.target_id) parts.unshift(entry.target_id);
    if (entry.target_type === "user" && d.email) parts.unshift(d.email);
    return parts.map(String).join(", ");
}

function renderLogs() {
    const root = document.querySelector(".admin-logs-table");
    if (!root) return;
    const source = document.getElementById("logSourceFilter").value;
    const rows = logEntries.filter(entry => !source || entry.source === source);
    root.innerHTML = rows.length ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>User</th><th>Action</th><th>Details</th><th>IP Address</th></tr></thead><tbody>${rows.map(entry => `<tr><td>${escapeHtml(fmtDateTime(entry.occurred_at))}</td><td>${escapeHtml(entry.actor_email || "System")}</td><td>${escapeHtml(logActionLabel(entry.action))}</td><td class="small muted">${escapeHtml(logDetailText(entry))}</td><td>${escapeHtml(entry.ip || "—")}</td></tr>`).join("")}</tbody></table></div>`
        : emptyStateHtml("No log entries", "Nothing matches these filters.", "shield");
    document.querySelector(".admin-logs-more").classList.toggle("hidden", logCursor === null);
}

async function loadLogs(reset) {
    const root = document.querySelector(".admin-logs-table");
    if (!root) return;
    if (reset) { logEntries = []; logCursor = null; root.innerHTML = loadingHtml("Loading logs..."); }
    const action = document.getElementById("logActionFilter").value.trim();
    const { data, error } = await sb.rpc("admin_access_logs", { p_limit: LOG_PAGE_SIZE, p_before: reset ? null : logCursor, p_action: action || null, p_actor: null });
    if (error) { root.innerHTML = errorHtml(friendlyError(error), "reloadLogs"); return; }
    const batch = data || [];
    logEntries = logEntries.concat(batch);
    logCursor = batch.length === LOG_PAGE_SIZE ? batch[batch.length - 1].occurred_at : null;
    renderLogs();
}
