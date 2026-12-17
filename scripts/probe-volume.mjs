const control = process.argv[2];
const type = 'urn:schemas-upnp-org:service:RenderingControl:1';

async function soap(action, inner) {
  const body =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<s:Body><u:${action} xmlns:u="${type}">${inner}</u:${action}></s:Body></s:Envelope>`;
  const response = await fetch(control, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPAction: `"${type}#${action}"`
    },
    body,
    signal: AbortSignal.timeout(5000)
  });
  const text = await response.text();
  console.log(action, response.status, text.replace(/\s+/g, ' ').slice(0, 280));
}

await soap('GetVolume', '<InstanceID>0</InstanceID><Channel>Master</Channel>');
await soap('SetVolume', '<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>40</DesiredVolume>');
await soap('GetVolume', '<InstanceID>0</InstanceID><Channel>Master</Channel>');
