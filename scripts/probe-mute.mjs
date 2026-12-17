const RC = process.argv[2];
const type = 'urn:schemas-upnp-org:service:RenderingControl:1';
async function soap(action, inner) {
  const body =
    '<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
    `<u:${action} xmlns:u="${type}">${inner}</u:${action}></s:Body></s:Envelope>`;
  const response = await fetch(RC, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${type}#${action}"` },
    body
  });
  const text = await response.text();
  console.log(action, response.status, text.replace(/\s+/g, ' ').slice(0, 260));
}
await soap('GetMute', '<InstanceID>0</InstanceID><Channel>Master</Channel>');
await soap('SetMute', '<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredMute>0</DesiredMute>');
await soap('GetMute', '<InstanceID>0</InstanceID><Channel>Master</Channel>');
await soap('GetVolume', '<InstanceID>0</InstanceID><Channel>Master</Channel>');
