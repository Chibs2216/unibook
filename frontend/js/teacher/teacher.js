registerActions({
    openGrading: element => openGrading(element.dataset.submissionId),
    reloadGrading: loadGradingQueue,
    switchToGradingPage: () => showPage("grading"),
    backToGrading: () => showPage("grading"),
    sendAnnouncement: sendTeacherAnnouncement
});

registerPages({
    dashboard: loadTeacherDashboard,
    announcements: loadTeacherAnnouncementForm,
    settings: loadSettingsPage
});

bootPortal("teacher", () => showPage("dashboard"));
