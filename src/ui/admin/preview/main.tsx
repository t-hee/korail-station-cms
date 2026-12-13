/**
 * 디자인 확인용 미리보기 페이지 (개발 서버 /src/ui/admin/preview/index.html).
 * 실제 앱(src/app)과 저장소·테스트에 연결되지 않습니다. 아래 데이터는 Figma 화면의 예시 값이며 실제 역 자료가 아닙니다.
 */
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AdminShell, type AdminMenu } from '../AdminShell';
import { FacilitiesScreen } from '../screens/FacilitiesScreen';
import { TransportScreen, type TransportType } from '../screens/TransportScreen';
import { createStation } from '../../../domain/editor/commands';
import { HomeScreen, type FacilityStatusRow } from '../screens/HomeScreen';
import { formatDays } from '../components/Dropdown';
import type { ItemStatus } from '../data/itemRow';
import { BUS_SUMMARY_COLUMNS, ExitScreen, PARKING_SUMMARY_COLUMNS, type SummarySection } from '../screens/ExitScreen';
import { busRowsForExit, parkingRowsForExit, type ExitView } from '../data/exitView';
import type { ItemRow } from '../data/itemRow';
import type { DropdownOption } from '../components/Dropdown';
import { FloorListScreen, type FloorCardView } from '../screens/FloorListScreen';
import { MapEditScreen, type FloorMenuAction } from '../screens/MapEditScreen';
import { FloorModal, type FloorModalInitial, type FloorModalMode } from '../components/FloorModal';
import { ConfirmDeleteModal } from '../components/ConfirmDelete';
import { RouteEditScreen } from '../screens/RouteEditScreen';
import { initialWorkspaces } from '../../workspace/workspaces';
import { useAssetUrls } from '../../workspace/useAssetUrls';
import { testAssetUrl } from '../../../data/testStation';
import type { StationWorkspace } from '../../../domain/editor/state';
import { addFloorWithMap, deleteEdge, deleteNode, setFloorScale } from '../../../domain/editor/commands';
import { deleteFloor, renameFloor, replaceFloorMap } from '../../../domain/editor/floors';
import { useObjectUrl } from '../../workspace/useObjectUrl';
import djn3f from '../../../data/stations/djn-3f.svg?raw';
import testFloor from '../../../../contract/v1.1/assets/TEST-A001.svg?raw';

/*
 * 지도 편집기 HTML: 편집기 저장소(wayfinding-map-editor)의 index.html을 vendor/map-editor.html로 복사해 두면
 * 미리보기에서 iframe(srcdoc)으로 띄움. 파일이 없으면 안내만 보여 줌(저장소에는 넣지 않음).
 * 실제 앱에서는 editorUrl(배포된 편집기 주소)을 씀.
 */
