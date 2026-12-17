import dgram from 'node:dgram';

const TARGET = process.argv[2] || '192.168.1.9';
const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
const rows = [];

socket.on('message', (msg, rinfo) => {
  if (rinfo.address !== TARGET) return;
  const text = msg.toString('utf8');
  const headers = Object.fromEntries(
    text
      .split(/\r?\n/)
      .slice(1)
      .filter(Boolean)
      .map((line) => {
        const i = line.indexOf(':');
        return [line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim()];
      })
  );
  rows.push({
    st: headers.st,
    usn: headers.usn,
    server: headers.server,
    location: headers.location
  });
  console.log(JSON.stringify(rows.at(-1)));
});

socket.bind(0, () => {
  socket.setBroadcast(true);
  for (const st of ['ssdp:all', 'upnp:rootdevice', 'urn:schemas-upnp-org:device:MediaRenderer:1', 'urn:dial-multiscreen-org:service:dial:1', 'roku:ecp']) {
    const payload =
      'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 3\r\n' + `ST: ${st}\r\n\r\n`;
    socket.send(payload, 1900, '239.255.255.250');
  }
});

setTimeout(() => {
  console.log('unique locations', [...new Set(rows.map((row) => row.location))]);
  socket.close();
}, 8000);
