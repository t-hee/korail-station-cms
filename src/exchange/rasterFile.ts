import { sha256Hex } from '../lib/sha256';

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // DATA_SCHEMA §8

export type RasterMime = 'image/png' | 'image/jpeg' | 'image/webp';
export const RASTER_EXT: Record<RasterMime, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const ALLOWED_EXT: Record<RasterMime, readonly string[]> = { 'image/png': ['png'], 'image/jpeg': ['jpg', 'jpeg'], 'image/webp': ['webp'] };

export interface RasterInfo {
  mimeType: RasterMime;
  ext: string;
  width: number;
  height: number;
}

export type RasterInspection =
  | (RasterInfo & { ok: true; bytes: Uint8Array; contentHash: string; byteLength: number })
  | { ok: false; problems: string[] };

/** 매직 바이트로 형식을 판별하고 헤더에서 원본 픽셀 크기를 읽습니다 (확장자·선언 MIME을 믿지 않음). */
export function sniffRaster(b: Uint8Array): RasterInfo | null {
  const u32be = (o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
  const u16be = (o: number) => (b[o]! << 8) | b[o + 1]!;
  const u16le = (o: number) => b[o]! | (b[o + 1]! << 8);
  const u24le = (o: number) => b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16);
  const ascii = (o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

  if (b.length >= 24 && b[0] === 0x89 && ascii(1, 3) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && ascii(12, 4) === 'IHDR') {
    return { mimeType: 'image/png', ext: 'png', width: u32be(16), height: u32be(20) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) return null;
      const marker = b[o + 1]!;
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) {
        o += marker === 0xff ? 1 : 2;
        continue;
      }
      const len = u16be(o + 2);
      // SOF0~SOF15 (DHT C4, JPG C8, DAC CC 제외)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { mimeType: 'image/jpeg', ext: 'jpg', height: u16be(o + 5), width: u16be(o + 7) };
      }
      if (len < 2) return null;
      o += 2 + len;
    }
    return null;
  }
  if (b.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const chunk = ascii(12, 4);
    if (chunk === 'VP8X') return { mimeType: 'image/webp', ext: 'webp', width: u24le(24) + 1, height: u24le(27) + 1 };
    if (chunk === 'VP8L' && b[20] === 0x2f) {
      const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
      return { mimeType: 'image/webp', ext: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      return { mimeType: 'image/webp', ext: 'webp', width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
    }
  }
  return null;
}

/** 파일 이름의 확장자가 실제 형식과 다르면 문제 문장을 돌려줍니다. 이름이나 확장자가 없으면 검사하지 않습니다. */
export function extensionProblem(name: string | undefined, mimeType: RasterMime): string | null {
  const ext = /\.([A-Za-z0-9]+)$/.exec(name ?? '')?.[1]?.toLowerCase();
  return ext !== undefined && !ALLOWED_EXT[mimeType].includes(ext) ? `확장자(.${ext})와 실제 형식(${mimeType})이 다릅니다.` : null;
}

/**
 * 안내 사진 파일 검사 (가져오기 경계): 크기 10MB, 매직 바이트 형식(PNG/JPEG/WebP), 확장자 일치,
 * 헤더 크기 > 0, (브라우저에서) 실제 디코딩 가능·크기 일치, SHA-256.
 * EXIF/개인정보 제거와 사진 사용 권한 확인은 별도 절차입니다.
 */
export async function inspectRasterFile(
  file: Blob & { name?: string },
  decode?: (blob: Blob) => Promise<{ width: number; height: number }>,
): Promise<RasterInspection> {
  if (file.size === 0) return { ok: false, problems: ['빈 파일입니다.'] };
  if (file.size > MAX_PHOTO_BYTES) return { ok: false, problems: ['사진이 10MB를 넘습니다.'] };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = sniffRaster(bytes);
  if (!info) return { ok: false, problems: ['PNG·JPEG·WebP 이미지가 아닙니다.'] };
  const problems: string[] = [];
  const extension = extensionProblem(file.name, info.mimeType);
  if (extension) problems.push(extension);
  if (!(info.width > 0 && info.height > 0)) problems.push('이미지 크기를 읽을 수 없습니다.');
  if (decode && problems.length === 0) {
    try {
      const d = await decode(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: info.mimeType }));
      if (d.width !== info.width || d.height !== info.height) problems.push('디코딩한 크기가 파일 헤더와 다릅니다.');
    } catch {
      problems.push('이미지를 디코딩할 수 없습니다(손상 파일).');
    }
  }
  if (problems.length) return { ok: false, problems };
  return { ok: true, ...info, bytes, contentHash: await sha256Hex(bytes), byteLength: bytes.byteLength };
}

/** 브라우저 디코딩 검사. EXIF 회전을 적용하지 않은 원본 크기로 비교합니다. */
export async function browserDecode(blob: Blob): Promise<{ width: number; height: number }> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'none' });
  try {
    return { width: bmp.width, height: bmp.height };
  } finally {
    bmp.close();
  }
}
