let managedUsers = [];
const USER_ROLES = ["student", "teacher", "admin"];

function authRedirectUrl() {
    return new URL("index.html", window.location.href).href;
}

async function loadManagedUsers() {
    const root = document.querySelector(".admin-users-table");
    if (!root) return;
    root.innerHTML = loadingHtml("Loading users...");
    const { data, error } = await sb.from("profiles").select("id,full_name,email,role,status,requested_role,department:departments(code)").order("created_at", { ascending: false }).limit(500);
    if (error) { root.innerHTML = errorHtml(friendlyError(error), "loadManagedUsers"); return; }
    managedUsers = data || []; renderManagedUsers();
}

function renderManagedUsers() {
    const root = document.querySelector(".admin-users-table");
    const search = document.getElementById("userSearch").value.trim().toLowerCase();
    const role = document.getElementById("userRoleFilter").value.toLowerCase();
    const requestFilter = document.getElementById("userRequestFilter");
    const onlyRequests = !!requestFilter && requestFilter.value === "pending";
    const rows = managedUsers.filter(user => (!search || `${user.full_name} ${user.email}`.toLowerCase().includes(search)) && (!role || user.role === role) && (!onlyRequests || hasPendingRoleRequest(user)));
    if (!rows.length) { root.innerHTML = emptyStateHtml("No users found", "Try a different search.", "users"); return; }
    root.innerHTML = `<table><thead><tr><th></th><th>Name</th><th>Role</th><th>Department</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(user => `<tr><td><input class="grading-checkbox admin-user-checkbox" type="checkbox" data-user-id="${escapeHtml(user.id)}" aria-label="Select ${escapeHtml(user.email)}"></td><td>${escapeHtml(user.full_name || user.email)}<div class="small muted">${escapeHtml(user.email)}</div></td><td>${escapeHtml(capitalize(user.role))}${hasPendingRoleRequest(user) ? `<div><span class="badge badge--warning">Requested: ${escapeHtml(capitalize(user.requested_role))}</span></div>` : ""}</td><td>${escapeHtml(user.department?.code || "—")}</td><td>${escapeHtml(capitalize(user.status))}</td><td><div class="form-actions">${hasPendingRoleRequest(user) ? `<button class="btn btn-primary btn-sm" data-action="approveRoleRequest" data-user-id="${escapeHtml(user.id)}">Approve</button><button class="btn btn-ghost btn-sm" data-action="rejectRoleRequest" data-user-id="${escapeHtml(user.id)}">Reject</button>` : ""}<button class="btn btn-ghost btn-sm" data-action="changeUserRole" data-user-id="${escapeHtml(user.id)}">Role</button><button class="btn btn-ghost btn-sm" data-action="sendUserPasswordReset" data-user-id="${escapeHtml(user.id)}">Reset password</button><button class="btn btn-ghost btn-sm" data-action="resetUserMfa" data-user-id="${escapeHtml(user.id)}">Reset MFA</button></div></td></tr>`).join("")}</tbody></table>`;
}

function hasPendingRoleRequest(user) {
    return (user.requested_role === "teacher" || user.requested_role === "admin") && user.requested_role !== user.role;
}

async function clearRoleRequest(userId) {
    const { error } = await sb.from("profiles").update({ requested_role: null }).eq("id", userId);
    if (error) throw error;
}

async function approveRoleRequest(element) {
    const user = managedUsers.find(item => item.id === element.dataset.userId);
    if (!user || !hasPendingRoleRequest(user)) return;
    const requested = user.requested_role;
    const who = escapeHtml(user.full_name || user.email);
    if (!await confirmDialog("Approve role request", `<p>Change ${who} (${escapeHtml(user.email)}) from ${escapeHtml(user.role)} to ${escapeHtml(requested)}?</p>`, "Approve")) return;
    if (requested === "admin" && !await confirmDialog("Grant administrator access", `<p><strong>This gives full administrator access</strong> to ${who} (${escapeHtml(user.email)}). Only continue if you have verified this person.</p>`, "Grant admin access", true)) return;
    try {
        await callFunction("admin-users", { action: "set_role", user_ids: [user.id], role: requested });
    } catch (error) { showToast(friendlyError(error), "error"); return; }
    try {
        await clearRoleRequest(user.id);
        showToast("Request approved");
    } catch (error) { showToast("Role updated, but the request could not be cleared: " + friendlyError(error), "error"); }
    loadManagedUsers();
    if (typeof loadAdminDashboard === "function") loadAdminDashboard();
}

async function rejectRoleRequest(element) {
    const user = managedUsers.find(item => item.id === element.dataset.userId);
    if (!user || !hasPendingRoleRequest(user)) return;
    if (!await confirmDialog("Reject role request", `<p>Reject the ${escapeHtml(user.requested_role)} request from ${escapeHtml(user.full_name || user.email)}? They will stay a ${escapeHtml(user.role)}.</p>`, "Reject", true)) return;
    try {
        await clearRoleRequest(user.id);
        showToast("Request rejected");
        loadManagedUsers();
        if (typeof loadAdminDashboard === "function") loadAdminDashboard();
    } catch (error) { showToast(friendlyError(error), "error"); }
}

