import dgram from 'node:dgram';
import { XMLParser } from 'fast-xml-parser';

const TARGET = process.argv[2] || '192.168.1.9';
const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
const found = new Map();

function resolveUrl(base, relative) {
  try {
    return new URL(relative, base).toString();
  } catch {
    return relative;
  }
}

async function soap(controlURL, serviceType, action, inner) {
  const body =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<s:Body><u:${action} xmlns:u="${serviceType}">${inner}</u:${action}></s:Body></s:Envelope>`;
  const response = await fetch(controlURL, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPAction: `"${serviceType}#${action}"`
    },
    body,
    signal: AbortSignal.timeout(8000)
  });
  const text = await response.text();
  return { ok: response.ok, status: response.status, text: text.slice(0, 2000) };
}

socket.on('message', async (msg, rinfo) => {
  if (rinfo.address !== TARGET) return;
  const text = msg.toString('utf8');
  const location = text.split(/\r?\n/).find((line) => /^location:/i.test(line))?.split(':').slice(1).join(':').trim();
  if (!location || found.has(location)) return;
  found.set(location, true);
  console.log('LOCATION', location);
  try {
    const response = await fetch(location, { signal: AbortSignal.timeout(5000) });
    const xml = await response.text();
    console.log('DESC HTTP', response.status, 'len', xml.length);
    const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false });
    const parsed = parser.parse(xml);
    const devices = [];
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (node.deviceType || node.friendlyName) devices.push(node);
      if (node.device) {
        const list = Array.isArray(node.device) ? node.device : [node.device];
        for (const item of list) walk(item);
      }
      if (node.deviceList?.device) {
        const list = Array.isArray(node.deviceList.device) ? node.deviceList.device : [node.deviceList.device];
        for (const item of list) walk(item);
      }
    };
    walk(parsed.root || parsed);
    for (const device of devices) {
      console.log('DEVICE', device.friendlyName, device.manufacturer, device.modelName, device.deviceType);
      const servicesRaw = device.serviceList?.service;
      const services = Array.isArray(servicesRaw) ? servicesRaw : servicesRaw ? [servicesRaw] : [];
      for (const service of services) {
        const type = service.serviceType || '';
        const control = resolveUrl(location, service.controlURL || '');
        console.log('SERVICE', type, control);
        if (type.includes('RenderingControl')) {
          const volume = await soap(control, type, 'GetVolume', '<InstanceID>0</InstanceID><Channel>Master</Channel>');
          console.log('GetVolume', volume.status, volume.text.replace(/\s+/g, ' ').slice(0, 300));
        }
        if (type.includes('AVTransport')) {
          const info = await soap(control, type, 'GetTransportInfo', '<InstanceID>0</InstanceID>');
          console.log('GetTransportInfo', info.status, info.text.replace(/\s+/g, ' ').slice(0, 300));
        }
      }
    }
  } catch (error) {
    console.log('DESC FAIL', error instanceof Error ? error.message : error);
  }
});

socket.bind(0, () => {
  socket.setBroadcast(true);
  const sts = ['urn:schemas-upnp-org:device:MediaRenderer:1', 'ssdp:all'];
  for (const st of sts) {
    const payload =
      'M-SEARCH * HTTP/1.1\r\n' +
      'HOST: 239.255.255.250:1900\r\n' +
      'MAN: "ssdp:discover"\r\n' +
      'MX: 2\r\n' +
      `ST: ${st}\r\n\r\n`;
    socket.send(payload, 1900, '239.255.255.250');
  }
  console.log('searching', TARGET);
});

setTimeout(() => {
  console.log('done locations', [...found.keys()]);
  socket.close();
  process.exit(0);
}, 6000);
