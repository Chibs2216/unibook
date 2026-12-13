function setStat(name, value, note) {
    const stat = document.querySelector(`[data-stat="${name}"]`);
    if (stat) stat.textContent = value;
    if (note !== undefined) {
        const noteEl = document.querySelector(`[data-stat-note="${name}"]`);
        if (noteEl) noteEl.textContent = note;
    }
}

function sumValues(map) {
    return Object.values(map || {}).reduce((total, n) => total + Number(n || 0), 0);
}

function renderActivityList(entries) {
    const root = document.querySelector(".admin-activity-list");
    if (!root) return;
    root.innerHTML = entries.map(entry => `
        <div class="activity-item">
            <span class="activity-icon activity-icon--${entry.source === "auth" ? "blue" : "purple"}">${icon(entry.source === "auth" ? "lock" : "pulse")}</span>
            <div class="activity-body">
                <div class="title">${escapeHtml(logActionLabel(entry.action))}</div>
                <div class="meta">${escapeHtml(entry.actor_email || "System")}${logDetailText(entry) ? " · " + escapeHtml(logDetailText(entry)) : ""}</div>
            </div>
            <span class="activity-time">${escapeHtml(timeAgo(entry.occurred_at))}</span>
        </div>`).join("") || emptyStateHtml("No activity yet", "Account and settings changes will appear here.", "pulse");
}

function renderStorageList(buckets) {
    const root = document.querySelector(".admin-storage-list");
    if (!root) return;
    const names = Object.keys(buckets || {});
    if (!names.length) { root.innerHTML = emptyStateHtml("No files stored", "Uploaded materials and submissions will show here.", "materials"); return; }
    root.innerHTML = names.map(name => `
        <div class="settings-row"><div class="settings-row-title">${escapeHtml(name)}</div><div>${escapeHtml(fmtBytes(Number(buckets[name])))}</div></div>`).join("")
        + `<div class="settings-row"><div class="settings-row-title">Total</div><strong>${escapeHtml(fmtBytes(sumValues(buckets)))}</strong></div>`;
}

async function loadAdminDashboard() {
    const errorRoot = document.querySelector(".admin-dashboard-error");
    const [summaryRes, enrollmentsRes, logsRes, requestsRes] = await Promise.all([
        sb.rpc("admin_system_summary"),
        sb.from("enrollments").select("student_id", { count: "exact", head: true }),
        sb.rpc("admin_access_logs", { p_limit: 8, p_before: null, p_action: null, p_actor: null }),
        sb.from("profiles").select("id", { count: "exact", head: true }).not("requested_role", "is", null)
    ]);
    if (errorRoot) errorRoot.innerHTML = summaryRes.error ? errorHtml(friendlyError(summaryRes.error), "reloadAdminDashboard") : "";

    const s = summaryRes.data;
    if (s) {
        const byRole = s.users_by_role || {};
        setStat("users_total", fmtNumber(sumValues(byRole)),
            `${fmtNumber(byRole.student || 0)} students, ${fmtNumber(byRole.teacher || 0)} teachers, ${fmtNumber(byRole.admin || 0)} admins`);
        setStat("courses_current", fmtNumber(s.current_term_courses), `${fmtNumber(s.courses)} in the full catalog`);
        setStat("pending_reports", fmtNumber(s.pending_reports));
        setStat("active_24h", fmtNumber(s.active_users_24h), `${fmtNumber(s.active_users_7d)} in the last 7 days`);
        setStat("mfa_enrolled", fmtNumber(s.mfa_enrolled_users));
        const queue = s.email_queue || {};
        setStat("email_pending", fmtNumber(queue.pending || 0), `${fmtNumber(queue.sent || 0)} sent, ${fmtNumber(queue.failed || 0)} failed`);
        setStat("errors_24h", fmtNumber(s.recent_errors_24h));
        renderStorageList(s.storage_bytes);
        document.querySelectorAll('.nav-item[data-page="moderation"] .nav-badge').forEach(badge => {
            badge.textContent = s.pending_reports;
            badge.classList.toggle("hidden", !s.pending_reports);
        });
    }
    if (!enrollmentsRes.error) setStat("enrollments", fmtNumber(enrollmentsRes.count));
    if (!requestsRes.error) setStat("role_requests", fmtNumber(requestsRes.count || 0));
    if (logsRes.error) {
        const root = document.querySelector(".admin-activity-list");
        if (root) root.innerHTML = errorHtml(friendlyError(logsRes.error), "reloadAdminDashboard");
    } else {
        renderActivityList(logsRes.data || []);
    }
}

registerActions({
    reloadAdminDashboard: loadAdminDashboard,
    filterUsers: renderManagedUsers,
    bulkUserAction: changeSelectedUserStatus,
    resetUserMfa: resetManagedUserMfa,
    newUser: openCreateUserDialog,
    changeUserRole: openChangeRoleDialog,
    approveRoleRequest,
    rejectRoleRequest,
    sendUserPasswordReset: sendManagedUserPasswordReset,
    resolveReport: item => moderateReport(item, false),
    removeListing: item => moderateReport(item, true),
    newCatalogCourse: () => openCatalogForm(null),
    editCatalogCourse,
    cancelCatalogForm,
    saveCatalogCourse,
    deleteCatalogCourse,
    addDepartment,
    deleteDepartment,
    addTerm,
    makeTermCurrent,
    deleteTerm,
    reloadCatalog: loadCatalogPage,
    searchLogs: () => loadLogs(true),
    loadMoreLogs: () => loadLogs(false),
    reloadLogs: () => loadLogs(true),
    saveSystemSettings,
    reloadSystemSettings: loadAdminSettings
});
registerPages({ dashboard: loadAdminDashboard, users: loadManagedUsers, catalog: loadCatalogPage, logs: () => loadLogs(true), moderation: loadModerationQueue, settings: loadAdminSettings });
bootPortal("admin", () => showPage("dashboard"));
