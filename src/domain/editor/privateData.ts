import type { Point, ViewBox } from '../../contract';
import { isInsideViewBox } from '../coords/viewport';
import { polylineLength } from '../geometry';
import type { StationWorkspace } from './state';

export interface PrivatePlan {
  name: string;
  contentHash: string;
  bytes: Blob;
}

export interface ScaleMeasurement {
  first: Point;
  second: Point;
  meters: number;
  reference: string;
}

export interface PrivateFloor {
  plan?: PrivatePlan;
  calibration?: ScaleMeasurement & { mapHash: string; planHash: string | null };
  drawing?: FloorDrawing;
}

export interface MapMark {
  id: string;
  kind: 'block' | 'icon' | 'text';
  point: Point;
  label: string;
  symbol?: string;
}

export interface FloorDrawing {
  mapHash: string;
  marks: MapMark[];
  /** 반영 전 공개용 SVG. 반영 뒤에도 편집 가능한 표식을 분리해 유지합니다. */
  base?: Blob;
}

export interface FacilityOperations {
  hours: string;
  closedDays: string[];
  status: 'open' | 'maintenance' | 'closed' | '';
}

export interface TransportDetail {
  id: string;
  menuId: string;
  destinationId: string;
  exitMenuId: string;
  direction: string;
  routes: { id: string; number: string; via: string }[];
  detail: string;
  hours: string;
  capacity: number | null;
}

export interface NearbyPlace {
  id: string;
  exitMenuId: string;
  name: string;
  description: string;
  mapUrl: string;
}

/** 브라우저 저장 전용입니다. ZIP과 서버 초안은 이 객체를 읽지 않습니다. */
export interface PrivateEditorData {
  floors?: Record<string, PrivateFloor>;
  facilities?: Record<string, FacilityOperations>;
  transport?: TransportDetail[];
  nearbyPlaces?: NearbyPlace[];
}

export function updatePrivateData(ws: StationWorkspace, patch: Partial<PrivateEditorData>): StationWorkspace {
  return { ...ws, meta: { ...ws.meta, privateEditor: { ...ws.meta.privateEditor, ...patch } } };
}

export function updatePrivateFloor(ws: StationWorkspace, floorId: string, update: (floor: PrivateFloor) => PrivateFloor): StationWorkspace {
  const floors = ws.meta.privateEditor?.floors ?? {};
  return updatePrivateData(ws, { floors: { ...floors, [floorId]: update(floors[floorId] ?? {}) } });
}

export function floorMapHash(ws: StationWorkspace, floorId: string): string | null {
  const floor = ws.draft.data.floors.find(row => row.id === floorId);
  return ws.draft.data.assets.find(asset => asset.id === floor?.mapAssetId)?.contentHash ?? null;
}

export function measureFloorScale(viewBox: ViewBox, measurement: ScaleMeasurement): number | null {
  // reference는 축척 설정 행위의 기록 참조로, 계산 입력이 아닙니다(관리자 근거 코드 입력 없음).
  const { first, second, meters } = measurement;
  if (![first.x, first.y, second.x, second.y, meters].every(Number.isFinite) || meters <= 0 ||
    !isInsideViewBox(first, viewBox) || !isInsideViewBox(second, viewBox)) return null;
  const units = polylineLength([first, second]);
  const scale = meters / units;
  return Number.isFinite(scale) && scale > 0 ? scale : null;
}

export function preservePrivateData(incoming: StationWorkspace, old?: StationWorkspace): StationWorkspace {
  return old?.draft.data.station.id === incoming.draft.data.station.id && old.meta.privateEditor
    ? updatePrivateData(incoming, old.meta.privateEditor) : incoming;
}
