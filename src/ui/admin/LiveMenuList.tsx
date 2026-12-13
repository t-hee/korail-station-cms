import { useMemo, useState } from 'react';
import type { NavigationEntry } from '../../contract';
import { fail, type CommandResult, type Data, type StationWorkspace } from '../../domain/editor/state';
import { saveCategory, saveDestinationMenu } from '../../domain/editor/commands';
import { asciiCompare } from '../../lib/ascii';
import { facilityType } from '../../domain/facilityTypes';
import { Button } from './components/Button';
import { PageTitle } from './components/Navigation';
import { Pagination, TableEmpty } from './components/Table';
import { LiveLinkedRecords, LiveMenuDetails } from './LiveRecords';
import { IconFlag, IconRoute, IconStar } from './icons';
import { TRANSPORT_TYPES, type TransportType } from './screens/TransportScreen';
import { PrivateExitSummary, PrivateFacilityDetails, PrivateTransportDetails } from './PrivateOperations';

export const stationMenuGroups = [
  { id: 'exits', label: '출입구', Icon: IconFlag, categoryId: 'exit', hint: '출입구 메뉴에는 station-exits 메뉴 ID 또는 기존 모바일 연결 ID를 사용합니다.' },
  { id: 'transport', label: '교통수단', Icon: IconRoute, categoryId: 'exit', hint: '교통수단 메뉴에는 기존 모바일 교통수단 ID(예: taxi, subway, parking)를 사용합니다.' },
  { id: 'facilities', label: '편의시설 분류', Icon: IconStar, categoryId: 'facilities', hint: '모바일에 연결된 편의시설 유형은 dining, luggage-lockers 등 모바일 고정 메뉴 ID를 사용합니다. 왼쪽 + 추가에서 종류를 고르면 그 ID로 만들어집니다.' },
] as const;
export type StationMenuGroup = typeof stationMenuGroups[number]['id'];

const transportIds = new Set(['taxi', 'taxi-stand', 'subway', 'city-bus', 'intercity-bus', 'city-tour-bus', 'exit-city-bus',
  'exit-city-tour-bus', 'parking', 'car-sharing']);
const busIds = new Set(['city-bus', 'intercity-bus', 'city-tour-bus', 'exit-city-bus', 'exit-city-tour-bus']);
const groupCategoryNames = { exit: { ko: '나가는 곳', en: 'Exits and transport' }, facilities: { ko: '편의시설', en: 'Facilities' } };
const pageSize = 10;

/**
 * 기존 모바일 연결 ID는 유지하고, CMS가 만든 출입구·교통수단 분류에는 별도의 레코드 ID를 씁니다.
 * 편의시설은 고른 종류의 모바일 고정 slug를 ID로 씁니다(managed-data-contract 8절). 같은 slug가 이미 있으면 만들지 않습니다.
 */
export function createSidebarMenu(ws: StationWorkspace, group: StationMenuGroup, name: string, type?: string) {
  const { categoryId } = stationMenuGroups.find(item => item.id === group)!;
  const facility = group === 'facilities' ? facilityType(type) : null;
  if (group === 'facilities' && !facility) return { result: fail('편의시설 종류를 고르세요.') };
  if (facility && ws.draft.data.navigationEntries.some(entry => entry.id === facility.id)) {
    return { result: fail(`${facility.ko}(${facility.id}) 메뉴가 이미 있습니다. 같은 종류의 지점은 그 메뉴에 연결하세요.`) };
  }
  const category = ws.draft.data.categories.some(item => item.id === categoryId)
    ? { ok: true as const, value: ws }
    : saveCategory(ws, categoryId, groupCategoryNames[categoryId], false);
  if (!category.ok) return { result: category };
  const transport = TRANSPORT_TYPES.find(item => item.type === type)?.type ?? 'basic';
  const id = facility ? facility.id : `cms-${group === 'transport' ? `transport-${transport}` : group}-${crypto.randomUUID()}`;
  return { id, result: saveDestinationMenu(category.value, {
    id, categoryId, name: facility ? { ko: name.trim() || facility.ko, en: facility.en } : { ko: name, en: '' },
    legacyMobileDestinationId: null, destinationIds: [],
  }, false) };
}

function transportType(entry: NavigationEntry): TransportType {
  const local = TRANSPORT_TYPES.find(type => entry.id.startsWith(`cms-transport-${type.type}-`));
  if (local) return local.type;
  const id = transportIds.has(entry.id) ? entry.id : entry.legacyMobileDestinationId;
  if (id && busIds.has(id)) return 'bus';
  if (id === 'taxi-stand') return 'taxi';
  return id === 'subway' || id === 'taxi' || id === 'parking' ? id : 'basic';
}

export function stationMenus(data: Data, group: StationMenuGroup) {
  return data.navigationEntries.filter(entry => {
    if (group === 'facilities') return entry.categoryId === 'facilities';
    if (entry.categoryId !== 'exit') return false;
    if (entry.id === 'station-exits' || entry.id.startsWith('cms-exits-')) return group === 'exits';
    if (entry.id.startsWith('cms-transport-')) return group === 'transport';
    if (transportIds.has(entry.id)) return group === 'transport';
    if (group === 'transport') return transportIds.has(entry.legacyMobileDestinationId ?? '');
    return entry.legacyMobileDestinationId === 'station-exits';
  }).sort((a, b) => a.order - b.order || asciiCompare(a.id, b.id));
}

