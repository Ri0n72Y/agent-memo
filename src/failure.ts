import { ZodError } from 'zod';

// Project only code locations and schema metadata. Error messages may contain
// entire records, request URLs, SQL or credentials, even on later lines.
export function failureDetails(error: Error) {
  const frames: string[] = [];
  for (const line of error.stack?.split('\n') ?? []) {
    const match = /^\s+at (?:([\w.$ <>]+) \()?(?:file:\/\/)?(\/[\w./@+-]+\.[cm]?[jt]s:\d+:\d+)\)?$/.exec(line);
    if (!match) continue;
    const [, fn, location] = match;
    frames.push(fn ? 'at ' + fn + ' (' + location + ')' : 'at ' + location);
    if (frames.length === 12) break;
  }
  const validation = error instanceof ZodError ? error.issues.slice(0, 6).map(issue => {
    const field = issue.path.map(part => String(part)).join('.') || '<root>';
    return field + ': ' + issue.code + (issue.code === 'invalid_type' ? ' expected ' + issue.expected : '');
  }).join(', ') : undefined;
  return {
    exception: /^[A-Za-z]+Error$/.test(error.name) ? error.name : 'Error',
    validation,
    stack: frames.join('\n') || undefined,
  };
}
