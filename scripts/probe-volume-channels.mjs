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
  return { status: response.status, text: text.replace(/\s+/g, ' ').slice(0, 360) };
}

const channels = ['Master', '0', '1', '2', 'LF', 'RF', 'MasterClock'];
for (const channel of channels) {
  const get = await soap('GetVolume', `<InstanceID>0</InstanceID><Channel>${channel}</Channel>`);
  console.log('GetVolume', channel, get.status, get.text);
  const set = await soap(
    'SetVolume',
    `<InstanceID>0</InstanceID><Channel>${channel}</Channel><DesiredVolume>42</DesiredVolume>`
  );
  console.log('SetVolume', channel, set.status, set.text);
  const again = await soap('GetVolume', `<InstanceID>0</InstanceID><Channel>${channel}</Channel>`);
  console.log('GetAgain', channel, again.status, again.text);
  console.log('---');
}

for (const channel of ['Master', '0']) {
  const get = await soap('GetVolumeDB', `<InstanceID>0</InstanceID><Channel>${channel}</Channel>`);
  console.log('GetVolumeDB', channel, get.status, get.text);
  const set = await soap(
    'SetVolumeDB',
    `<InstanceID>0</InstanceID><Channel>${channel}</Channel><DesiredVolume>-2000</DesiredVolume>`
  );
  console.log('SetVolumeDB', channel, set.status, set.text);
}
