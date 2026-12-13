import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

// 7-1 후속: 화소 한도 검사용 합성 PNG입니다. 실제 역 사진이 아니며 모든 화소가 같은 회색입니다.

function chunk(type: string, data: Buffer) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

const pngs = new Map<string, Uint8Array>();
/** 실제로 디코딩되는 회색 PNG(8비트, 모든 화소가 같은 값)입니다. 가로×세로가 커도 압축 후 수십 KB입니다. */
export function grayPng(width: number, height: number, shade = 0): Uint8Array {
  const key = `${width}x${height}:${shade}`;
  const cached = pngs.get(key);
  if (cached) return cached;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  const raw = Buffer.alloc((width + 1) * height, shade);
  for (let row = 0; row < height; row++) raw[row * (width + 1)] = 0;
  const png = Uint8Array.from(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  pngs.set(key, png);
  return png;
}

export const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
