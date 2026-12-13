import type { Asset, Category, Destination, DirectedEdge, DraftEnvelope, EdgeKind, Floor, LocalizedText, NavigationEntry, NodeRole, Point, QrLocation, Reviewable, Station, StationNode } from '../../contract';
import { dropOrphanAssets } from './assets';
import { scaledDistance, samePoint } from '../geometry';
import { formatObjectId, isObjectId, isQrId, isSlug, isStationId, nextObjectId, type ObjectIdKind } from '../ids';
import { assetRevision, bumpRevision, INITIAL_REVISION } from '../revision';
import { emptyMeta, fail, ok, type CommandResult, type Data, type StationWorkspace } from './state';
import { isInsideViewBox, quantizePoint } from '../coords/viewport';
import { asciiCompare } from '../../lib/ascii';
import { followText, guideForInstruction } from './guideText';
import { inputRecordRef } from './inputRecords';

const text = (ko = '', en = ''): LocalizedText => ({ ko, en });
const unverified = { status: 'unverified', evidence: null } as const;
const INTER_FLOOR_KINDS: readonly EdgeKind[] = ['stairs', 'escalator', 'elevator', 'ramp'];

function newReviewable(): Reviewable {
  return { revision: INITIAL_REVISION, developmentOnly: true, verification: { ...unverified } };
}

/** 내용 변경 시: revision 갱신 + 검증 무효화 (DATA_SCHEMA §4). */
function invalidate<T extends Reviewable>(r: T): T {
  return { ...r, revision: bumpRevision(r.revision), verification: { ...unverified } };
}

function commit(ws: StationWorkspace, data: Data, meta = ws.meta, files = ws.files): StationWorkspace {
  const draft: DraftEnvelope = { ...ws.draft, revision: bumpRevision(ws.draft.revision), data };
  return { draft, files, meta };
}

function issue(ws: StationWorkspace, kind: ObjectIdKind, existing: Iterable<string>) {
  const stationId = ws.draft.data.station.id;
  const r = nextObjectId(stationId, kind, existing, ws.meta.issuedMax[kind]);
  return { id: r.id, meta: { ...ws.meta, issuedMax: { ...ws.meta.issuedMax, [kind]: r.issuedMax } } };
}

// ───────────────────────── 역사 ─────────────────────────

export function createStation(stationId: string, name: LocalizedText): CommandResult {
  if (!isStationId(stationId)) return fail('역 ID는 영문 대문자로 시작하는 대문자·숫자 1~16자여야 합니다.');
  const draft: DraftEnvelope = {
    kind: 'draft',
    schemaVersion: '1.1',
    revision: `${stationId.toLowerCase()}-draft-r1`,
    data: {
      station: { id: stationId, name, operatingHours: null, ...newReviewable() },
      categories: [],
      navigationEntries: [],
      floors: [],
      nodes: [],
      edges: [],
      destinations: [],
      qrLocations: [],
      assets: [],
    },
  };
  return ok({ draft, files: new Map(), meta: emptyMeta() });
}

export function updateStation(ws: StationWorkspace, patch: Partial<Pick<Station, 'name' | 'operatingHours'>>): CommandResult {
  const data = ws.draft.data;
  return ok(commit(ws, { ...data, station: invalidate({ ...data.station, ...patch }) }));
}

type QrFields = Pick<QrLocation, 'id' | 'nodeId' | 'label' | 'description' | 'status' | 'signName'>;

export function saveQr(ws: StationWorkspace, previousId: string | null, fields: QrFields): CommandResult {
  const data = ws.draft.data;
  const current = data.qrLocations.find(q => q.id === previousId);
  if (previousId !== null && !current) return fail('수정할 QR이 없습니다.');
  if (!isQrId(fields.id)) return fail('QR ID는 하이픈으로 구분한 대문자·숫자 형식이어야 합니다.');
  if (data.qrLocations.some(q => (q !== current && q.id === fields.id) || q.legacyOriginIds.includes(fields.id))) {
    return fail('이미 등록된 QR ID 또는 이전 QR 별칭입니다.');
  }
  const node = data.nodes.find(n => n.id === fields.nodeId);
  if (!node || (!node.roles.includes('qr') && current?.nodeId !== node.id)) return fail('QR 역할이 있는 출발 지점을 선택하세요.');
  const entry = current ? invalidate({ ...current, ...fields }) : {
    ...newReviewable(), ...fields, facingDegrees: null, photo: null, aliases: [], legacyOriginIds: [], landmarks: [],
  };
  const qrLocations = current ? data.qrLocations.map(q => q === current ? entry : q) : [...data.qrLocations, entry];
  return ok(commit(ws, { ...data, qrLocations }));
}

