export function decodeTxt(data: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  let offset = 0;
  while (offset < data.length) {
    const length = data[offset];
    offset += 1;
    if (!length || offset + length > data.length) break;
    const item = Buffer.from(data.subarray(offset, offset + length)).toString('utf8');
    offset += length;
    const eq = item.indexOf('=');
    if (eq === -1) out[item] = '';
    else out[item.slice(0, eq)] = item.slice(eq + 1);
  }
  return out;
}

export function decodeTxtList(parts: Array<Uint8Array | string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of parts ?? []) {
    const bytes = typeof part === 'string' ? Buffer.from(part) : part;
    Object.assign(out, decodeTxt(bytes));
  }
  return out;
}
