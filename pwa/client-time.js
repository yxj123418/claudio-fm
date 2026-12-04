export function clientTimeContext() {
  return {timezone:Intl.DateTimeFormat().resolvedOptions().timeZone, utcOffsetMinutes:new Date().getTimezoneOffset()};
}