export function deleteQr(ws: StationWorkspace, id: string): CommandResult {
  const data = ws.draft.data;
  const photo = data.qrLocations.find(q => q.id === id)?.photo;
  const files = new Map(ws.files);
  const next = dropOrphanAssets({ ...data, qrLocations: data.qrLocations.filter(q => q.id !== id) }, files, photo ? [photo.assetId] : []);
  return ok(commit(ws, next, ws.meta, files));
}

type DestinationFields = Pick<Destination, 'nodeId' | 'name' | 'description' | 'platformNumber'>;

export function saveDestination(ws: StationWorkspace, id: string | null, fields: DestinationFields): CommandResult {
  const data = ws.draft.data;
  const current = data.destinations.find(d => d.id === id);
  if (id !== null && !current) return fail('수정할 목적지가 없습니다.');
  const node = data.nodes.find(n => n.id === fields.nodeId);
  if (!node || (!node.roles.includes('destination') && current?.nodeId !== node.id)) return fail('목적지 역할이 있는 도착 지점을 선택하세요.');
  if (fields.platformNumber !== null && (!Number.isSafeInteger(fields.platformNumber) || fields.platformNumber < 1)) {
    return fail('승강장 번호는 양의 정수여야 합니다.');
  }
  if (current) {
    // 도착 사진 alt는 이름에서 자동으로 채운 값(이전 이름과 같음)이나 빈 언어만 새 이름을 따릅니다(managed-data-contract 4.4).
    const arrivalPhoto = current.arrivalPhoto && { ...current.arrivalPhoto, alt: followText(current.arrivalPhoto.alt, current.name, fields.name) };
    const destinations = data.destinations.map(d => d === current ? invalidate({ ...d, ...fields, arrivalPhoto }) : d);
    return ok(commit(ws, { ...data, destinations }));
  }
  const issued = issue(ws, 'D', data.destinations.map(d => d.id));
  const destination = { id: issued.id, ...newReviewable(), ...fields, arrivalPhoto: null };
  return ok(commit(ws, { ...data, destinations: [...data.destinations, destination] }, issued.meta));
}

export function deleteDestination(ws: StationWorkspace, id: string): CommandResult {
  const data = ws.draft.data;
  const references = data.navigationEntries.filter(e => e.target.kind === 'destinations' && e.target.destinationIds.includes(id)).map(e => e.id);
  if (references.length) return fail('먼저 이 목적지에 연결된 메뉴를 수정하세요.', references);
  const photo = data.destinations.find(d => d.id === id)?.arrivalPhoto;
  const files = new Map(ws.files);
  const next = dropOrphanAssets({ ...data, destinations: data.destinations.filter(d => d.id !== id) }, files, photo ? [photo.assetId] : []);
  return ok(commit(ws, next, ws.meta, files));
}

export function saveCategory(ws: StationWorkspace, id: string, name: LocalizedText, editing: boolean): CommandResult {
  const data = ws.draft.data;
  const current = data.categories.find(c => c.id === id);
  if (!isSlug(id)) return fail('카테고리 ID는 소문자·숫자·하이픈으로 입력하세요.');
  if (editing !== Boolean(current)) return fail('카테고리가 이미 등록됐거나 수정할 카테고리가 없습니다.');
  const entry: Category = current ? { ...current, name } : {
    id, name, order: data.categories.reduce((max, c) => Math.max(max, c.order), 0) + 1,
  };
  const categories = current ? data.categories.map(c => c === current ? entry : c) : [...data.categories, entry];
  return ok(commit(ws, { ...data, categories }));
}

export function deleteCategory(ws: StationWorkspace, id: string): CommandResult {
  const data = ws.draft.data;
  const references = data.navigationEntries.filter(e => e.categoryId === id).map(e => e.id);
  if (references.length) return fail('먼저 이 카테고리에 속한 메뉴를 옮기거나 삭제하세요.', references);
  return ok(commit(ws, { ...data, categories: data.categories.filter(c => c.id !== id) }));
}

type MenuFields = Pick<NavigationEntry, 'id' | 'categoryId' | 'name' | 'legacyMobileDestinationId'> & { destinationIds: string[] };