async function changeSelectedUserStatus(element) {
    const status = element && element.dataset.userAction === "activate" ? "active" : "inactive";
    const ids = [...document.querySelectorAll(".admin-user-checkbox:checked")].map(box => box.dataset.userId);
    if (!ids.length) return showToast("Select at least one user.", "error");
    const verb = status === "active" ? "Activate" : "Deactivate";
    if (!await confirmDialog(`${verb} accounts`, `<p>${verb} ${ids.length} selected account(s)?</p>`, verb, status !== "active")) return;
    try { await callFunction("admin-users", { action: "set_status", user_ids: ids, status }); showToast(status === "active" ? "Accounts activated" : "Accounts deactivated"); loadManagedUsers(); } catch (error) { showToast(friendlyError(error), "error"); }
}

async function resetManagedUserMfa(element) {
    if (!await confirmDialog("Reset MFA", "<p>This removes the user's authenticator and recovery codes.</p>", "Reset MFA", true)) return;
    try { await callFunction("admin-users", { action: "reset_mfa", user_ids: [element.dataset.userId] }); showToast("MFA reset"); } catch (error) { showToast(friendlyError(error), "error"); }
}

async function sendManagedUserPasswordReset(element) {
    const user = managedUsers.find(item => item.id === element.dataset.userId);
    if (!await confirmDialog("Send password reset", `<p>Email a password reset link to ${escapeHtml(user ? user.email : "this user")}?</p>`, "Send link")) return;
    try {
        const result = await callFunction("admin-users", { action: "send_password_reset", user_ids: [element.dataset.userId], redirect_to: authRedirectUrl() });
        if (result && result.sent) showToast("Password reset email sent"); else showToast("The reset email could not be sent.", "error");
    } catch (error) { showToast(friendlyError(error), "error"); }
}

function openChangeRoleDialog(element) {
    const user = managedUsers.find(item => item.id === element.dataset.userId);
    if (!user) return;
    openModal({
        title: "Change role",
        bodyHtml: `<p class="small muted" style="margin-bottom: var(--space-3);">${escapeHtml(user.full_name || user.email)} (${escapeHtml(user.email)})</p>
            <div class="field-group"><label for="changeRoleSelect">Role</label><select class="field" id="changeRoleSelect">${USER_ROLES.map(role => `<option value="${role}" ${role === user.role ? "selected" : ""}>${capitalize(role)}</option>`).join("")}</select></div>`,
        confirmText: "Save role",
        onConfirm: async (modal) => {
            const role = modal.querySelector("#changeRoleSelect").value;
            if (role === user.role) return;
            try {
                await callFunction("admin-users", { action: "set_role", user_ids: [user.id], role });
                if (user.requested_role === role) await sb.from("profiles").update({ requested_role: null }).eq("id", user.id);
                showToast("Role updated");
                loadManagedUsers();
            } catch (error) { showToast(friendlyError(error), "error"); return false; }
        }
    });
}

async function openCreateUserDialog() {
    const { data: departments } = await sb.from("departments").select("code,name").order("code");
    openModal({
        title: "Create account",
        bodyHtml: `<div class="form-grid">
                <div class="field-group"><label for="newUserName">Full name</label><input class="field" id="newUserName" required></div>
                <div class="field-group"><label for="newUserEmail">Email</label><input class="field" id="newUserEmail" type="email" required></div>
                <div class="field-group"><label for="newUserRole">Role</label><select class="field" id="newUserRole">${USER_ROLES.map(role => `<option value="${role}">${capitalize(role)}</option>`).join("")}</select></div>
                <div class="field-group"><label for="newUserDept">Department</label><select class="field" id="newUserDept"><option value="">None</option>${(departments || []).map(dept => `<option value="${escapeHtml(dept.code)}">${escapeHtml(dept.code)} - ${escapeHtml(dept.name)}</option>`).join("")}</select></div>
                <div class="field-group"><label for="newUserInstId">Institution ID</label><input class="field" id="newUserInstId" placeholder="Optional"></div>
                <div class="field-group"><label for="newUserPassword">Temporary password</label><input class="field" id="newUserPassword" type="password" minlength="10" autocomplete="new-password" placeholder="Optional"><p class="field-hint">Leave blank to email an invite link. Otherwise at least 10 characters.</p></div>
            </div>`,
        confirmText: "Create account",
        onConfirm: async (modal) => {
            const value = id => modal.querySelector(id).value.trim();
            const password = modal.querySelector("#newUserPassword").value;
            const body = { action: "create", full_name: value("#newUserName"), email: value("#newUserEmail"), role: value("#newUserRole"), redirect_to: authRedirectUrl() };
            if (value("#newUserDept")) body.department_code = value("#newUserDept");
            if (value("#newUserInstId")) body.institution_id = value("#newUserInstId");
            if (password) body.password = password;
            if (!body.full_name || !body.email) { showToast("Name and email are required.", "error"); return false; }
            try {
                const result = await callFunction("admin-users", body);
                showToast(result && result.invited ? "Invite email sent" : "Account created");
                loadManagedUsers();
            } catch (error) { showToast(friendlyError(error), "error"); return false; }
        }
    });
}
