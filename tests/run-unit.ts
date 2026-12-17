import assert from 'node:assert/strict';
import { deviceFromSightings, type RawSighting } from '../electron/discovery/classify';
import { parseDeviceXml } from '../electron/discovery/description';
import { parseSsdpMessage } from '../electron/discovery/parse';
import { decodeTxt } from '../electron/discovery/txt';
import { isPrivateAddress, subnetBroadcast } from '../shared/net';
import { remoteButtonState } from '../shared/remoteButtons';
import { PowerGuard } from '../shared/safety';
import { resolveUpnpUrl, xmlEscape } from '../shared/upnp';

const now = Date.now();

function sighting(partial: Partial<RawSighting>): RawSighting {
  return {
    address: '192.168.1.20',
    source: 'ssdp',
    seenAt: now,
    ...partial
  };
}

const xml = `<?xml version="1.0"?>
<root>
  <device>
    <deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>
    <friendlyName>客厅电视</friendlyName>
    <manufacturer>Hisense</manufacturer>
    <modelName>HZ32</modelName>
    <UDN>uuid:abc</UDN>
    <serviceList>
      <service>
        <serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>
        <serviceId>urn:upnp-org:serviceId:AVTransport</serviceId>
        <controlURL>/av</controlURL>
        <SCPDURL>/av.xml</SCPDURL>
      </service>
      <service>
        <serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType>
        <controlURL>/rc</controlURL>
      </service>
    </serviceList>
  </device>
</root>`;

const parsed = parseDeviceXml(xml, 'http://192.168.1.20:7676/device.xml');
assert.ok(parsed);
assert.equal(parsed?.friendlyName, '客厅电视');
assert.equal(parsed?.services[0].controlURL, 'http://192.168.1.20:7676/av');

const dlna = deviceFromSightings([
  sighting({
    friendlyName: parsed?.friendlyName,
    manufacturer: parsed?.manufacturer,
    modelName: parsed?.modelName,
    udn: parsed?.udn,
    deviceType: parsed?.deviceType,
    services: parsed?.services,
    location: 'http://192.168.1.20:7676/device.xml'
  })
], undefined, now);
assert.ok(dlna);
assert.equal(dlna?.capabilities.screenMirrorNative, false);
assert.match(dlna?.capabilities.screenMirrorNativeReason ?? '', /不能实时镜像/);
assert.equal(dlna?.capabilities.dlnaMedia, true);
assert.equal(dlna?.capabilities.dlnaLiveDesktop, true);
assert.equal(dlna?.capabilities.googleCastMedia, false);
assert.equal(dlna?.capabilities.remoteProtocol, 'dlna');
assert.equal(dlna?.capabilities.navigation, false);
assert.equal(dlna?.brand, '海信');

const cast = deviceFromSightings([
  sighting({
    source: 'mdns',
    mdnsService: 'googlecast',
    mdnsPort: 8009,
    txt: { fn: '客厅 Chromecast', md: 'Chromecast', id: 'cast1' }
  })
], undefined, now);
assert.equal(cast?.capabilities.screenMirrorNative, false);
assert.equal(cast?.capabilities.googleCastMedia, true);
assert.equal(cast?.capabilities.dlnaMedia, false);
assert.match(cast?.capabilities.browserReceiverReason ?? '', /Chromecast/);

const samsung = deviceFromSightings([
  sighting({
    friendlyName: 'Samsung TV',
    manufacturer: 'Samsung Electronics',
    modelName: 'UN55',
    deviceType: 'urn:schemas-upnp-org:device:MediaRenderer:1',
    services: parsed?.services
  })
], undefined, now);
assert.equal(samsung?.brand, 'Samsung');
assert.equal(samsung?.capabilities.remoteProtocol, 'samsung');
assert.equal(samsung?.capabilities.screenMirrorNative, false);
assert.equal(samsung?.capabilities.hdmi, false);

const airplayTv = deviceFromSightings([
  sighting({
    friendlyName: '客厅电视',
    manufacturer: 'Hisense',
    modelName: '65A',
    deviceType: 'urn:schemas-upnp-org:device:MediaRenderer:1',
    services: parsed?.services
  }),
  sighting({ source: 'mdns', mdnsService: 'airplay', friendlyName: 'Living Room._airplay._tcp.local', mdnsPort: 7000 })
], undefined, now);
assert.equal(airplayTv?.brand, '海信');
assert.equal(airplayTv?.capabilities.airplay, true);
assert.equal(airplayTv?.capabilities.screenMirrorNative, false);
assert.equal(airplayTv?.name, '客厅电视');

const mango = deviceFromSightings([
  sighting({ friendlyName: 'FF 65S535D-676D(192.168.1.9)', deviceType: 'urn:schemas-upnp-org:device:MediaRenderer:1', services: parsed?.services }),
  sighting({ friendlyName: '客厅的芒果TV', manufacturer: 'MGTV', modelName: 'MgtvTVAPP', deviceType: 'urn:schemas-upnp-org:device:MediaRenderer:1', services: parsed?.services })
], undefined, now);
assert.equal(mango?.name, '客厅的芒果TV');
assert.equal(mango?.capabilities.screenMirrorNative, false);

const gateway = deviceFromSightings([
  sighting({ deviceType: 'urn:schemas-upnp-org:device:InternetGatewayDevice:1', friendlyName: 'Router' })
], undefined, now);
assert.equal(gateway, null);

assert.equal(isPrivateAddress('192.168.1.10'), true);
assert.equal(isPrivateAddress('127.0.0.1'), true);
assert.equal(isPrivateAddress('8.8.8.8'), false);
assert.equal(isPrivateAddress('192.168.1.256'), false);
assert.equal(subnetBroadcast('192.168.1.10/24'), '192.168.1.255');

const guard = new PowerGuard(10_000);
assert.equal(guard.tryAcquire(1_000).ok, true);
const blocked = guard.tryAcquire(2_000);
assert.equal(blocked.ok, false);
if (!blocked.ok) assert.equal(blocked.waitMs, 9_000);

assert.equal(remoteButtonState(dlna!, 'volumeUp', true).enabled, true);
assert.equal(remoteButtonState(dlna!, 'volumeUp', true, { volumeWorks: false, volumeReason: '音量无效' }).enabled, false);
assert.equal(remoteButtonState(dlna!, 'mute', true, { volumeWorks: false, muteWorks: true }).enabled, true);
assert.equal(remoteButtonState(dlna!, 'volumeUp', true, { volumeWorks: false, streamVolumeEnabled: true }).enabled, true);
assert.equal(remoteButtonState(dlna!, 'up', true).enabled, false);
assert.match(remoteButtonState(dlna!, 'up', true).reason, /方向键/);
assert.equal(remoteButtonState(dlna!, 'hdmi1', true).enabled, false);
assert.equal(remoteButtonState(null, 'power', false).enabled, false);

const ssdp = parseSsdpMessage('HTTP/1.1 200 OK\r\nLOCATION: http://192.168.1.20/device.xml\r\nST: upnp:rootdevice\r\n\r\n');
assert.equal(ssdp?.headers.location, 'http://192.168.1.20/device.xml');
assert.equal(resolveUpnpUrl('http://192.168.1.5:1400/xml/device_description.xml', '/MediaRenderer/AVTransport/Control'), 'http://192.168.1.5:1400/MediaRenderer/AVTransport/Control');
assert.equal(xmlEscape('A & B'), 'A &amp; B');
const txt = Buffer.from('fn=Test');
assert.deepEqual(decodeTxt(Buffer.concat([Buffer.from([txt.length]), txt])), { fn: 'Test' });

console.log('unit tests passed');