export function saveDestinationMenu(ws: StationWorkspace, fields: MenuFields, editing: boolean): CommandResult {
  const data = ws.draft.data;
  const current = data.navigationEntries.find(e => e.id === fields.id);
  if (!isSlug(fields.id)) return fail('메뉴 ID는 소문자·숫자·하이픈으로 입력하세요.');
  if (editing !== Boolean(current)) return fail('메뉴가 이미 등록됐거나 수정할 메뉴가 없습니다.');
  if (current && current.target.kind !== 'destinations') return fail('기존 도구·안내 메뉴는 목적지 메뉴로 바꿀 수 없습니다.');
  if (!data.categories.some(c => c.id === fields.categoryId)) return fail('등록된 카테고리를 선택하세요.');
  const { destinationIds, ...rest } = fields;
  if (new Set(destinationIds).size !== destinationIds.length || destinationIds.some(id => !data.destinations.some(d => d.id === id))) {
    return fail('등록된 목적지를 중복 없이 선택하세요.');
  }
  const alias = fields.legacyMobileDestinationId;
  if (alias !== null && !isSlug(alias)) return fail('기존 모바일 연결 ID의 형식을 확인하세요.');
  const entry: NavigationEntry = {
    ...rest,
    order: current?.categoryId === fields.categoryId ? current.order :
      data.navigationEntries.filter(e => e.categoryId === fields.categoryId).reduce((max, e) => Math.max(max, e.order), 0) + 1,
    target: { kind: 'destinations', destinationIds },
    pendingDetail: current?.pendingDetail ?? null,
  };
  const navigationEntries = current ? data.navigationEntries.map(e => e === current ? entry : e) : [...data.navigationEntries, entry];
  return ok(commit(ws, { ...data, navigationEntries }));
}

export function deleteNavigationEntry(ws: StationWorkspace, id: string): CommandResult {
  const data = ws.draft.data;
  if (!data.navigationEntries.some(entry => entry.id === id)) return fail('삭제할 메뉴가 없습니다.');
  return ok(commit(ws, { ...data, navigationEntries: data.navigationEntries.filter(e => e.id !== id) }));
}

export function renameNavigationEntry(ws: StationWorkspace, id: string, ko: string): CommandResult {
  const data = ws.draft.data;
  const entry = data.navigationEntries.find(item => item.id === id);
  const name = ko.trim();
  if (!entry || !name) return fail('메뉴와 변경할 이름을 확인하세요.');
  if (entry.name.ko === name) return ok(ws);
  return ok(commit(ws, {
    ...data,
    navigationEntries: data.navigationEntries.map(item => item === entry ? { ...item, name: { ...item.name, ko: name } } : item),
  }));
}

/** 출입구와 교통수단처럼 카테고리를 공유하는 목록은 선택된 슬롯 안에서 순서를 바꿉니다. */
export function reorderNavigationEntries(ws: StationWorkspace, categoryId: string, ids: readonly string[]): CommandResult {
  const data = ws.draft.data;
  const sorted = data.navigationEntries.filter(entry => entry.categoryId === categoryId)
    .sort((a, b) => a.order - b.order || asciiCompare(a.id, b.id));
  const selected = new Set(ids);
  const current = sorted.filter(entry => selected.has(entry.id));
  if (selected.size !== ids.length || current.length !== ids.length) return fail('순서를 바꿀 메뉴 목록을 다시 확인하세요.');
  if (current.every((entry, index) => entry.id === ids[index])) return ok(ws);

  const duplicateOrder = new Set(sorted.map(entry => entry.order)).size !== sorted.length;
  const nextOrder = new Map<string, number>();
  let next = 0;
  sorted.forEach((entry, index) => {
    const id = selected.has(entry.id) ? ids[next++]! : entry.id;
    nextOrder.set(id, duplicateOrder ? index + 1 : entry.order);
  });
  return ok(commit(ws, {
    ...data,
    navigationEntries: data.navigationEntries.map(entry => {
      const order = nextOrder.get(entry.id);
      return order === undefined || order === entry.order ? entry : { ...entry, order };
    }),
  }));
}

// ───────────────────────── 층·평면도 ─────────────────────────

export interface FloorMapInput {
  bytes: Blob;
  contentHash: string;
  byteLength: number;
  viewBox: NonNullable<Floor['viewBox']>;
  width: number | null;
  height: number | null;
}

