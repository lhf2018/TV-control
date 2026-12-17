export function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function xmlTag(xml: string, name: string): string | null {
  const re = new RegExp(`<(?:[A-Za-z0-9]+:)?${name}[^>]*>([^<]*)</(?:[A-Za-z0-9]+:)?${name}>`, 'i');
  const match = re.exec(xml);
  return match ? decodeXml(match[1].trim()) : null;
}

export function soapFault(xml: string): string | null {
  if (!/Fault/i.test(xml)) return null;
  return xmlTag(xml, 'errorDescription') || xmlTag(xml, 'faultstring') || '电视返回了 SOAP 错误';
}

export function resolveUpnpUrl(location: string, relative: string, urlBase?: string): string {
  if (/^https?:\/\//i.test(relative)) return relative;
  let base = urlBase || location;
  if (urlBase) {
    if (!urlBase.endsWith('/')) base = `${urlBase}/`;
  } else {
    const url = new URL(location);
    url.pathname = url.pathname.replace(/[^/]*$/, '');
    url.search = '';
    url.hash = '';
    base = url.href;
  }
  return new URL(relative, base).href;
}

export function didlLite(title: string, mediaUrl: string, mime: string, upnpClass: string): string {
  const protocol = `http-get:*:${mime}:DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000`;
  const document =
    '<?xml version="1.0"?>' +
    '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">' +
    '<item id="0" parentID="-1" restricted="1">' +
    `<dc:title>${xmlEscape(title)}</dc:title>` +
    `<upnp:class>${xmlEscape(upnpClass)}</upnp:class>` +
    `<res protocolInfo="${xmlEscape(protocol)}">${xmlEscape(mediaUrl)}</res>` +
    '</item></DIDL-Lite>';
  return xmlEscape(document);
}
