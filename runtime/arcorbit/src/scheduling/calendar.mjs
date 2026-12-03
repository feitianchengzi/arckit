const DAY = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const formatters = new Map();

function formatter(timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }));
  }
  return formatters.get(timeZone);
}

function localParts(instant, timeZone) {
  const parts = formatter(timeZone).formatToParts(instant);
  const local = Object.fromEntries(parts.filter(part => part.type !== 'literal')
    .map(part => [part.type, Number(part.value)]));
  return [local.year, local.month - 1, local.day, local.hour, local.minute, local.second];
}

function firstMatchingInstant(day, time, timeZone) {
  const [hour, minute] = time.split(':').map(Number);
  const wallTime = day + (hour * 60 + minute) * 60_000;
  // Sample on both sides of a civil date to include offsets before and after a clock change.
  const offsets = new Set([-DAY, 0, DAY].map(delta => {
    const sample = wallTime + delta;
    return Date.UTC(...localParts(sample, timeZone)) - sample;
  }));
  const matches = [...offsets].map(offset => wallTime - offset)
    .filter(instant => Date.UTC(...localParts(instant, timeZone)) === wallTime);
  return matches.length ? Math.min(...matches) : null;
}

function parseCivilDate(value) {
  const match = DATE_PATTERN.exec(value);
  if (!match) throw new Error('请选择有效的运行日期。');
  const [year, month, day] = match.slice(1).map(Number);
  const instant = new Date(Date.UTC(year, month - 1, day));
  if (year < 1970 || instant.getUTCFullYear() !== year ||
      instant.getUTCMonth() !== month - 1 || instant.getUTCDate() !== day) {
    throw new Error('请选择有效的运行日期。');
  }
  return instant.getTime();
}

export function normalizeCalendarTrigger(input = {}) {
  const { kind, time, time_zone: timeZone } = input;
  if (!['once', 'weekly'].includes(kind) || typeof time !== 'string' || !TIME_PATTERN.test(time)) {
    throw new Error('请选择触发方式和有效时间。');
  }
  if (typeof timeZone !== 'string' || !timeZone) throw new Error('请选择运行时区。');
  try {
    formatter(timeZone);
  } catch {
    throw new Error('请选择有效的运行时区。');
  }
  if (kind === 'once') {
    const day = parseCivilDate(input.date);
    if (firstMatchingInstant(day, time, timeZone) === null) throw new Error('所选时间在该时区不存在。');
    return { kind, time, time_zone: timeZone, date: input.date };
  }
  if (!Array.isArray(input.weekdays) || !input.weekdays.length ||
      input.weekdays.some(day => !Number.isInteger(day) || day < 1 || day > 7)) {
    throw new Error('请至少选择一个有效的星期。');
  }
  return { kind, time, time_zone: timeZone, weekdays: [...new Set(input.weekdays)].sort() };
}

export function nextCalendarOccurrence(trigger, after) {
  const { time, time_zone: timeZone } = trigger;
  if (trigger.kind === 'once') {
    const instant = firstMatchingInstant(parseCivilDate(trigger.date), time, timeZone);
    return instant !== null && instant > after ? instant : null;
  }
  const localDay = Date.UTC(...localParts(after, timeZone).slice(0, 3));
  // A skipped weekly slot still leaves another scheduled week within this range.
  for (let day = localDay; day <= localDay + 14 * DAY; day += DAY) {
    const weekday = new Date(day).getUTCDay() || 7;
    if (!trigger.weekdays.includes(weekday)) continue;
    const instant = firstMatchingInstant(day, time, timeZone);
    if (instant !== null && instant > after) return instant;
  }
  return null;
}