/** 층 번호로 `<역>-F<n>` 층을 만들고 평면도 Asset을 연결합니다. */
export function addFloorWithMap(ws: StationWorkspace, floorNumber: number, name: LocalizedText, map: FloorMapInput): CommandResult {
  const stationId = ws.draft.data.station.id;
  if (!Number.isSafeInteger(floorNumber) || floorNumber < 1) return fail('층 번호는 1 이상의 정수여야 합니다.');
  const floorId = formatObjectId(stationId, 'F', floorNumber);
  const data = ws.draft.data;
  if (data.floors.some((f) => f.id === floorId)) return fail(`${floorId} 층이 이미 있습니다.`);
  const a = issue(ws, 'A', data.assets.map((x) => x.id));
  const path = `assets/${a.id}.svg`;
  const size = map.width === null || map.height === null ? { width: null, height: null } : { width: map.width, height: map.height };
  const asset: Asset = {
    id: a.id,
    path,
    contentHash: map.contentHash,
    byteLength: map.byteLength,
    source: 'provided',
    usageApproval: { status: 'pending', evidenceRef: null },
    kind: 'floorMap',
    mimeType: 'image/svg+xml',
    ...size,
    ...newReviewable(),
    revision: assetRevision(a.id),
  } as Asset;
  const floor: Floor = {
    id: floorId,
    name,
    order: floorNumber,
    mapAssetId: a.id,
    viewBox: { ...map.viewBox },
    metersPerUnit: null,
    scaleEvidenceRef: null,
    ...newReviewable(),
  };
  const files = new Map(ws.files);
  files.set(path, map.bytes);
  const meta = { ...a.meta, issuedMax: { ...a.meta.issuedMax, F: Math.max(a.meta.issuedMax.F, floorNumber) } };
  return ok(commit(ws, { ...data, floors: [...data.floors, floor], assets: [...data.assets, asset] }, meta, files));
}

/** 축척을 등록하고 그 층의 모든 같은 층 구간 거리를 다시 계산합니다. */
/**
 * 층 축척 설정. 관리자는 축척 값만 넣고 근거 코드는 받지 않습니다.
 * 값이 바뀌면 scaleEvidenceRef에 이 입력 행위의 내부 기록 참조(inputRecordRef 'scale')를 넣고,
 * 값이 같으면 아무것도 바꾸지 않습니다(손으로 넣었던 예전 근거와 근거 없는 예전 축척 포함). null이면 축척과 참조를 함께 비웁니다.
 * evidenceRef를 명시하면(합성 fixture·시범 사본 정리) 그 값을 씁니다.
 */
export function setFloorScale(ws: StationWorkspace, floorId: string, metersPerUnit: number | null, evidenceRef?: string | null, now: Date = new Date()): CommandResult {
  const data = ws.draft.data;
  const floor = data.floors.find((f) => f.id === floorId);
  if (!floor) return fail('층을 찾을 수 없습니다.');
  if (metersPerUnit !== null && !(Number.isFinite(metersPerUnit) && metersPerUnit > 0)) return fail('축척은 0보다 큰 수여야 합니다.');
  const explicit = evidenceRef?.trim() ? evidenceRef : null;
  // 같은 축척 값을 다시 저장(층 이름만 고친 경우 등)하면 참조를 새로 만들지 않습니다. 기존 근거가 없던 축척도 그대로 둡니다.
  if (floor.metersPerUnit === metersPerUnit && (explicit === null || floor.scaleEvidenceRef === explicit)) return ok(ws);
  const revision = bumpRevision(floor.revision);
  const ref = metersPerUnit === null ? null : explicit ?? inputRecordRef('scale', floor.id, revision, now);
  const nextFloor = invalidate({ ...floor, metersPerUnit, scaleEvidenceRef: ref });
  const floorNodeIds = new Set(data.nodes.filter((n) => n.floorId === floorId).map((n) => n.id));
  const edges = data.edges.map((e) =>
    floorNodeIds.has(e.fromNodeId) && floorNodeIds.has(e.toNodeId) ? recomputeDistance(e, nextFloor) : e,
  );
  return ok(commit(ws, { ...data, floors: data.floors.map((f) => (f.id === floorId ? nextFloor : f)), edges }));
}

function recomputeDistance(edge: DirectedEdge, floor: Floor): DirectedEdge {
  const d = scaledDistance(edge.geometry, floor);
  const cur = edge.distanceMeters;
  const same = d === null ? cur === null : cur !== null && cur.value === d.value && cur.source === d.source && cur.evidenceRef === d.evidenceRef;
  if (same) return edge;
  // 수동 입력값(survey/estimate)은 덮어쓰지 않습니다.
  if (cur !== null && cur.source !== 'scaledMap') return edge;
  return invalidate({ ...edge, distanceMeters: d });
}

// ───────────────────────── 지점 ─────────────────────────

