const SYSTEM_SETTING_LABELS = {
    require_mfa: ["Require two-step verification", "Every user must complete MFA before reading or writing any data."],
    ai_summaries_enabled: ["AI study tools", "Turns the material summarizer and study chat on or off."],
    hostel_finder_enabled: ["Hostel roommate finder", "Turns the hostel finder on or off for students."],
    maintenance_mode: ["Maintenance mode", "Show a maintenance banner to all users."],
    allow_self_signup: ["Allow self-registration (informational)", "Accounts are created by admins. Also disable sign-ups in the Supabase Auth settings; this switch does not change them."]
};
const SYSTEM_SETTING_ORDER = ["require_mfa", "maintenance_mode", "ai_summaries_enabled", "hostel_finder_enabled", "allow_self_signup"];
let systemSettings = {};

async function loadAdminSettings() {
    loadSettingsPage();
    const root = document.querySelector(".admin-system-settings");
    if (!root) return;
    root.innerHTML = loadingHtml("Loading settings...");
    const { data, error } = await sb.from("app_settings").select("key,value,description");
    if (error) { root.innerHTML = errorHtml(friendlyError(error), "reloadSystemSettings"); return; }
    systemSettings = {};
    (data || []).forEach(row => { if (typeof row.value === "boolean") systemSettings[row.key] = row; });
    const keys = Object.keys(systemSettings).sort((a, b) => {
        const ia = SYSTEM_SETTING_ORDER.indexOf(a), ib = SYSTEM_SETTING_ORDER.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    root.innerHTML = keys.map(key => {
        const row = systemSettings[key];
        const label = SYSTEM_SETTING_LABELS[key] || [capitalize(key.replace(/_/g, " ")), row.description || ""];
        return `<div class="settings-row"><div><div class="settings-row-title">${escapeHtml(label[0])}</div><div class="settings-row-desc">${escapeHtml(label[1])}</div></div><label class="toggle"><input type="checkbox" data-setting-key="${escapeHtml(key)}" aria-label="${escapeHtml(label[0])}" ${row.value ? "checked" : ""}><span class="toggle-track"><span class="toggle-thumb"></span></span></label></div>`;
    }).join("") || emptyStateHtml("No settings found", "The app_settings table is empty.", "settings");
}

async function saveSystemSettings(button) {
    const changes = [...document.querySelectorAll("[data-setting-key]")]
        .map(box => ({ key: box.dataset.settingKey, value: box.checked }))
        .filter(change => systemSettings[change.key] && systemSettings[change.key].value !== change.value);
    if (!changes.length) return showToast("No changes to save.");
    if (changes.some(change => change.key === "require_mfa" && change.value)) {
        if (!await confirmDialog("Require two-step verification", "<p>Every user, including you, will have to set up and complete MFA before using UniBook. Make sure you have your authenticator or backup codes ready.</p>", "Require MFA", true)) return;
    }
    await withBusy(button, async () => {
        const results = await Promise.all(changes.map(change => sb.from("app_settings").update({ value: change.value, updated_by: currentAccount.id }).eq("key", change.key)));
        const failed = results.find(result => result.error);
        if (failed) showToast(friendlyError(failed.error), "error"); else showToast("Settings saved");
        loadAdminSettings();
    });
}
