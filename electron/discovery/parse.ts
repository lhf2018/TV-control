export function parseSsdpMessage(raw: string): { start: string; headers: Record<string, string> } | null {
  const text = raw.replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  if (!lines[0] || !/^(HTTP\/1\.1|NOTIFY|M-SEARCH)/i.test(lines[0])) return null;
  const headers: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const index = line.indexOf(':');
    if (index <= 0) continue;
    headers[line.slice(0, index).trim().toLowerCase()] = line.slice(index + 1).trim();
  }
  return { start: lines[0], headers };
}

export function header(headers: Record<string, string>, name: string): string | undefined {
  return headers[name.toLowerCase()];
}
