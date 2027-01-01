// @ts-check
// Malaysia dates and times: the arithmetic, and the words for them. Days are "YYYY-MM-DD" in Malaysia time, which has
// no daylight saving. Instants are ISO strings.

const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_ZONE = "Asia/Kuala_Lumpur";

/** @param {Date} now */
export const todayInMalaysia = (now) => new Date(now.getTime() + MYT_OFFSET_MS).toISOString().slice(0, 10);

/** @param {Date} now */
export const hourInMalaysia = (now) => new Date(now.getTime() + MYT_OFFSET_MS).getUTCHours();

/** @param {string} date @param {number} days */
export const addDays = (date, days) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Whole days from one day to another; negative when `to` is earlier. @param {string} from @param {string} to */
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** @param {string} date */
export const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** @param {string} value */
export const isDate = (value) =>
  DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && addDays(value, 0) === value;

// ---- Words ----
// A day is formatted at UTC midnight, so it never shifts; an instant is formatted in Malaysia time.

/** @param {Intl.DateTimeFormatOptions} options */
const dayFormat = (options) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
/** @param {Intl.DateTimeFormatOptions} options */
const instantFormat = (options) =>
  new Intl.DateTimeFormat("en-GB", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    ...options,
    timeZone: TIME_ZONE,
  });

const MONTH = dayFormat({ month: "long" });
const LONG_DAY = dayFormat({ weekday: "long", day: "numeric", month: "long" });
const SHORT_DAY = dayFormat({ weekday: "short", day: "numeric", month: "short" });
const LONG_MOMENT = instantFormat({ weekday: "long", day: "numeric", month: "long" });
const FULL_MOMENT = instantFormat({ day: "numeric", month: "long", year: "numeric" });
const SHORT_MOMENT = instantFormat({ weekday: "short", day: "numeric", month: "short" });
const DATE_TIME = instantFormat({ day: "numeric", month: "short" });
const CLOCK = instantFormat({});
const DAY_MONTH = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: TIME_ZONE });
const DAY_MONTH_YEAR = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: TIME_ZONE,
});

/** "3pm" and "3:45pm", as the shop writes every time. @param {string} text */
const tidy = (text) => text.replace(" at ", ", ").replace(/(?::00)? ([ap]m)$/, "$1");

/** "Saturday 12 December". @param {string} date */
export const longDate = (date) => LONG_DAY.format(new Date(`${date}T00:00:00Z`));

/** "March". @param {number} month  1 to 12. */
export const monthName = (month) => MONTH.format(new Date(Date.UTC(2000, month - 1, 1)));

/** "Sat 12 Dec". @param {string} date */
export const shortDate = (date) => SHORT_DAY.format(new Date(`${date}T00:00:00Z`));

/** "Tuesday 8 December, 3:45pm". @param {string} iso */
export const longMoment = (iso) => tidy(LONG_MOMENT.format(new Date(iso)));

/** "8 December 2026, 3:45pm", for a record that is kept. @param {string} iso */
export const fullMoment = (iso) => tidy(FULL_MOMENT.format(new Date(iso)));

/** "Sat 9 Jan, 10am"; "" for no instant. @param {string | null} iso */
export const shortMoment = (iso) => (iso ? tidy(SHORT_MOMENT.format(new Date(iso))) : "");

/** "5 Dec, 2:14pm". @param {string} iso */
export const dateTime = (iso) => tidy(DATE_TIME.format(new Date(iso)));

/** "3 December 2027": an instant's day in Malaysia, for one that may be another year. @param {string} iso */
export const dayMonthYear = (iso) => DAY_MONTH_YEAR.format(new Date(iso));

/** "9 Jan": an instant's day in Malaysia. @param {string} iso */
export const dayMonth = (iso) => DAY_MONTH.format(new Date(iso));

/** The hour of a moment in Malaysia, 0 to 23. @param {string} iso */
export const mytHour = (iso) => hourInMalaysia(new Date(iso));

/** "2pm". @param {string} iso */
export const clock = (iso) => tidy(CLOCK.format(new Date(iso)));
