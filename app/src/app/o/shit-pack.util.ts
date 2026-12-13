const UTF8_ENC = new TextEncoder();

export function packShitCell(raw: string): string {
  return raw
    .replace(/%/g, '%25')
    .replace(/#/g, '%23')
    .replace(/\u00a4/g, '%A4')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A')
    .replace(/\t/g, '%09')
    .replace(/ /g, '\u00b7');
}

export function unpackShitCell(wire: string): string {
  return wire
    .replace(/\u00b7/g, ' ')
    .replace(/%A4/gi, '\u00a4')
    .replace(/%23/gi, '#')
    .replace(/%0D/gi, '\r')
    .replace(/%0A/gi, '\n')
    .replace(/%09/gi, '\t')
    .replace(/%25/gi, '%');
}

export function utf8ByteCount(text: string): number {
  return UTF8_ENC.encode(text).byteLength;
}