export function addNode(ws: StationWorkspace, floorId: string, point: Point, name: LocalizedText = text()): CommandResult<{ ws: StationWorkspace; nodeId: string }> {
  const data = ws.draft.data;
  const floor = data.floors.find((f) => f.id === floorId);
  if (!floor) return fail('층을 찾을 수 없습니다.');
  const p = quantizePoint(point);
  if (floor.viewBox && !isInsideViewBox(p, floor.viewBox)) return fail('지점은 평면도 범위 안에 있어야 합니다.');
  const n = issue(ws, 'N', data.nodes.map((x) => x.id));
  const node: StationNode = { id: n.id, floorId, name, point: p, roles: [], ...newReviewable() };
  return ok({ ws: commit(ws, { ...data, nodes: [...data.nodes, node] }, n.meta), nodeId: n.id });
}

export function updateNode(ws: StationWorkspace, nodeId: string, patch: { name?: LocalizedText; roles?: NodeRole[] }): CommandResult {
  const data = ws.draft.data;
  const node = data.nodes.find((n) => n.id === nodeId);
  if (!node) return fail('지점을 찾을 수 없습니다.');
  const roles = patch.roles ? [...new Set(patch.roles)] : node.roles;
  if (node.roles.includes('qr') && !roles.includes('qr') && data.qrLocations.some(q => q.nodeId === nodeId)) {
    return fail('먼저 연결된 QR을 다른 지점으로 옮기거나 삭제하세요.');
  }
  if (node.roles.includes('destination') && !roles.includes('destination') && data.destinations.some(d => d.nodeId === nodeId)) {
    return fail('먼저 연결된 목적지를 다른 지점으로 옮기거나 삭제하세요.');
  }
  const name = patch.name ?? node.name;
  if (name.ko === node.name.ko && name.en === node.name.en && roles.join() === node.roles.join()) return ok(ws);
  const next = invalidate({ ...node, name, roles });
  return ok(commit(ws, { ...data, nodes: data.nodes.map((n) => (n.id === nodeId ? next : n)) }));
}

/**
 * 지점 이동: 연결된 같은 층 구간의 끝점 geometry를 함께 옮기고 거리를 다시 계산하며,
 * 지점·연결 구간·QR·목적지의 검증을 무효화합니다 (DATA_SCHEMA §4).
 */
export function moveNode(ws: StationWorkspace, nodeId: string, point: Point): CommandResult {
  const data = ws.draft.data;
  const node = data.nodes.find((n) => n.id === nodeId);
  if (!node) return fail('지점을 찾을 수 없습니다.');
  const floor = data.floors.find((f) => f.id === node.floorId);
  if (!floor) return fail('층을 찾을 수 없습니다.');
  const p = quantizePoint(point);
  if (floor.viewBox && !isInsideViewBox(p, floor.viewBox)) return fail('지점은 평면도 범위 안에 있어야 합니다.');
  if (samePoint(p, node.point)) return ok(ws);
  const nextNode = invalidate({ ...node, point: p });
  const edges = data.edges.map((e) => {
    if (e.fromNodeId !== nodeId && e.toNodeId !== nodeId) return e;
    if (e.geometry.length < 2) return invalidate(e);
    const g = e.geometry.map((q) => ({ ...q }));
    if (e.fromNodeId === nodeId) g[0] = { ...p };
    if (e.toNodeId === nodeId) g[g.length - 1] = { ...p };
    const moved = invalidate({ ...e, geometry: g });
    return recomputeDistance({ ...moved, distanceMeters: e.distanceMeters?.source === 'scaledMap' ? null : e.distanceMeters }, floor);
  });
  const qrLocations = data.qrLocations.map((q) => (q.nodeId === nodeId ? invalidate(q) : q));
  const destinations = data.destinations.map((d) => (d.nodeId === nodeId ? invalidate(d) : d));
  return ok(commit(ws, { ...data, nodes: data.nodes.map((n) => (n.id === nodeId ? nextNode : n)), edges, qrLocations, destinations }));
}

export function nodeReferences(data: Data, nodeId: string): string[] {
  return [
    ...data.edges.filter((e) => e.fromNodeId === nodeId || e.toNodeId === nodeId).map((e) => e.id),
    ...data.qrLocations.filter((q) => q.nodeId === nodeId).map((q) => q.id),
    ...data.destinations.filter((d) => d.nodeId === nodeId).map((d) => d.id),
  ];
}

/** 참조가 남아 있으면 삭제를 차단합니다. 삭제된 ID는 재사용하지 않습니다. */
export function deleteNode(ws: StationWorkspace, nodeId: string): CommandResult {
  const data = ws.draft.data;
  if (!data.nodes.some((n) => n.id === nodeId)) return fail('지점을 찾을 수 없습니다.');
  const refs = nodeReferences(data, nodeId);
  if (refs.length) return fail('이 지점을 참조하는 항목이 있어 삭제할 수 없습니다. 먼저 연결을 지우세요.', refs);
  return ok(commit(ws, { ...data, nodes: data.nodes.filter((n) => n.id !== nodeId) }));
}

