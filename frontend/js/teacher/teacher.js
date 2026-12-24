registerActions({
    openGrading: element => openGrading(element.dataset.submissionId),
    reloadGrading: loadGradingQueue,
    switchToGradingPage: () => showPage("grading"),
    backToGrading: () => showPage("grading"),
    sendAnnouncement: sendTeacherAnnouncement,
    reloadAnnouncements: loadSentAnnouncements,
    deleteAnnouncement
});

registerPages({
    dashboard: loadTeacherDashboard,
    announcements: () => { loadTeacherAnnouncementForm(); loadSentAnnouncements(); },
    settings: loadSettingsPage
});

bootPortal("teacher", () => showPage("dashboard"));
