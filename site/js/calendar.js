// @ts-check
// An .ics file for a pop-up, so "Add to calendar" works in Apple, Google and Outlook calendars.

/** @typedef {import("./schedule.js").ScheduledPopUp} ScheduledPopUp */

/** @param {Date} date */
const stamp = (date) =>
  date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/** @param {string} text */
const escapeText = (text) => text.replace(/[\\,;]/g, (c) => `\\${c}`);

/**
 * Google Calendar's form for a new event, filled in.
 * @param {Pick<ScheduledPopUp, "title" | "startAt" | "endAt" | "venue" | "area">} popup
 * @param {{ siteName: string, pageUrl: string }} context
 */
export function googleCalendarUrl(popup, { siteName, pageUrl }) {
  const event = new URLSearchParams({
    action: "TEMPLATE",
    text: `${siteName} · ${popup.title}`,
    dates: `${stamp(popup.startAt)}/${stamp(popup.endAt)}`,
    location: `${popup.venue}, ${popup.area}`,
    details: pageUrl,
  });
  return `https://calendar.google.com/calendar/render?${event}`;
}

/**
 * @param {ScheduledPopUp} popup
 * @param {{ siteName: string, pageUrl: string, now: Date }} context
 */
export function icsFor(popup, { siteName, pageUrl, now }) {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Baked in Chelsea//Pop-ups//EN",
    "BEGIN:VEVENT",
    `UID:${popup.id}@bakedinchelsea.com`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(popup.startAt)}`,
    `DTEND:${stamp(popup.endAt)}`,
    `SUMMARY:${escapeText(`${siteName} · ${popup.title}`)}`,
    `LOCATION:${escapeText(`${popup.venue}, ${popup.area}`)}`,
    `URL:${pageUrl}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT2H",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeText(`${siteName} pop-up starts in 2 hours`)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}
