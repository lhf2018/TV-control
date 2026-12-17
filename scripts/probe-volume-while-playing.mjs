import { spawn } from 'node:child_process';
import http from 'node:http';
import { randomBytes } from 'node:crypto';

const TV = '192.168.1.9';
const RC = `http://${TV}:16462/RenderingControl/33ede3bb-7d7d-4333-a5fd-35f76bbf3f77/control`;
const AV = `http://${TV}:16462/AVTransport/33ede3bb-7d7d-4333-a5fd-35f76bbf3f77/control`;
const ffmpeg = 'G:/code/tv-control/tools/ffmpeg/ffmpeg.exe';
const token = randomBytes(8).toString('hex');
let clients = new Set();
let chunks = [];

async function soap(url, type, action, inner) {
  const body =
    '<?xml version="1.0"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<s:Body><u:${action} xmlns:u="${type}">${inner}</u:${action}></s:Body></s:Envelope>`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${type}#${action}"` },
    body,
    signal: AbortSignal.timeout(8000)
  });
  const text = await response.text();
  return { status: response.status, text: text.replace(/\s+/g, ' ').slice(0, 280) };
}

const server = http.createServer((req, res) => {
  if (!req.url?.includes(token)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'video/mpeg', 'Transfer-Encoding': 'chunked', Connection: 'keep-alive' });
  for (const chunk of chunks) res.write(chunk);
  clients.add(res);
  req.on('close', () => clients.delete(res));
});

await new Promise((resolve) => server.listen(39282, '0.0.0.0', resolve));
const streamUrl = `http://192.168.1.10:39282/live/${token}/stream.ts`;
console.log('stream', streamUrl);

const child = spawn(
  ffmpeg,
  [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'gdigrab',
    '-framerate',
    '15',
    '-video_size',
    '1280x720',
    '-offset_x',
    '0',
    '-offset_y',
    '0',
    '-i',
    'desktop',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=880:sample_rate=44100',
    '-filter:v',
    'scale=1280:720',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-tune',
    'zerolatency',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    '-f',
    'mpegts',
    'pipe:1'
  ],
  { windowsHide: true }
);

child.stdout.on('data', (chunk) => {
  chunks.push(chunk);
  if (chunks.length > 40) chunks.shift();
  for (const client of clients) client.write(chunk);
});
child.stderr.on('data', (d) => process.stdout.write(String(d)));

await new Promise((r) => setTimeout(r, 2000));
const meta =
  '&lt;DIDL-Lite xmlns=&quot;urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/&quot; xmlns:dc=&quot;http://purl.org/dc/elements/1.1/&quot; xmlns:upnp=&quot;urn:schemas-upnp-org:metadata-1-0/upnp/&quot;&gt;&lt;item id=&quot;0&quot; parentID=&quot;-1&quot; restricted=&quot;1&quot;&gt;&lt;dc:title&gt;tone&lt;/dc:title&gt;&lt;upnp:class&gt;object.item.videoItem&lt;/upnp:class&gt;&lt;res protocolInfo=&quot;http-get:*:video/mpeg:*&quot;&gt;' +
  streamUrl +
  '&lt;/res&gt;&lt;/item&gt;&lt;/DIDL-Lite&gt;';
console.log(
  'SetURI',
  await soap(
    AV,
    'urn:schemas-upnp-org:service:AVTransport:1',
    'SetAVTransportURI',
    `<InstanceID>0</InstanceID><CurrentURI>${streamUrl}</CurrentURI><CurrentURIMetaData>${meta}</CurrentURIMetaData>`
  )
);
console.log('Play', await soap(AV, 'urn:schemas-upnp-org:service:AVTransport:1', 'Play', '<InstanceID>0</InstanceID><Speed>1</Speed>'));
await new Promise((r) => setTimeout(r, 3000));
console.log('Transport', await soap(AV, 'urn:schemas-upnp-org:service:AVTransport:1', 'GetTransportInfo', '<InstanceID>0</InstanceID>'));
console.log('Vol before', await soap(RC, 'urn:schemas-upnp-org:service:RenderingControl:1', 'GetVolume', '<InstanceID>0</InstanceID><Channel>Master</Channel>'));
console.log(
  'SetVol 55',
  await soap(
    RC,
    'urn:schemas-upnp-org:service:RenderingControl:1',
    'SetVolume',
    '<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>55</DesiredVolume>'
  )
);
console.log('Vol after', await soap(RC, 'urn:schemas-upnp-org:service:RenderingControl:1', 'GetVolume', '<InstanceID>0</InstanceID><Channel>Master</Channel>'));
console.log(
  'Mute',
  await soap(RC, 'urn:schemas-upnp-org:service:RenderingControl:1', 'SetMute', '<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredMute>1</DesiredMute>')
);
console.log('GetMute', await soap(RC, 'urn:schemas-upnp-org:service:RenderingControl:1', 'GetMute', '<InstanceID>0</InstanceID><Channel>Master</Channel>'));

await soap(AV, 'urn:schemas-upnp-org:service:AVTransport:1', 'Stop', '<InstanceID>0</InstanceID>');
child.kill('SIGKILL');
server.close();
process.exit(0);
