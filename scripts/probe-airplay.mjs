import dgram from 'node:dgram';
import dnsPacket from 'dns-packet';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// multicast-dns is CJS
const mdns = require('multicast-dns');

const TARGET = process.argv[2] || '192.168.1.9';
const browser = mdns({ multicast: true, interface: undefined });
const hits = [];

browser.on('response', (response) => {
  const answers = [...(response.answers || []), ...(response.additionals || [])];
  for (const answer of answers) {
    if (!answer) continue;
    hits.push({
      type: answer.type,
      name: answer.name,
      data: answer.type === 'TXT' ? answer.data?.map?.((buf) => buf.toString?.() || String(buf)) : answer.data
    });
  }
});

for (const name of ['_airplay._tcp.local', '_raop._tcp.local', '_googlecast._tcp.local', '_androidtvremote2._tcp.local', '_companion-link._tcp.local']) {
  browser.query({ questions: [{ name, type: 'PTR' }] });
}

setTimeout(async () => {
  const relevant = hits.filter((item) => JSON.stringify(item).includes(TARGET) || /airplay|raop|mango|mgtv|ff.?65/i.test(JSON.stringify(item)));
  console.log('mdns hits', JSON.stringify(relevant, null, 2));
  const srv = hits.find((item) => item.type === 'SRV' && /airplay/i.test(String(item.name)));
  const port = srv?.data?.port;
  const host = TARGET;
  if (port) {
    console.log('trying airplay port', port);
    for (const path of ['/info', '/server-info', '/playback-info', '/volume']) {
      try {
        const response = await fetch(`http://${host}:${port}${path}`, {
          headers: { 'User-Agent': 'AirPlay/420.10' },
          signal: AbortSignal.timeout(3000)
        });
        const text = await response.text();
        console.log(path, response.status, text.slice(0, 400));
      } catch (error) {
        console.log(path, 'fail', error instanceof Error ? error.message : error);
      }
    }
  } else {
    console.log('no airplay SRV port found in responses');
  }
  browser.destroy();
  process.exit(0);
}, 5000);
