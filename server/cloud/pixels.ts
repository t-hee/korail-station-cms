import { sniffCmsRaster } from '../../vendor/mobile-station/src/dev/cms/media.ts';
import type { PackageFile } from '../../vendor/mobile-station/packages/station-core/src/index.ts';

/**
 * 모바일 공개본 로더(모바일 src/cloud/publishedLoader.ts)의 래스터 화소 합계 한도입니다.
 * 모바일은 합계가 이 값을 넘으면(같으면 통과) 공개본 전체를 거부합니다(pixel-limit).
 */
export const MOBILE_PIXEL_LIMIT = 64_000_000;

type PixelAsset = { id: string; path: string; mimeType: string; contentHash: string; byteLength: number; width: number | null; height: number | null };

export interface PixelCount {
  /** 확인한 래스터 화소 합계(가로×세로) */
  total: number;
  limit: number;
  /** 파일·해시·형식·크기를 문서와 맞춰 확인하지 못한 래스터 자산 ID(ASCII 순서) */
  unverifiedAssetIds: string[];
}

/**
 * 공개 대상 자산의 래스터 화소 합계를 모바일 로더와 같은 기준으로 셉니다.
 * - 공개 문서의 자산 항목마다 한 번 셉니다. 같은 자산을 여러 곳에서 참조해도 한 번이고,
 *   바이트가 같아도 자산 ID가 다르면 모바일처럼 각각 셉니다.
 * - SVG는 모바일처럼 종류가 아니라 MIME(image/svg+xml)으로 뺍니다.
 * - 래스터는 저장된 실제 파일 헤더의 가로×세로를 모바일과 같은 판독 함수(sniffCmsRaster)로 읽습니다.
 *   문서에 적힌 width·height만 믿지 않습니다.
 * - 파일이 없거나 해시·바이트 수·형식·크기가 문서와 다르면 화소를 확인하지 못한 자산으로 돌려줍니다.
 *   모바일은 이런 자료를 거부하므로 호출부가 게시를 막습니다.
 * Worker에는 래스터 디코더가 없어 디코딩 결과까지는 대조하지 않습니다. 모바일은 디코딩한 크기가 헤더와 다르면 사진을 거부합니다.
 */
export function publicationPixels(assets: readonly PixelAsset[], files: readonly PackageFile[], contents: ReadonlyMap<string, Uint8Array>): PixelCount {
  const byPath = new Map(files.map(file => [file.path, file]));
  let total = 0;
  const unverified: string[] = [];
  for (const asset of assets) {
    if (asset.mimeType === 'image/svg+xml') continue;
    const file = byPath.get(asset.path);
    const bytes = contents.get(asset.path);
    const info = bytes ? sniffCmsRaster(bytes) : null;
    if (!file || !bytes || !info || info.width === null || info.height === null || file.contentHash !== asset.contentHash
      || file.byteLength !== asset.byteLength || bytes.byteLength !== asset.byteLength || info.mimeType !== asset.mimeType
      || info.width !== asset.width || info.height !== asset.height) {
      unverified.push(asset.id);
      continue;
    }
    total += info.width * info.height;
  }
  return { total, limit: MOBILE_PIXEL_LIMIT, unverifiedAssetIds: unverified.sort() };
}
