import type { Floor } from '../../contract';
import { addFloorWithMap, setFloorScale } from '../../domain/editor/commands';
import { deleteFloor, renameFloor, replaceFloorMap } from '../../domain/editor/floors';
import { ok, type CommandResult, type StationWorkspace } from '../../domain/editor/state';
import { floorMapHash, measureFloorScale, updatePrivateFloor } from '../../domain/editor/privateData';
import { FloorModal, type FloorModalSubmit } from './components/FloorModal';
import { FloorListScreen } from './screens/FloorListScreen';

export type FloorAction = 'edit' | 'replace-svg' | 'replace-plan' | 'delete';
export type FloorDialog = { mode: 'add' } | { mode: Exclude<FloorAction, 'delete'>; floorId: string };

const assetPath = (ws: StationWorkspace, floor: Floor) =>
  ws.draft.data.assets.find(a => a.id === floor.mapAssetId)?.path;

export function LiveFloors({ ws, onOpen, onManage, onAdd, assetUrls }: {
  ws: StationWorkspace; onOpen: (id: string) => void; onManage: (id: string, action: FloorAction) => void;
  onAdd: () => void; assetUrls: ReadonlyMap<string, string>;
}) {
  return <FloorListScreen floors={ws.draft.data.floors.map(f => ({
    id: f.id, name: f.name.ko || f.id, previewUrl: f.mapAssetId ? (assetUrls.get(f.mapAssetId) ?? null) : null,
    svgName: assetPath(ws, f) ?? '미등록',
    sourceName: ws.meta.privateEditor?.floors?.[f.id]?.plan?.name ?? '이 브라우저에 미등록',
    scaleText: f.metersPerUnit === null ? '미입력' : `1단위 = ${f.metersPerUnit} m`,
  }))} onOpen={onOpen} onManage={onManage} onAdd={onAdd} />;
}

export function confirmFloorDeletion(ws: StationWorkspace, id: string, apply: (r: CommandResult) => boolean) {
  const floor = ws.draft.data.floors.find(f => f.id === id);
  if (floor && window.confirm(`${floor.name.ko || floor.id} 층과 이 브라우저에 저장한 원본 평면도를 삭제하시겠습니까?`)) apply(deleteFloor(ws, id));
}

export function LiveFloorDialog({ ws, action, onClose, onFloorChange, apply, assetUrls }: {
  ws: StationWorkspace; action: FloorDialog; onClose: () => void; onFloorChange: (id: string) => void;
  apply: (r: CommandResult) => boolean;
  assetUrls: ReadonlyMap<string, string>;
}) {
  const floor = action.mode === 'add' ? null : ws.draft.data.floors.find(f => f.id === action.floorId);
  if (action.mode !== 'add' && !floor) return null;

  function submit(values: FloorModalSubmit) {
    const { map, floorNumber, nameKo, nameEn, scale, source, measurement } = values;
    const name = { ko: nameKo, en: nameEn };
    let result: CommandResult;
    if (action.mode === 'add') {
      if (!map) return '지도 SVG 파일을 고르세요.';
      result = addFloorWithMap(ws, floorNumber, name, map);
    } else if (action.mode === 'edit') {
      result = renameFloor(ws, action.floorId, name);
    } else if (action.mode === 'replace-svg') {
      if (!map) return '지도 SVG 파일을 고르세요.';
      result = replaceFloorMap(ws, action.floorId, map);
    } else {
      if (!source) return '원본 평면도 파일을 고르세요.';
      result = ok(ws);
    }
    if (!result.ok) return result.message;
    const id = action.mode === 'add'
      ? result.value.draft.data.floors.find(f => f.order === floorNumber)?.id
      : action.floorId;
    if (id && (action.mode === 'edit' || scale)) {
      result = setFloorScale(result.value, id, scale?.metersPerUnit ?? null);
      if (!result.ok) return result.message;
    }
    if (id && (source || measurement || (floor && action.mode === 'edit' && floor.metersPerUnit !== (scale?.metersPerUnit ?? null)))) {
      const mapHash = floorMapHash(result.value, id);
      const reference = result.value.draft.data.floors.find(f => f.id === id)?.scaleEvidenceRef ?? '';
      result = ok(updatePrivateFloor(result.value, id, previous => {
        const next = { ...previous };
        if (source) next.plan = source;
        if (measurement && mapHash) {
          // 기준점 계산은 이번 축척 설정 기록 참조와 묶어 둡니다(calibratedHere 비교).
          next.calibration = { ...measurement, reference, mapHash };
        } else if (action.mode === 'edit' && floor?.metersPerUnit !== (scale?.metersPerUnit ?? null)) delete next.calibration;
        return next;
      }));
    }
    if (!apply(result)) return '작업공간이 바뀌었습니다. 다시 선택해 주세요.';
    if (action.mode === 'add' && id) onFloorChange(id);
    onClose();
    return null;
  }

  const privateFloor = floor ? ws.meta.privateEditor?.floors?.[floor.id] : undefined;
  const plan = privateFloor?.plan;
  const calibration = privateFloor?.calibration;
  const calibratedHere = floor?.viewBox && calibration && calibration.mapHash === floorMapHash(ws, floor.id) &&
    calibration.reference === floor.scaleEvidenceRef && measureFloorScale(floor.viewBox, calibration) === floor.metersPerUnit;
  const mapUrl = floor?.mapAssetId ? assetUrls.get(floor.mapAssetId) : undefined;
  return <FloorModal workspace mode={action.mode} {...(floor ? { initial: {
    floorNumber: floor.order, nameKo: floor.name.ko, nameEn: floor.name.en, svgName: assetPath(ws, floor) ?? '',
    sourceName: plan?.name ?? '', ...(plan ? { source: plan } : {}),
    ...(floor.viewBox ? { viewBox: floor.viewBox } : {}), ...(mapUrl ? { mapUrl } : {}),
    ...(calibratedHere ? { calibration } : {}),
    scale: floor.metersPerUnit === null ? null : { metersPerUnit: floor.metersPerUnit },
  } } : {})} onCancel={onClose} onSubmit={submit} />;
}