// ───────────────────────── 구간 ─────────────────────────

export interface NewEdgeOptions {
  kind: EdgeKind;
  /** 반대 방향 구간도 별도 ID로 함께 만듭니다. 사진·문구·검증은 복제하지 않습니다. */
  withReverse: boolean;
}

export function defaultStepFree(kind: EdgeKind): boolean | null {
  return kind === 'stairs' || kind === 'escalator' ? false : true;
}

function blankEdge(id: string, from: StationNode, to: StationNode, kind: EdgeKind, floor: Floor | null): DirectedEdge {
  const geometry = from.floorId === to.floorId ? [{ ...from.point }, { ...to.point }] : [];
  return {
    id,
    fromNodeId: from.id,
    toNodeId: to.id,
    kind,
    reverseEdgeId: null,
    geometry,
    distanceMeters: floor ? scaledDistance(geometry, floor) : null,
    estimatedSeconds: null,
    stepFree: defaultStepFree(kind),
    wheelchairVerified: false,
    status: 'open',
    guide: {
      title: text(),
      instruction: text(),
      requiredPhoto: '',
      landmark: null,
      photo: null,
      arrow: null,
      direction: null,
      stepMap: null,
      ...newReviewable(),
    },
    ...newReviewable(),
  };
}

export function addEdge(ws: StationWorkspace, fromNodeId: string, toNodeId: string, opts: NewEdgeOptions): CommandResult<{ ws: StationWorkspace; edgeIds: string[] }> {
  const data = ws.draft.data;
  if (fromNodeId === toNodeId) return fail('같은 지점끼리는 구간을 만들 수 없습니다.');
  const from = data.nodes.find((n) => n.id === fromNodeId);
  const to = data.nodes.find((n) => n.id === toNodeId);
  if (!from || !to) return fail('지점을 찾을 수 없습니다.');
  const sameFloor = from.floorId === to.floorId;
  if (!sameFloor && !INTER_FLOOR_KINDS.includes(opts.kind)) return fail('층 사이 구간은 계단·에스컬레이터·엘리베이터·경사로만 가능합니다.');
  if (data.edges.some((e) => e.fromNodeId === fromNodeId && e.toNodeId === toNodeId)) return fail('같은 방향 구간이 이미 있습니다.');
  const floor = sameFloor ? (data.floors.find((f) => f.id === from.floorId) ?? null) : null;
  const a = issue(ws, 'E', data.edges.map((e) => e.id));
  let meta = a.meta;
  const forward = blankEdge(a.id, from, to, opts.kind, floor);
  const created: DirectedEdge[] = [forward];
  const existingReverse = data.edges.find((e) => e.fromNodeId === toNodeId && e.toNodeId === fromNodeId && e.reverseEdgeId === null);
  let edges = data.edges;
  if (existingReverse) {
    forward.reverseEdgeId = existingReverse.id;
    edges = edges.map((e) => (e.id === existingReverse.id ? invalidate({ ...e, reverseEdgeId: forward.id }) : e));
  } else if (opts.withReverse) {
    const b = issue({ ...ws, meta }, 'E', [...data.edges.map((e) => e.id), a.id]);
    meta = b.meta;
    const backward = blankEdge(b.id, to, from, opts.kind, floor);
    backward.geometry = [...forward.geometry].reverse().map((p) => ({ ...p }));
    forward.reverseEdgeId = backward.id;
    backward.reverseEdgeId = forward.id;
    created.push(backward);
  }
  return ok({ ws: commit(ws, { ...data, edges: [...edges, ...created] }, meta), edgeIds: created.map((e) => e.id) });
}

export interface EdgePatch {
  kind?: EdgeKind;
  stepFree?: boolean | null;
  status?: DirectedEdge['status'];
}

export function updateEdge(ws: StationWorkspace, edgeId: string, patch: EdgePatch): CommandResult {
  const data = ws.draft.data;
  const edge = data.edges.find((e) => e.id === edgeId);
  if (!edge) return fail('구간을 찾을 수 없습니다.');
  const from = data.nodes.find((n) => n.id === edge.fromNodeId);
  const to = data.nodes.find((n) => n.id === edge.toNodeId);
  const kind = patch.kind ?? edge.kind;
  if (from && to && from.floorId !== to.floorId && !INTER_FLOOR_KINDS.includes(kind)) return fail('층 사이 구간은 계단·에스컬레이터·엘리베이터·경사로만 가능합니다.');
  let stepFree = patch.stepFree !== undefined ? patch.stepFree : edge.stepFree;
  if (patch.kind && patch.kind !== edge.kind && patch.stepFree === undefined) stepFree = defaultStepFree(kind);
  if ((kind === 'stairs' || kind === 'escalator') && stepFree === true) return fail('계단·에스컬레이터 구간은 단차 없음(stepFree)으로 표시할 수 없습니다.');
  const status = patch.status ?? edge.status;
  if (kind === edge.kind && stepFree === edge.stepFree && status === edge.status) return ok(ws);
  const next = invalidate({ ...edge, kind, stepFree, status });
  return ok(commit(ws, { ...data, edges: data.edges.map((e) => (e.id === edgeId ? next : e)) }));
}

