const av = process.argv[2];
const type = 'urn:schemas-upnp-org:service:AVTransport:1';

async function soap(action, inner) {
  const body =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<s:Body><u:${action} xmlns:u="${type}">${inner}</u:${action}></s:Body></s:Envelope>`;
  const response = await fetch(av, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPAction: `"${type}#${action}"`
    },
    body,
    signal: AbortSignal.timeout(5000)
  });
  const text = await response.text();
  console.log(action, response.status, text.replace(/\s+/g, ' ').slice(0, 320));
}

await soap('GetTransportInfo', '<InstanceID>0</InstanceID>');
await soap('Pause', '<InstanceID>0</InstanceID>');
await soap('GetTransportInfo', '<InstanceID>0</InstanceID>');
await soap('Play', '<InstanceID>0</InstanceID><Speed>1</Speed>');
await soap('GetTransportInfo', '<InstanceID>0</InstanceID>');
