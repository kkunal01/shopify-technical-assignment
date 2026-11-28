const IST_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/**
 * Parses an input date/timestamp into a valid UTC ISO-8601 string.
 */
export function toUtcIso(input) {
  if (!input) {
    return new Date().toISOString();
  }
  const parsed = new Date(input);
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString();
  }
  return parsed.toISOString();
}

/**
 * Formats a UTC date string as Asia/Kolkata (IST) for operator display.
 */
export function formatIstTimestamp(utcInput) {
  const date = new Date(toUtcIso(utcInput));
  const parts = Object.fromEntries(
    IST_FORMATTER.formatToParts(date).map((part) => [part.type, part.value])
  );
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day} ${hour}:${parts.minute}:${parts.second} IST`;
}