/**
 * 구간 실측 거리(선택). 관리자는 m 값만 넣고 근거 코드는 받지 않습니다.
 * 값이 바뀌면 evidenceRef에 이 입력 행위의 내부 기록 참조(inputRecordRef 'distance')를 넣고,
 * 같은 실측값을 다시 넣으면 기존 참조를 그대로 둡니다. null이면 실측값을 지우고 축척 기반 값(근거 있는 축척이 있을 때만) 또는 null로 둡니다.
 * 측정하지 않은 거리를 만들지 않습니다. evidenceRef를 명시하면(합성 fixture) 그 값을 씁니다.
 */
export function setSurveyDistance(ws: StationWorkspace, edgeId: string, meters: number | null, evidenceRef?: string, now: Date = new Date()): CommandResult {
  const data = ws.draft.data;
  const edge = data.edges.find(e => e.id === edgeId);
  if (!edge) return fail('구간을 찾을 수 없습니다.');
  const explicit = evidenceRef?.trim() || null;
  const [whole = '', fractional = ''] = String(meters).split('.');
  const millimeters = whole + fractional.padEnd(3, '0');
  if (meters !== null && (meters <= 0 || fractional.length > 3 || !/^\d+$/.test(millimeters) ||
    BigInt(millimeters) > BigInt(Number.MAX_SAFE_INTEGER))) {
    return fail('실측 거리는 0보다 큰 m 값으로 소수 셋째 자리까지 입력하세요.');
  }
  const current = edge.distanceMeters;
  if (meters !== null && current?.source === 'survey' && current.value === meters && (explicit === null || current.evidenceRef === explicit)) return ok(ws);
  const floorId = data.nodes.find(n => n.id === edge.fromNodeId)?.floorId;
  const floor = data.floors.find(f => f.id === floorId);
  const revision = bumpRevision(edge.revision);
  const distanceMeters = meters === null ? (floor && edge.geometry.length > 1 ? scaledDistance(edge.geometry, floor) : null)
    : { value: meters, source: 'survey' as const, evidenceRef: explicit ?? inputRecordRef('distance', edge.id, revision, now) };
  const next = invalidate({ ...edge, distanceMeters });
  return ok(commit(ws, { ...data, edges: data.edges.map(e => e.id === edgeId ? next : e) }));
}

/**
 * 구간 안내 문구 편집. 관리자 화면은 instruction(과 기존 landmark)만 보냅니다. 문구 변경은 안내(guide) 검증을 무효화합니다.
 * instruction이 바뀌면 guideForInstruction 규칙으로 title·requiredPhoto·alt를 함께 맞춥니다.
 * title·requiredPhoto를 명시해 보내면(합성 fixture 등) 그 값을 우선합니다.
 * 바뀐 값이 없으면 아무것도 바꾸지 않습니다(구간을 열거나 다른 필드를 고쳐도 안내는 그대로).
 */
export function updateEdgeGuideText(
  ws: StationWorkspace,
  edgeId: string,
  patch: { title?: LocalizedText; instruction?: LocalizedText; landmark?: LocalizedText | null; requiredPhoto?: string },
): CommandResult {
  const data = ws.draft.data;
  const edge = data.edges.find((e) => e.id === edgeId);
  if (!edge) return fail('구간을 찾을 수 없습니다.');
  const g = edge.guide;
  const derived = guideForInstruction(g, patch.instruction ?? g.instruction);
  const next = {
    ...g,
    ...derived,
    title: patch.title ?? derived.title,
    requiredPhoto: patch.requiredPhoto ?? derived.requiredPhoto,
    landmark: patch.landmark !== undefined ? patch.landmark : g.landmark,
  };
  const eq = (a: LocalizedText | null, b: LocalizedText | null) => (a === null || b === null ? a === b : a.ko === b.ko && a.en === b.en);
  if (eq(next.title, g.title) && eq(next.instruction, g.instruction) && eq(next.landmark, g.landmark) && next.requiredPhoto === g.requiredPhoto &&
    next.photo === g.photo && next.stepMap === g.stepMap) return ok(ws);
  const nextEdge = { ...edge, guide: invalidate(next) };
  return ok(commit(ws, { ...data, edges: data.edges.map((e) => (e.id === edgeId ? nextEdge : e)) }));
}

