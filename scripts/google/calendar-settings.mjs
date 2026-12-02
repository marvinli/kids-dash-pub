/** Generic descriptions for calendars created by setup-calendars.mjs. */
export function calendarDescription(kid) {
  return kid
    ? `What ${kid.name} sees on the dashboard. First line of a description is shown; "kids: special" pins an event.`
    : "Shows in every kid's column on the dashboard.";
}

/** Updating calendar IDs must preserve the family's other settings. */
export function calendarSettings(settings, calendars) {
  return {
    ...settings,
    kids: settings.kids.map(({ photo: _photo, ...kid }) => ({
      ...kid,
      calendarId: calendars.find((entry) => entry.kid?.id === kid.id).id,
    })),
    sharedCalendarIds: [calendars.find((entry) => !entry.kid).id],
  };
}

/**
 * The calendars a family's dashboard reads: one per kid and one for everyone.
 * Calendars the settings already name are kept; the rest are found or made
 * by summary, which names the family, because one service account owns every
 * family's calendars.
 */
export function wantedCalendars(settings, familyId) {
  const summary = (name) => `Kids · ${name} · ${familyId}`;
  return [
    ...settings.kids.map((kid) => ({
      kid,
      summary: summary(kid.name),
      id: kid.calendarId ?? undefined,
    })),
    { kid: null, summary: summary("Everyone"), id: settings.sharedCalendarIds[0] },
  ];
}
