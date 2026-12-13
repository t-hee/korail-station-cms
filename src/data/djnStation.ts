import djn3fSvg from './stations/djn-3f.svg?raw';
import { addFloorWithMap, createStation } from '../domain/editor/commands';
import type { StationWorkspace } from '../domain/editor/state';
import { inspectSvgFile } from '../exchange/svgFile';

/**
 * 대전역(DJN) 기본 데이터: 사용자가 만든 3층 지도(Figma `Map / 대전역 3F`, 1400×680).
 * 지점·구간·사진은 넣지 않습니다(관리자가 CMS에서 입력). 현장 검증 전이므로 모두 미검증·개발용입니다.
 */
export const DJN_STATION_ID = 'DJN';
export const DJN_3F_NUMBER = 3;
/**
 * 5단계: 축척과 근거는 기본 데이터에 넣지 않습니다. 내부 도면에서 옮긴 근거 문자열을 공개 저장소에 두지 않고,
 * 실제로 일어나지 않은 축척 입력 기록을 만들지 않기 위해서입니다. 관리자가 CMS 층 화면에서 축척을 정하면 입력 기록이 붙습니다.
 */

/**
 * 대전역 3층 지도를 붙인 작업본을 만듭니다.
 * - existing이 없으면 새 DJN 역사를 만듭니다.
 * - existing에 층이 하나도 없으면 그 역사에 3층 지도를 붙입니다.
 * - existing에 이미 층이 있으면 건드리지 않고 null을 돌려줍니다(사용자 작업 보존).
 */
export async function buildDjnWorkspace(existing: StationWorkspace | null, parser?: DOMParser): Promise<StationWorkspace | null> {
  if (existing && existing.draft.data.floors.length > 0) return null;
  let ws = existing;
  if (!ws) {
    const created = createStation(DJN_STATION_ID, { ko: '대전역', en: 'Daejeon' });
    if (!created.ok) throw new Error(created.message);
    ws = created.value;
  }
  const svg = await inspectSvgFile(new Blob([djn3fSvg], { type: 'image/svg+xml' }), parser);
  if (!svg.ok) throw new Error(`대전역 3층 지도 검사 실패: ${svg.problems.join(' ')}`);
  const withFloor = addFloorWithMap(ws, DJN_3F_NUMBER, { ko: '3층', en: '3F' }, {
    bytes: new Blob([svg.bytes as Uint8Array<ArrayBuffer>], { type: 'image/svg+xml' }),
    contentHash: svg.contentHash,
    byteLength: svg.byteLength,
    viewBox: svg.root.viewBox,
    width: svg.root.width,
    height: svg.root.height,
  });
  if (!withFloor.ok) throw new Error(withFloor.message);
  return withFloor.value;
}