/** 중간점 편집. 끝점은 노드 좌표와 같아야 하므로 끝점이 아닌 점만 바꿉니다. */
export function setEdgeMidpoints(ws: StationWorkspace, edgeId: string, midpoints: readonly Point[]): CommandResult {
  const data = ws.draft.data;
  const edge = data.edges.find((e) => e.id === edgeId);
  if (!edge) return fail('구간을 찾을 수 없습니다.');
  if (edge.geometry.length < 2) return fail('층 사이 구간에는 경로선을 그릴 수 없습니다.');
  const from = data.nodes.find((n) => n.id === edge.fromNodeId);
  const floor = from ? data.floors.find((f) => f.id === from.floorId) : undefined;
  if (!floor) return fail('층을 찾을 수 없습니다.');
  const mids = midpoints.map(quantizePoint);
  if (floor.viewBox && !mids.every((p) => isInsideViewBox(p, floor.viewBox!))) return fail('중간점은 평면도 범위 안에 있어야 합니다.');
  const geometry = [{ ...edge.geometry[0]! }, ...mids, { ...edge.geometry[edge.geometry.length - 1]! }];
  if (geometry.length === edge.geometry.length && geometry.every((p, i) => samePoint(p, edge.geometry[i]!))) return ok(ws);
  const moved = invalidate({ ...edge, geometry });
  const next = recomputeDistance({ ...moved, distanceMeters: edge.distanceMeters?.source === 'scaledMap' ? null : edge.distanceMeters }, floor);
  return ok(commit(ws, { ...data, edges: data.edges.map((e) => (e.id === edgeId ? next : e)) }));
}

/** 구간 삭제. 반대 방향 구간의 상호 참조를 끊습니다. 다른 방향 구간은 남습니다. */
export function deleteEdge(ws: StationWorkspace, edgeId: string): CommandResult {
  const data = ws.draft.data;
  const edge = data.edges.find((e) => e.id === edgeId);
  if (!edge) return fail('구간을 찾을 수 없습니다.');
  const edges = data.edges
    .filter((e) => e.id !== edgeId)
    .map((e) => (e.reverseEdgeId === edgeId ? invalidate({ ...e, reverseEdgeId: null }) : e));
  const files = new Map(ws.files);
  const assets = [edge.guide.photo, edge.guide.stepMap].flatMap(ref => ref ? [ref.assetId] : []);
  return ok(commit(ws, dropOrphanAssets({ ...data, edges }, files, assets), ws.meta, files));
}

/** 편집 보조 검사: 같은 층 geometry 끝점이 노드 좌표와 같은지, 역방향 상호 참조가 맞는지. 공통 validator가 아닙니다. */
export function editorConsistencyProblems(data: Data): string[] {
  const problems: string[] = [];
  const stationId = data.station.id;
  const nodes = new Map(data.nodes.map((n) => [n.id, n]));
  const edges = new Map(data.edges.map((e) => [e.id, e]));
  for (const n of data.nodes) if (!isObjectId(n.id, 'N', stationId)) problems.push(`${n.id}: ID 형식`);
  for (const e of data.edges) {
    if (!isObjectId(e.id, 'E', stationId)) problems.push(`${e.id}: ID 형식`);
    const f = nodes.get(e.fromNodeId);
    const t = nodes.get(e.toNodeId);
    if (!f || !t) {
      problems.push(`${e.id}: 끝점 지점 없음`);
      continue;
    }
    if (f.floorId === t.floorId) {
      if (e.geometry.length < 2 || !samePoint(e.geometry[0]!, f.point) || !samePoint(e.geometry[e.geometry.length - 1]!, t.point)) {
        problems.push(`${e.id}: 경로선 끝점이 지점 좌표와 다름`);
      }
    } else if (e.geometry.length !== 0) problems.push(`${e.id}: 층간 구간 경로선은 비어 있어야 함`);
    if (e.reverseEdgeId !== null) {
      const r = edges.get(e.reverseEdgeId);
      if (!r || r.reverseEdgeId !== e.id || r.fromNodeId !== e.toNodeId || r.toNodeId !== e.fromNodeId) problems.push(`${e.id}: 반대 방향 참조 불일치`);
    }
  }
  return problems;
}