export function LiveMenuList({ group, entries, ws, selectedId, apply, assetUrls, onClearSelection, focusDestination }: {
  group: StationMenuGroup; entries: readonly NavigationEntry[]; ws: StationWorkspace; selectedId: string | null;
  apply: (result: CommandResult) => boolean;
  assetUrls: ReadonlyMap<string, string>;
  onClearSelection: () => void;
  focusDestination: string | null;
}) {
  const data = ws.draft.data;
  const [editor, setEditor] = useState<{ menuId: string | null } | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const selected = entries.find(entry => entry.id === selectedId);
  const rows = useMemo(() => {
    const nodes = new Map(data.nodes.map(node => [node.id, node]));
    const floors = new Map(data.floors.map(floor => [floor.id, floor.name.ko || floor.id]));
    const destinations = new Map(data.destinations.map(destination => [destination.id, destination]));
    return entries.map(entry => {
      const points = entry.target.kind === 'destinations'
        ? entry.target.destinationIds.flatMap(id => {
            const destination = destinations.get(id);
            const node = destination && nodes.get(destination.nodeId);
            return node ? [{ name: `${node.name.ko || node.id} · ${node.id}`, floor: floors.get(node.floorId) ?? '' }] : [];
          })
        : [];
      return { entry, points, floors: [...new Set(points.map(point => point.floor).filter(Boolean))] };
    });
  }, [data, entries]);
  const term = query.trim().toLowerCase();
  const found = rows.filter(({ entry, points }) => [entry.name.ko, entry.id, ...points.map(point => point.name)]
    .some(value => value.toLowerCase().includes(term)));
  const pageCount = Math.max(1, Math.ceil(found.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = found.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const { label, Icon, categoryId, hint } = stationMenuGroups.find(item => item.id === group)!;

  if (selected && !editor) {
    const destinationIds = selected.target.kind === 'destinations' ? selected.target.destinationIds : [];
    const destinations = data.destinations.filter(destination => destinationIds.includes(destination.id));
    const operations = group === 'facilities' ? <PrivateFacilityDetails key={selected.id} ws={ws} apply={apply} destinations={destinations} /> :
      group === 'exits' ? <PrivateExitSummary key={selected.id} ws={ws} apply={apply} exitId={selected.id} /> :
      <PrivateTransportDetails key={selected.id} ws={ws} apply={apply} menuId={selected.id} type={transportType(selected)} destinations={destinations}
        exits={stationMenus(data, 'exits')} />;
    return <>
    <div className="adm-main-head live-record-heading">
      <PageTitle title={selected.name.ko || selected.id}
        count={selected.target.kind === 'destinations' ? selected.target.destinationIds.length : 0} code={selected.id} />
      <Button size="s" variant="secondary" onClick={onClearSelection}>목록으로 돌아가기</Button>
      <Button size="s" variant="secondary" onClick={() => setEditor({ menuId: selected.id })}>목적지·메뉴 관리</Button>
    </div>
    <LiveMenuDetails ws={ws} apply={apply} entry={selected} categoryId={categoryId} assetUrls={assetUrls}
      transport={group === 'transport' ? transportType(selected) : undefined} operations={operations} focusDestination={focusDestination} />
    </>;
  }

  if (editor) return <>
    <div className="adm-main-head live-record-heading">
      <PageTitle title={`${label} 목적지·메뉴 관리`} />
      <Button size="s" variant="secondary" onClick={() => setEditor(null)}>{selected ? '분류 편집으로 돌아가기' : '목록으로 돌아가기'}</Button>
    </div>
    <LiveLinkedRecords ws={ws} apply={apply} menuId={editor.menuId} scope={{ categoryId, entries, hint }} />
  </>;

  return <>
    <div className="adm-main-head"><PageTitle title={label} count={found.length} /></div>
    <section className="content-panel live-menu-panel" aria-label={label}>
      <div className="live-menu-toolbar">
        <input type="search" className="search-field" aria-label="메뉴·도착 지점 검색" placeholder="메뉴·도착 지점 검색"
          value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} />
        <Button size="s" variant="secondary" onClick={() => setEditor({ menuId: null })}>목적지·메뉴 관리</Button>
      </div>
      <div className="live-menu-table">
        <table aria-label={`${label} 메뉴`}>
          <thead><tr><th scope="col">메뉴</th><th scope="col">길안내 도착 지점</th><th scope="col">층</th><th scope="col">관리</th></tr></thead>
          <tbody>{visibleRows.map(({ entry, points, floors }) => <tr key={entry.id} className={entry.id === selectedId ? 'is-selected' : undefined}>
            <th scope="row">{entry.name.ko || entry.id}<small>{entry.id}</small></th>
            <td>{points.map(point => point.name).join(', ') || '—'}</td>
            <td>{floors.join(', ') || '—'}</td>
            <td><Button size="s" variant="secondary" onClick={() => setEditor({ menuId: entry.target.kind === 'destinations' ? entry.id : null })}>
              {entry.target.kind === 'destinations' ? '수정' : '메뉴 관리'}
            </Button></td>
          </tr>)}</tbody>
        </table>
        {!visibleRows.length && <TableEmpty icon={<Icon />} title={term ? '검색 결과가 없어요' : '등록된 메뉴가 없어요'}
          description={term ? '메뉴 이름이나 도착 지점 이름으로 검색해 보세요.' : '왼쪽의 + 추가로 첫 분류를 등록할 수 있어요.'} />}
      </div>
      {pageCount > 1 && <Pagination page={currentPage} pageCount={pageCount} onChange={setPage} />}
    </section>
  </>;
}
