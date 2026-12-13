import { browserDecode, extensionProblem, inspectRasterFile, sniffRaster, type RasterInspection } from './rasterFile';
import { PHOTO_MAX_SIDE } from '../domain/editor/photos';

const SOURCE_LIMIT = 32 * 1024 * 1024;
const SOURCE_PIXELS = 48_000_000;
const WEBP_QUALITY = 0.87;

/**
 * 사진 등록·교체(모든 역): 브라우저에서 EXIF 방향을 적용하고 긴 변 1600px 이하 WebP(0.87)로 새 파일을 만듭니다.
 * 원본 파일은 저장하지 않습니다. 시범 운영에서 쓰던 최적화 설정을 그대로 씁니다.
 * 원본 이름의 확장자가 실제 형식과 다르면 기존 검사와 같이 거부합니다.
 */
export async function prepareStationPhoto(file: File): Promise<RasterInspection> {
  if (file.size > SOURCE_LIMIT) return { ok: false, problems: ['원본 사진은 32MiB 이하여야 합니다.'] };
  const source = await readSource(file);
  if (!source.ok) return source;
  const extension = extensionProblem(file.name, source.mimeType);
  if (extension) return { ok: false, problems: [extension] };
  return optimizeRaster(file, '사진 방향을 적용하고 최적화할 수 없습니다. 다른 사진 파일을 선택하세요.');
}

/**
 * 이미 저장된 사진의 일괄 최적화: 같은 설정으로 새 파일을 만들기만 합니다.
 * 실패하면 ok:false를 돌려주며, 호출자는 기존 자산과 파일을 그대로 둡니다.
 */
export async function optimizeStoredPhoto(blob: Blob): Promise<RasterInspection> {
  if (blob.size > SOURCE_LIMIT) return { ok: false, problems: ['32MiB를 넘는 사진입니다.'] };
  const source = await readSource(blob);
  if (!source.ok) return source;
  return optimizeRaster(blob, '사진을 디코딩하거나 WebP로 만들 수 없습니다.');
}

async function readSource(blob: Blob): Promise<{ ok: true; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' } | { ok: false; problems: string[] }> {
  const info = sniffRaster(new Uint8Array(await blob.arrayBuffer()));
  if (!info || info.width * info.height > SOURCE_PIXELS) {
    return { ok: false, problems: ['48MP 이하의 JPG·PNG·WebP 사진을 선택하세요.'] };
  }
  return { ok: true, mimeType: info.mimeType };
}

async function optimizeRaster(blob: Blob, failure: string): Promise<RasterInspection> {
  try {
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    try {
      const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw Error('canvas');
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const encoded = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', WEBP_QUALITY));
      if (!encoded) throw Error('encode');
      // WebP 인코딩을 지원하지 않는 브라우저는 PNG를 돌려줄 수 있어 형식은 바이트로 다시 판별합니다.
      return await inspectRasterFile(encoded, browserDecode);
    } finally { bitmap.close(); }
  } catch {
    return { ok: false, problems: [failure] };
  }
}
