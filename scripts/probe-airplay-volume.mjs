const host = process.argv[2] || '192.168.1.9';
const port = Number(process.argv[3] || 39183);
const base = `http://${host}:${port}`;

async function req(method, path, body, contentType) {
  const headers = {
    'User-Agent': 'AirPlay/420.10',
    'X-Apple-Device-ID': '0x525400544e13'
  };
  if (contentType) headers['Content-Type'] = contentType;
  if (body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(body));
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(5000)
  });
  const buf = Buffer.from(await response.arrayBuffer());
  const text = buf.toString('utf8');
  console.log(method, path, response.status, [...response.headers.entries()].map(([k, v]) => `${k}:${v}`).join('; '));
  console.log(text.slice(0, 800) || `(binary ${buf.length} bytes)`);
  console.log('---');
  return { status: response.status, text, buf };
}

await req('GET', '/server-info');
await req('GET', '/info');
await req('GET', '/playback-info');
await req('GET', '/volume');
await req('POST', '/volume', '0.5', 'text/parameters');
await req('PUT', '/volume', '0.5', 'text/parameters');
await req('POST', '/volume', 'volume: 0.5\n', 'text/parameters');
await req('GET', '/volume');
await req('POST', '/command', JSON.stringify({ type: 'volume', value: 0.5 }), 'application/json');
await req('POST', '/remote-control', 'value: 0.5\ntype: volume\n', 'text/parameters');