const EDITOR_HTML =
  Object.values(
    import.meta.glob<string>('./vendor/map-editor.html', {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  )[0] ?? null;

interface PreviewFloor {
  id: string;
  floorNumber: number;
  name: string;
  nameEn: string;
  svgName: string;
  sourceName: string;
  scale: { metersPerUnit: number } | null;
  svgText: string;
}
const scaleText = (f: PreviewFloor) => (f.scale ? `1단위 = ${f.scale.metersPerUnit}m` : '');
const svgUrl = (text: string) => URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
const INITIAL_FLOORS: PreviewFloor[] = [
  // 3층: 저장소에 있는 대전역 3층 지도(src/data/stations/djn-3f.svg) · 2층: 계약 패키지의 시험용 지도
  {
    id: 'DJN-F003',
    floorNumber: 3,
    name: '3층',
    nameEn: '3F',
    svgName: 'djn-3f.svg',
    sourceName: 'sample-3f-plan.pdf',
    scale: { metersPerUnit: 0.133 },
    svgText: djn3f,
  },
  {
    id: 'DJN-F002',
    name: '2층',
    floorNumber: 2,
    nameEn: '2F',
    svgName: 'TEST-A001.svg (시험용)',
    sourceName: '',
    scale: null,
    svgText: testFloor,
  },
];

const NODES: (DropdownOption & { floor: string })[] = [
  { id: 'EX-N006', title: '동측출입구 N006', meta: '2층', floor: '2층' },
  { id: 'EX-N011', title: '서측출입구 N011', meta: '2층', floor: '2층' },
  { id: 'EX-N014', title: '남측출입구 N014', meta: '1층', floor: '1층' },
  { id: 'EX-N021', title: '3층 맞이방 N021', meta: '3층', floor: '3층' },
];
const item = (id: string, fields: ItemRow['fields'], photo: string | null, visible = true): ItemRow => ({
  id,
  fields,
  photo: photo ? { name: photo, url: null } : null,
  visible,
});
const fac = (id: string, name: string, node: string, hours: string, photo: string | null, extra: Partial<ItemRow['fields']> = {}, visible = true) =>
  item(
    id,
    {
      name,
      arrivalNodeId: node,
      hours,
      closedDays: ['연중무휴'],
      status: 'open',
      ...extra,
    } as ItemRow['fields'],
    photo,
    visible,
  );

const TOILETS: ItemRow[] = [
  fac('T-01', '여객화장실(남)', 'EX-N006', '05:00 ~ 24:00', 'sample-1f-plan.jpg'),
  fac('T-02', '여객화장실(여)', 'EX-N006', '05:00 ~ 24:00', 'toilet_2F_east_female.jpg'),
  fac('T-03', '장애인화장실', 'EX-N011', '05:00 ~ 24:00', null),
  fac('T-04', '여객화장실(남)', 'EX-N011', '07:00 ~ 22:00', null, { status: 'maintenance', closedDays: ['월'] }, false),
  fac('T-05', '여객화장실(여)', 'EX-N011', '07:00 ~ 22:00', 'IMG_20250312_화장실_남자_3층.png'),
  fac('T-06', '장애인화장실', 'EX-N014', '05:00 ~ 24:00', null),
  fac('T-07', '여객화장실(여)', 'EX-N014', '05:00 ~ 24:00', 'south_1F_female.jpg'),
  fac('T-08', '장애인화장실', 'EX-N014', '05:00 ~ 24:00', null, {}, false),
  fac('T-09', '가족화장실', 'EX-N021', '07:00 ~ 22:00', 'family_restroom_3F.jpg'),
  fac('T-10', '여객화장실(남)', 'EX-N021', '07:00 ~ 22:00', '3F_male.jpg'),
  ...Array.from({ length: 14 }, (_, i) => fac(`T-${11 + i}`, `화장실 예시 ${i + 1}`, 'EX-N021', '24시간', null)),
];
const bus = (id: string, routeNo: string, direction: string, node: string, stop: string, photo: string | null, visible = true) => item(id, { routeNo, direction, arrivalNodeId: node, stopNodeId: stop }, photo, visible);
const BUSES: ItemRow[] = [
  bus('B-01', '102', '유성온천역 방면', 'EX-N006', 'EX-N030', 'bus_102_east_stop.jpg'),
  bus('B-02', '106', '서대전역 방면', 'EX-N006', 'EX-N030', null),
  bus('B-06', '613', '대동역 방면', 'EX-N006', 'EX-N030', '613_east.jpg'),
  bus('B-07', '1002', '세종 방면', 'EX-N006', 'EX-N030', '1002_sejong_line.jpg'),
  bus('B-03', '2', '정부청사 방면', 'EX-N011', 'EX-N031', 'west_plaza_stop.jpg'),
  bus('B-04', '311', '대전역 종점, 유성온천역 방면 환승 가능', 'EX-N011', 'EX-N031', null, false),
  bus('B-05', '급행1', '반석역 방면', 'EX-N006', 'EX-N030', 'express1_east.jpg'),
];
const SUBWAYS: ItemRow[] = [
  item(
    'S-01',
    {
      line: '1호선',
      mainStation: '반석역 방면',
      arrivalNodeId: 'EX-N014',
      stopNodeId: 'EX-N033',
    },
    null,
  ),
];
const TAXIS: ItemRow[] = [item('X-01', { name: '동광장 택시 승강장', arrivalNodeId: 'EX-N006' }, 'taxi_east_plaza.jpg'), item('X-02', { name: '서광장 택시 승강장', arrivalNodeId: 'EX-N011' }, null)];
const PARKINGS: ItemRow[] = [
  item(
    'P-01',
    {
      name: '동광장 공영주차장',
      hours: '00:00 ~ 24:00',
      spaces: '320면',
      arrivalNodeId: 'EX-N006',
    },
    'parking_east_main.jpg',
  ),
  item(
    'P-02',
    {
      name: '동광장 제2주차장',
      hours: '06:00 ~ 23:00',
      spaces: '120면',
      arrivalNodeId: 'EX-N006',
    },
    null,
  ),
  item(
    'P-03',
    {
      name: '서광장 공영주차장',
      hours: '00:00 ~ 24:00',
      spaces: '410면',
      arrivalNodeId: 'EX-N011',
    },
    'parking_west_main.jpg',
  ),
  item(
    'P-04',
    {
      name: '서광장 환승주차장',
      hours: '05:00 ~ 01:00',
      spaces: '85면',
      arrivalNodeId: 'EX-N011',
    },
    null,
    false,
  ),
];

// 출입구 예시 (Figma 558:7508 사이드바·표 값). TODO(contract): v1.1에 출입구 없음
// 출입구 지점(nodeId)은 교통수단 표의 정류장·길안내 도착 지점 드롭다운에 출입구 이름으로 나옵니다.
// TODO(stage): 길안내 편집에서 노드를 추가해야 나타나는 값. 지금은 더미.
const INITIAL_EXITS: ExitView[] = [
  {
    id: 'EXIT_WEST',
    name: '서광장',
    nodeId: 'EX-N031',
    nearNodeIds: ['EX-N011'],
  },
  {
    id: 'EXIT_EAST',
    name: '동광장',
    nodeId: 'EX-N030',
    nearNodeIds: ['EX-N006'],
  },
  {
    id: 'EXIT_0',
    name: '0번 출구',
    nodeId: 'EX-N033',
    nearNodeIds: ['EX-N014'],
  },
];
const place = (id: string, name: string, description: string, mapUrl: string, photo: string | null, visible = true) => item(id, { name, description, mapUrl }, photo, visible);
const INITIAL_PLACES: [string, ItemRow[]][] = [
  [
    'EXIT_EAST',
    [
      place('PL-01', '대전중앙시장', '역 앞 대표 전통시장, 먹거리 골목이 이어져요', 'map.naver.com/p/entry/place/11591637', 'central_market.jpg'),
      place('PL-02', '소제동 카페거리', '옛 철도관사촌을 살린 카페와 식당 골목', 'map.naver.com/p/entry/place/1938401276', 'sojedong_street.jpg'),
      place('PL-03', '대전근현대사전시관', '옛 충남도청 건물을 활용한 전시관', 'map.naver.com/p/entry/place/13491532', null, false),
    ],
  ],
  ['EXIT_WEST', []],
  ['EXIT_0', []],
];

interface Cat {
  id: string;
  menu: AdminMenu;
  name: string;
  type?: TransportType;
}
const INITIAL_CATS: Cat[] = [
  { id: 'DJN_001', menu: 'facilities', name: '식당' },
  { id: 'DJN_002', menu: 'facilities', name: '화장실' },
  { id: 'DJN_003', menu: 'facilities', name: '물품보관함' },
  { id: 'TR_SUBWAY', menu: 'transport', name: '지하철', type: 'subway' },
  { id: 'TR_BUS', menu: 'transport', name: '시내버스', type: 'bus' },
  { id: 'TR_TAXI', menu: 'transport', name: '택시', type: 'taxi' },
  { id: 'TR_PARKING', menu: 'transport', name: '주차장', type: 'parking' },
];
const INITIAL_ROWS: [string, ItemRow[]][] = [
  ['DJN_001', TOILETS.slice(0, 4)],
  ['DJN_002', TOILETS],
  ['DJN_003', TOILETS.slice(0, 1)],
  ['TR_SUBWAY', SUBWAYS],
  ['TR_BUS', BUSES],
  ['TR_TAXI', TAXIS],
  ['TR_PARKING', PARKINGS],
];
let catSeq = 0;
let exitSeq = 0;
const move = <T extends { id: string }>(list: T[], ids: string[]) => ids.map((id) => list.find((x) => x.id === id)!).filter(Boolean);

function Preview() {
  const [menu, setMenu] = useState<AdminMenu>('home');
  const [stationId, setStationId] = useState('DJN');
  const [stations, setStations] = useState([
    { id: 'DJN', name: '대전역' },
    { id: 'TEST', name: 'TEST 역' },
  ]);
  const [opInfo, setOpInfo] = useState([
    { label: '운영시간', value: '04:30 - 다음날 01:30' },
    { label: '맞이방 개방', value: '04:30 - 다음날 01:30' },
    { label: '매표 창구', value: '05:00 - 24:00' },
  ]);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<AdminMenu>>(new Set(['exits', 'facilities']));
  const [cats, setCats] = useState(INITIAL_CATS);
  const [catId, setCatId] = useState('DJN_002');
  const [rowsBy, setRowsBy] = useState(() => new Map(INITIAL_ROWS));
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [savedAt, setSavedAt] = useState(new Date());
  const [exits, setExits] = useState(INITIAL_EXITS);
  const [exitId, setExitId] = useState('EXIT_EAST');
  const [placesBy, setPlacesBy] = useState(() => new Map(INITIAL_PLACES));
  const [highlight, setHighlight] = useState<string | null>(null);
  const [mapView, setMapView] = useState<null | 'list' | { floorId: string }>(null);
  const [floors, setFloors] = useState(INITIAL_FLOORS);
  const [floorUrls] = useState(() => new Map<string, string>());
  // 층 추가·수정·교체 창 (모두 같은 딤 + 모달)
  const [floorModal, setFloorModal] = useState<null | { mode: FloorModalMode; floorId: string | null }>(null);
  const [floorDelete, setFloorDelete] = useState<string | null>(null);
  const [routeFloorDelete, setRouteFloorDelete] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // 길안내 편집: 앱과 같은 시작 작업본(TEST 합성 역, 계약 패키지 mockStation)을 쓰고, 바꿀 때는 기존 도메인 명령만 부름
  const [routeOpen, setRouteOpen] = useState(false);
  const [routeWs, setRouteWs] = useState<StationWorkspace>(() => initialWorkspaces().stations.values().next().value!);
  const [routeFloor, setRouteFloor] = useState(() => routeWs.draft.data.floors[0]!.id);
  const routePhotos = useAssetUrls(routeWs);
  const routeMapAsset = (() => {
    const f = routeWs.draft.data.floors.find((x) => x.id === routeFloor);
    return f?.mapAssetId ? routeWs.draft.data.assets.find((x) => x.id === f.mapAssetId) : undefined;
  })();
  // 새로 추가한 층은 작업본의 파일(Blob), TEST 층은 계약 패키지 자산
  const routeMapBlobUrl = useObjectUrl(routeMapAsset ? routeWs.files.get(routeMapAsset.path) : null);
  const routeMapUrl = routeMapBlobUrl ?? (routeMapAsset ? testAssetUrl(routeMapAsset.path) : null);
  const urlOf = (f: PreviewFloor) => {
    let u = floorUrls.get(f.id);
    if (!u) floorUrls.set(f.id, (u = svgUrl(f.svgText)));
    return u;
  };
  const say = (t: string) => {
    setToast(t);
    window.setTimeout(() => setToast((cur) => (cur === t ? null : cur)), 2600);
  };
  const onFloorMenu = (floorId: string, action: FloorMenuAction) => {
    if (action === 'delete') setFloorDelete(floorId);
    else setFloorModal({ mode: action, floorId });
  };
  // 창에 채울 지금 값: 길안내 편집은 작업본(ws)의 층, 지도 편집기는 미리보기 층 목록
  const floorInitial = (floorId: string | null): FloorModalInitial | undefined => {
    if (!floorId) return undefined;
    if (routeOpen) {
      const f = routeWs.draft.data.floors.find((x) => x.id === floorId);
      if (!f) return undefined;
      const a = f.mapAssetId ? routeWs.draft.data.assets.find((x) => x.id === f.mapAssetId) : undefined;
      return {
        floorNumber: f.order,
        nameKo: f.name.ko,
        nameEn: f.name.en,
        svgName: a?.path.split('/').pop() ?? '',
        sourceName: '',
        scale: f.metersPerUnit !== null ? { metersPerUnit: f.metersPerUnit } : null,
      };
    }
    const f = floors.find((x) => x.id === floorId);
    return f ? { floorNumber: f.floorNumber, nameKo: f.name, nameEn: f.nameEn, svgName: f.svgName, sourceName: f.sourceName, scale: f.scale } : undefined;
  };

  // 출입구 = 정류장·길안내 도착 지점 드롭다운의 선택지
  const exitOptions: DropdownOption[] = exits.map((e) => ({
    id: e.nodeId,
    title: e.name,
    meta: '출입구',
  }));
  const nodeTitle = (id: string) => [...exitOptions, ...NODES].find((n) => n.id === id)?.title ?? '';
  const exit = exits.find((e) => e.id === exitId) ?? exits[0] ?? null;
  const cat = cats.find((c) => c.id === catId) ?? cats[0]!;
  const hhmm = savedAt.toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const nav = (m: AdminMenu) =>
    cats
      .filter((c) => c.menu === m)
      .map((c) => ({
        id: c.id,
        name: c.name,
        count: rowsBy.get(c.id)?.length ?? 0,
      }));
  const sectionsFor = (e: ExitView): SummarySection[] =>
    cats
      .flatMap((c): SummarySection[] => {
        const rows = rowsBy.get(c.id) ?? [];
        if (c.type === 'bus')
          return [
            {
              categoryId: c.id,
              title: c.name,
              columns: BUS_SUMMARY_COLUMNS(nodeTitle),
              photoWidth: 220,
              rows: busRowsForExit(e, rows),
            },
          ];
        if (c.type === 'parking')
          return [
            {
              categoryId: c.id,
              title: c.name,
              columns: PARKING_SUMMARY_COLUMNS(nodeTitle),
              photoWidth: 220,
              rows: parkingRowsForExit(e, rows),
            },
          ];
        return [];
      })
      .filter((sec) => sec.rows.length > 0);
  const tableProps = {
    rows: rowsBy.get(cat.id) ?? [],
    onRowsChange: (rows: ItemRow[]) => setRowsBy(new Map(rowsBy).set(cat.id, rows)),
    changed,
    onChangedChange: setChanged,
  };
  const markChanged = (key: string) => setChanged(new Set(changed).add(key));
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const facilityRows: FacilityStatusRow[] = cats
    .filter((c) => c.menu === 'facilities')
    .flatMap((c) =>
      (rowsBy.get(c.id) ?? []).map((r) => ({
        id: r.id,
        categoryId: c.id,
        name: str(r.fields.name),
        floor: NODES.find((n) => n.id === r.fields.arrivalNodeId)?.floor ?? '',
        hours: str(r.fields.hours),
        closedDays: Array.isArray(r.fields.closedDays) ? formatDays(r.fields.closedDays) : '',
        status: (r.fields.status as ItemStatus | null) ?? null,
      })),
    );

  return (
    <AdminShell
      menu={menu}
      openMenus={open}
      onMenu={(m) => {
        if (m === 'facilities' || m === 'transport' || m === 'exits') {
          const next = new Set(open);
          if (next.has(m)) next.delete(m);
          else next.add(m);
          setOpen(next);
        } else {
          setMenu(m);
          setNotice(null);
          setMapView(null);
          setRouteOpen(false);
        }
      }}
      exits={exits.map((e) => ({
        id: e.id,
        name: e.name,
        count: sectionsFor(e).reduce((n, sec) => n + sec.rows.length, 0) + (placesBy.get(e.id)?.length ?? 0),
      }))}
      onCreateExit={(name) => {
        const n = ++exitSeq;
        const e: ExitView = {
          id: `EXIT_NEW_${n}`,
          name,
          nodeId: `EXIT-NODE-NEW-${n}`,
          nearNodeIds: [],
        };
        setExits([...exits, e]);
        setPlacesBy(new Map(placesBy).set(e.id, []));
        setExitId(e.id);
        setMenu('exits');
        markChanged(`exit:${e.id}`);
      }}
      facilityCategories={nav('facilities')}
      transportCategories={nav('transport')}
      selectedCategoryId={menu === 'exits' ? (exit?.id ?? null) : catId}
      onCategory={(m, id) => {
        setHighlight(null);
        setNotice(null);
        setMenu(m);
        if (m === 'exits') setExitId(id);
        else setCatId(id);
      }}
      onCreateFacilityCategory={(name) => {
        const id = `DJN_NEW_${++catSeq}`;
        setCats([...cats, { id, menu: 'facilities', name }]);
        setRowsBy(new Map(rowsBy).set(id, []));
        setCatId(id);
        setMenu('facilities');
        markChanged(`cat:${id}`);
      }}
      onCreateTransportCategory={(type, name) => {
        const id = `TR_NEW_${++catSeq}`;
        setCats([...cats, { id, menu: 'transport', name, type }]);
        setRowsBy(new Map(rowsBy).set(id, []));
        setCatId(id);
        setMenu('transport');
        markChanged(`cat:${id}`);
      }}
      onRenameCategory={(m, id, name) => {
        if (m === 'exits') setExits(exits.map((e) => (e.id === id ? { ...e, name } : e)));
        else setCats(cats.map((c) => (c.id === id ? { ...c, name } : c)));
        markChanged(`name:${id}`);
      }}
      onDeleteCategory={(m, id) => {
        if (m === 'exits') {
          const gone = exits.find((e) => e.id === id);
          setExits(exits.filter((e) => e.id !== id));
          // 지운 출입구를 고른 교통수단 칸은 비움
          if (gone) {
            const next = new Map(rowsBy);
            for (const [k, rows] of next)
              next.set(
                k,
                rows.map((r) => {
                  const fields = { ...r.fields };
                  for (const key of ['stopNodeId', 'arrivalNodeId']) if (fields[key] === gone.nodeId) fields[key] = null;
                  return { ...r, fields };
                }),
              );
            setRowsBy(next);
          }
        } else setCats(cats.filter((c) => c.id !== id));
        markChanged(`del:${id}`);
      }}
      onReorderCategories={(m, ids) => {
        if (m === 'exits') setExits(move(exits, ids));
        else setCats([...cats.filter((c) => c.menu !== m), ...move(cats, ids)]);
        markChanged(`order:${m}`);
      }}
      saveLabel={`이 브라우저에 저장됨 ${hhmm}`}
      unsavedCount={changed.size}
      onSave={() => (setChanged(new Set()), setSavedAt(new Date()))}
      onBackup={() => undefined}
      onHome={() => {
        setMenu('home');
        setNotice(null);
        setMapView(null);
        setRouteOpen(false);
        setFloorModal(null);
      }}
      fullBleed={menu === 'home' && (routeOpen || (mapView !== null && mapView !== 'list'))}
    >
      {menu === 'home' && routeOpen ? (
        <RouteEditScreen
          ws={routeWs}
          onWorkspace={(next) => {
            setRouteWs(next);
            markChanged(`route:${next.draft.revision}`);
          }}
          floorId={routeFloor}
          onFloorChange={setRouteFloor}
          mapUrl={routeMapUrl}
          photoUrls={routePhotos}
          onAddFloor={() => setFloorModal({ mode: 'add', floorId: null })}
          onFloorMenu={(id, action) => (action === 'delete' ? setRouteFloorDelete(id) : setFloorModal({ mode: action, floorId: id }))}
          onNotice={say}
        />
      ) : menu === 'home' && mapView !== null && mapView !== 'list' ? (
        EDITOR_HTML ? (
          <MapEditScreen
            editorSrcDoc={EDITOR_HTML.replace('<html lang="ko">', '<html lang="ko" data-embed="1">')}
            floors={floors.map((f) => ({ id: f.id, name: f.name, code: f.id }))}
            selectedId={mapView.floorId}
            svgText={floors.find((f) => f.id === mapView.floorId)?.svgText ?? null}
            onSelectFloor={(floorId) => setMapView({ floorId })}
            onAddFloor={() => setFloorModal({ mode: 'add', floorId: null })}
            onFloorMenu={onFloorMenu}
            onChanged={() => markChanged(`map:${mapView.floorId}`)}
          />
        ) : (
          <p style={{ padding: 40 }}>미리보기에 지도 편집기 파일(preview/vendor/map-editor.html)이 없어요.</p>
        )
      ) : menu === 'home' && mapView === 'list' ? (
        <FloorListScreen
          floors={floors.map(
            (f): FloorCardView => ({
              id: f.id,
              name: f.name,
              previewUrl: urlOf(f),
              svgName: f.svgName,
              sourceName: f.sourceName,
              scaleText: scaleText(f),
            }),
          )}
          onOpen={(floorId) => setMapView({ floorId })}
          onAdd={() => setFloorModal({ mode: 'add', floorId: null })}
        />
      ) : menu === 'home' && !notice ? (
        <HomeScreen
          stations={stations}
          stationId={stationId}
          onStationChange={setStationId}
          onCreateStation={(id, ko, en) => {
            // 앱과 같은 규칙: 기존 createStation으로 검사 (미리보기에서는 목록에만 추가)
            if (stations.some((st) => st.id === id)) return `${id} 역이 이미 있어요.`;
            const r = createStation(id, { ko, en });
            if (!r.ok) return r.message;
            setStations([...stations, { id, name: ko || id }]);
            setStationId(id);
            markChanged(`station:${id}`);
            return null;
          }}
          onShortcut={(to) => (to === 'map' ? setMapView('list') : to === 'route' ? setRouteOpen(true) : setNotice('경로 미리보기는 경로 엔진이 완성된 뒤 연결해요.'))}
          operatingInfo={opInfo}
          onOperatingInfoChange={(values) => {
            const next = opInfo.map((o, i) => ({
              ...o,
              value: values[i] ?? o.value,
            }));
            if (next.some((o, i) => o.value !== opInfo[i]!.value)) markChanged('station:operatingInfo');
            setOpInfo(next);
          }}
          facilities={facilityRows}
          onOpenFacility={(categoryId, rowId) => {
            setCatId(categoryId);
            setMenu('facilities');
            setOpen(new Set(open).add('facilities'));
            setHighlight(rowId);
          }}
        />
      ) : notice ? (
        <p style={{ padding: 40 }}>
          {notice}{' '}
          <button type="button" style={{ color: 'var(--blue-500)' }} onClick={() => setNotice(null)}>
            돌아가기
          </button>
        </p>
      ) : menu === 'exits' && exit ? (
        <ExitScreen
          key={exit.id}
          exitName={exit.name}
          sections={sectionsFor(exit)}
          onOpenCategory={(id, rowId) => {
            setCatId(id);
            setMenu('transport');
            setOpen(new Set(open).add('transport'));
            setHighlight(rowId ?? null);
          }}
          places={placesBy.get(exit.id) ?? []}
          onPlacesChange={(rows) => setPlacesBy(new Map(placesBy).set(exit.id, rows))}
          changed={changed}
          onChangedChange={setChanged}
        />
      ) : menu === 'facilities' && cat.menu === 'facilities' ? (
        <FacilitiesScreen key={cat.id} highlightRowId={highlight} categoryId={cat.id} categoryName={cat.name} floorOf={(id) => NODES.find((n) => n.id === id)?.floor ?? ''} nodeOptions={NODES} {...tableProps} />
      ) : menu === 'transport' && cat.type ? (
        <TransportScreen key={cat.id} type={cat.type} categoryName={cat.name} nodeOptions={[...exitOptions, ...NODES]} exitNodeOptions={exitOptions} highlightRowId={highlight} {...tableProps} />
      ) : (
        <p style={{ padding: 40 }}>다음 단계에서 만들 화면이에요.</p>
      )}
      {floorModal && (
        <FloorModal
          key={`${floorModal.mode}:${floorModal.floorId ?? ''}`}
          mode={floorModal.mode}
          {...(floorModal.floorId ? { initial: floorInitial(floorModal.floorId)! } : {})}
          onCancel={() => setFloorModal(null)}
          onSubmit={(v) => {
            const { mode, floorId } = floorModal;
            if (routeOpen) {
              if (mode === 'add') {
                // 길안내 편집에서 연 층 추가: 기존 addFloorWithMap(+ 축척이 있으면 setFloorScale)로 작업본에 바로 추가
                if (!v.map) return '지도 SVG 파일을 고르세요.';
                const r = addFloorWithMap(routeWs, v.floorNumber, { ko: v.nameKo, en: v.nameEn }, v.map);
                if (!r.ok) return r.message;
                let next = r.value;
                const added = next.draft.data.floors.find((f) => f.order === v.floorNumber);
                if (v.scale && added) {
                  const sc = setFloorScale(next, added.id, v.scale.metersPerUnit);
                  if (!sc.ok) return sc.message;
                  next = sc.value;
                }
                setRouteWs(next);
                if (added) setRouteFloor(added.id);
                markChanged(`floor:${added?.id ?? v.floorNumber}`);
                setFloorModal(null);
                return null;
              }
              // 수정·교체: 층 이름(renameFloor) · 축척(setFloorScale) · 지도 교체(replaceFloorMap). 평면도는 계약에 자리가 없어 막음
              const cur = floorInitial(floorId)!;
              if (mode === 'replace-plan') return '원본 평면도는 아직 저장할 자리가 없어요(계약 v1.1). 개발자 확인이 필요해요.';
              let next = routeWs;
              if (v.map) {
                const r = replaceFloorMap(next, floorId!, v.map);
                if (!r.ok) return r.message + (r.references?.length ? ` (${r.references.join(', ')})` : '');
                next = r.value;
              }
              if (mode === 'edit') {
                if (v.nameKo !== cur.nameKo || v.nameEn !== cur.nameEn) {
                  const r = renameFloor(next, floorId!, { ko: v.nameKo, en: v.nameEn });
                  if (!r.ok) return r.message;
                  next = r.value;
                }
                const r = setFloorScale(next, floorId!, v.scale?.metersPerUnit ?? null);
                if (!r.ok) return r.message;
                next = r.value;
              }
              setRouteWs(next);
              markChanged(`floor:${floorId}:${mode}`);
              setFloorModal(null);
              return null;
            }
            // 지도 편집기 미리보기 층 목록: 화면 확인용이라 목록 값만 바꿈 (앱에서는 위 기능 확인 후 연결)
            if (mode === 'add') {
              if (!v.map) return '지도 SVG 파일을 고르세요.';
              const id = `DJN-F${String(v.floorNumber).padStart(3, '0')}`;
              if (floors.some((f) => f.id === id)) return `${v.floorNumber}층이 이미 있어요.`;
              const svgName = v.svgName ?? '';
              void v.map.bytes.text().then((svgText) => {
                const f: PreviewFloor = { id, floorNumber: v.floorNumber, name: v.nameKo, nameEn: v.nameEn, svgName, sourceName: v.source?.name ?? '', scale: v.scale, svgText };
                setFloors((cur) => [...cur, f].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)));
              });
              markChanged(`floor:${id}`);
              setFloorModal(null);
              return null;
            }
            const patch = (f: PreviewFloor, svgText?: string): PreviewFloor => ({
              ...f,
              ...(mode === 'edit' ? { floorNumber: v.floorNumber, name: v.nameKo, nameEn: v.nameEn, scale: v.scale } : {}),
              ...(v.svgName ? { svgName: v.svgName } : {}),
              ...(v.source ? { sourceName: v.source.name } : {}),
              ...(svgText !== undefined ? { svgText } : {}),
            });
            if (v.map) {
              void v.map.bytes.text().then((svgText) => {
                const old = floorUrls.get(floorId!);
                if (old) URL.revokeObjectURL(old);
                floorUrls.delete(floorId!);
                setFloors((cur) => cur.map((f) => (f.id === floorId ? patch(f, svgText) : f)));
              });
            } else setFloors((cur) => cur.map((f) => (f.id === floorId ? patch(f) : f)));
            markChanged(`floor:${floorId}:${mode}`);
            setFloorModal(null);
            return null;
          }}
        />
      )}
      {routeFloorDelete && (
        <ConfirmDeleteModal
          title={`${routeWs.draft.data.floors.find((f) => f.id === routeFloorDelete)?.name.ko ?? ''}과 이 층의 지점 ${routeWs.draft.data.nodes.filter((n) => n.floorId === routeFloorDelete).length}개를 삭제할까요?`}
          onCancel={() => setRouteFloorDelete(null)}
          onConfirm={() => {
            const id = routeFloorDelete;
            setRouteFloorDelete(null);
            // 이 층에 닿는 구간(deleteEdge) → 지점(deleteNode) → 층(deleteFloor) 순서로 기존·새 명령만 부름
            let next = routeWs;
            const nodeIds = new Set(next.draft.data.nodes.filter((n) => n.floorId === id).map((n) => n.id));
            // 목적지·QR이 이 층 지점을 쓰고 있으면 아무것도 지우지 않고 알려 줌 (목적지·QR은 이 화면에서 지우지 않음)
            const d = next.draft.data;
            const used = [...d.destinations.filter((x) => nodeIds.has(x.nodeId)).map((x) => x.id), ...d.qrLocations.filter((x) => nodeIds.has(x.nodeId)).map((x) => x.id)];
            if (used.length) return say(`이 층 지점을 쓰는 목적지·QR이 있어 삭제하지 않았어요: ${used.join(', ')}`);
            for (const e of next.draft.data.edges.filter((x) => nodeIds.has(x.fromNodeId) || nodeIds.has(x.toNodeId))) {
              const r = deleteEdge(next, e.id);
              if (r.ok) next = r.value;
            }
            for (const nid of nodeIds) {
              const r = deleteNode(next, nid);
              if (!r.ok) return say(`${nid}: ${r.message}`);
              next = r.value;
            }
            const r = deleteFloor(next, id);
            if (!r.ok) return say(r.message);
            setRouteWs(r.value);
            if (routeFloor === id) setRouteFloor(r.value.draft.data.floors[0]?.id ?? '');
            markChanged(`floor:${id}:delete`);
          }}
        />
      )}
      {floorDelete && (
        <ConfirmDeleteModal
          title={`${floors.find((f) => f.id === floorDelete)?.name ?? ''}을 삭제할까요?`}
          onCancel={() => setFloorDelete(null)}
          onConfirm={() => {
            const rest = floors.filter((f) => f.id !== floorDelete);
            setFloors(rest);
            markChanged(`floor:${floorDelete}`);
            setFloorDelete(null);
            if (mapView !== null && mapView !== 'list' && mapView.floorId === floorDelete) setMapView(rest[0] ? { floorId: rest[0].id } : 'list');
          }}
        />
      )}
      {toast && (
        <div className="preview-toast" role="status">
          {toast}
        </div>
      )}
    </AdminShell>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
