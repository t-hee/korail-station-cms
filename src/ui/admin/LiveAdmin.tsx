import { useEffect, useState, type ReactNode } from 'react';
import { deleteNavigationEntry, renameNavigationEntry, reorderNavigationEntries, updateStation } from '../../domain/editor/commands';
import type { CommandResult, StationWorkspace } from '../../domain/editor/state';
import { draftProblems } from '../../exchange/stationZip';
import { asciiCompare } from '../../lib/ascii';
import type { SaveStatus } from '../workspace/usePersistence';
import { readWorkState, writeWorkState, type WorkState } from '../workspace/workState';
import { NavItem, PageTitle, SubNav, TopBar } from './components/Navigation';
import { CategoryNavigation } from './components/CategoryNavigation';
import { Button } from './components/Button';
import { confirmFloorDeletion, LiveFloorDialog, LiveFloors, type FloorAction, type FloorDialog } from './LiveFloors';
import { LiveMap } from './LiveMap';
import { createSidebarMenu, LiveMenuList, stationMenuGroups, stationMenus, type StationMenuGroup } from './LiveMenuList';
import { BilingualFields, LiveLinkedRecords, LiveQrRecords } from './LiveRecords';
import { HomeScreen } from './screens/HomeScreen';
import { RouteEditScreen } from './screens/RouteEditScreen';
import { floorOfNode } from './data/facilityView';
import { IconFlag, IconInfo, IconStar } from './icons';
import './tokens.css';
import './components.css';
import './live.css';

export function saveStatusLabel(status: SaveStatus): string {
  switch (status.kind) {
    case 'loading': return '브라우저 초안을 불러오는 중입니다.';
    case 'saving': return '브라우저에 저장 중입니다.';
    case 'dirty': return '이 브라우저에 저장하지 않은 변경이 있습니다.';
    case 'saved': return status.at ? `이 브라우저에 저장됨 ${status.at.toLocaleTimeString('ko-KR')}` : '브라우저 초안 불러오기 완료';
    case 'error': return status.message;
  }
}

type Panel = 'home' | 'floors' | 'map' | 'route' | 'qr' | 'backup' | 'allRecords' | StationMenuGroup;

interface Props {
  ws: StationWorkspace;
  stations: readonly StationWorkspace[];
  onSelect: (id: string) => void;
  onCreate: (id: string, ko: string, en: string) => string | null;
  onCompatibility: () => void;
  onPreview: () => void;
  onWorkspace: (ws: StationWorkspace) => boolean;
  status: SaveStatus;
  dirtyCount: number;
  onSave: () => void;
  notice: ReactNode;
  onError: (text: string) => void;
  exchange: ReactNode;
  floorId: string | null;
  onFloorChange: (id: string) => void;
  mapUrl: string | null;
  assetUrls: ReadonlyMap<string, string>;
}

const PANELS: readonly string[] = ['home', 'floors', 'map', 'route', 'qr', 'backup', 'allRecords', ...stationMenuGroups.map(g => g.id)];

/** 새로고침·재접속 뒤 처음 열 때만 이 역의 마지막 작업 위치를 되살립니다. 없는 메뉴·층·구간은 무시합니다. */
function restoredWork(ws: StationWorkspace) {
  const data = ws.draft.data;
  const saved = data.station.id === 'TEST' ? null : readWorkState(data.station.id);
  const panel = saved && PANELS.includes(saved.panel) ? saved.panel as Panel : 'home';
  const group = stationMenuGroups.find(g => g.id === panel)?.id;
  const menu = group && saved?.menu?.group === group && data.navigationEntries.some(e => e.id === saved.menu?.id) ? saved.menu.id : null;
  const floorId = saved?.floorId && data.floors.some(f => f.id === saved.floorId) ? saved.floorId : null;
  return { panel, group, menu, floorId, route: saved?.route ?? null };
}

export function LiveAdmin(p: Props) {
  const [restored] = useState(() => restoredWork(p.ws));
  const [panel, setPanel] = useState<Panel>(restored.panel);
  const [openMenus, setOpenMenus] = useState<ReadonlySet<StationMenuGroup>>(new Set(restored.group ? [restored.group] : []));
  const [menuSelection, setMenuSelection] = useState<string | null>(restored.menu);
  const [routeSelection, setRouteSelection] = useState<WorkState['route']>(restored.route);
  const [facilityFocus, setFacilityFocus] = useState<string | null>(null);
  const [floorDialog, setFloorDialog] = useState<FloorDialog | null>(null);
  const { ws } = p;
  const data = ws.draft.data;
  const station = data.station;
  const stations = p.stations.map(w => ({ id: w.draft.data.station.id, name: w.draft.data.station.name.ko || w.draft.data.station.id }))
    .filter(s => s.id !== 'TEST').sort((a, b) => asciiCompare(a.id, b.id));
  const liveStation = station.id !== 'TEST';
  const view = liveStation ? panel : 'home';
  function apply(r: CommandResult) {
    if (!r.ok) {
      p.onError(r.message + (r.references?.length ? ` (${r.references.join(', ')})` : ''));
      return false;
    }
    return p.onWorkspace(r.value);
  }
  const floor = data.floors.find(f => f.id === p.floorId);
  const canvas = Boolean(floor && (view === 'map' || (view === 'route' && p.mapUrl)));
  const group = stationMenuGroups.find(item => view === item.id);
  const entries = group ? stationMenus(data, group.id) : [];
  const { onFloorChange, floorId: currentFloorId } = p;
  useEffect(() => {
    if (restored.floorId && restored.floorId !== currentFloorId) onFloorChange(restored.floorId);
    // 처음 열 때 한 번만 마지막 층으로 돌아갑니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!liveStation) return;
    writeWorkState(station.id, { panel: view, floorId: currentFloorId, menu: group && menuSelection ? { group: group.id, id: menuSelection } : null, route: routeSelection });
  }, [liveStation, station.id, view, currentFloorId, group, menuSelection, routeSelection]);
  const draft = <p className="live-draft" data-testid="live-draft">초안 · 운영 미승인{liveStation && ` · ${station.id} · 계약 ${ws.draft.schemaVersion} · ${ws.draft.revision}`}</p>;

  function navigate(to: Panel) {
    setMenuSelection(null);
    setFacilityFocus(null);
    setPanel(to);
  }
  function toggleGroup(id: StationMenuGroup) {
    setOpenMenus(current => {
      const next = new Set(current);
      if (view === id && next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    if (view !== id) navigate(id);
  }
  function selectMenu(groupId: StationMenuGroup, id: string, focusDestination: string | null = null) {
    setOpenMenus(current => current.has(groupId) ? current : new Set([...current, groupId]));
    setPanel(groupId);
    setMenuSelection(id);
    setFacilityFocus(focusDestination);
  }
  function openFloor(id: string) {
    p.onFloorChange(id);
    navigate('map');
  }
  function manageFloor(id: string, action: FloorAction) {
    if (action === 'delete') confirmFloorDeletion(ws, id, apply);
    else setFloorDialog({ mode: action, floorId: id });
  }
  const addFloor = () => setFloorDialog({ mode: 'add' });

  return <div className={canvas ? 'adm adm-page live-admin live-admin--canvas' : 'adm adm-page live-admin'} data-testid="live-admin">
    <TopBar saveLabel={saveStatusLabel(p.status)} saveError={p.status.kind === 'error'} unsavedCount={p.dirtyCount}
      onSave={p.onSave} onBackup={() => navigate('backup')} onHome={() => navigate('home')}
      {...(view === 'floors' || view === 'map' || view === 'route' ? { onBack: () => navigate('home') } : {})} />
    {p.notice && <div className="live-announcements">{p.notice}</div>}
    <div className={canvas ? 'live-body live-body--canvas' : 'adm-body live-body'}>
      {!canvas && <SubNav label="관리자 화면">
        <NavItem icon={<IconInfo />} label="기본정보" active={view === 'home'} onClick={() => navigate('home')} />
        {stationMenuGroups.map(({ id, label, Icon, categoryId }) => <div className="live-menu-group" key={id}>
          <NavItem icon={<Icon />} label={label} active={view === id} expandable open={liveStation && openMenus.has(id)}
            onClick={() => toggleGroup(id)} disabled={!liveStation} />
          {liveStation && openMenus.has(id) && <CategoryNavigation key={station.id} group={id}
            items={stationMenus(data, id).map(entry => ({
              id: entry.id, name: entry.name.ko || entry.id, count: entry.target.kind === 'destinations' ? entry.target.destinationIds.length : 0,
            }))}
            selectedId={view === id ? menuSelection : null}
            onSelect={itemId => selectMenu(id, itemId)}
            onCreate={(name, type) => {
              const created = createSidebarMenu(ws, id, name, type);
              if (!apply(created.result) || !created.id) return false;
              selectMenu(id, created.id);
              return true;
            }}
            onRename={(itemId, name) => apply(renameNavigationEntry(ws, itemId, name))}
            onDelete={itemId => {
              if (apply(deleteNavigationEntry(ws, itemId)) && itemId === menuSelection) setMenuSelection(null);
            }}
            onReorder={ids => apply(reorderNavigationEntries(ws, categoryId, ids))} />}
        </div>)}
        <hr className="live-nav-divider" />
        <NavItem icon={<IconFlag />} label="QR 관리" active={view === 'qr'} onClick={() => navigate('qr')} disabled={!liveStation} />
        <NavItem icon={<IconStar />} label="백업·클라우드" active={view === 'backup' || view === 'allRecords'} onClick={() => navigate('backup')} disabled={!liveStation} />
        {draft}
      </SubNav>}
      <main className={canvas ? 'live-main live-main--canvas' : 'adm-main live-main'} key={`${station.id}:${view}`}>
      {view === 'home' && <HomeScreen stations={stations} stationId={liveStation ? station.id : ''} onStationChange={p.onSelect} onCreateStation={p.onCreate}
          previewEnabled={liveStation}
          onShortcut={to => {
            if (!liveStation) return;
            if (to === 'preview') p.onPreview();
            else navigate(to === 'map' ? 'floors' : 'route');
          }}
          operatingInfo={liveStation ? [
            { label: '운영시간', value: station.operatingHours?.ko ?? '', english: station.operatingHours?.en ?? '' },
            { label: '맞이방 개방', unavailable: true },
            { label: '매표 창구', unavailable: true },
          ] : []}
          onOperatingInfoChange={([ko = ''], [en = '']) => {
            if (!liveStation) return false;
            if (ko === (station.operatingHours?.ko ?? '') && en === (station.operatingHours?.en ?? '')) return true;
            return apply(updateStation(ws, { operatingHours: ko || en ? { ko, en } : null }));
          }}
          localFacilityOperations
          facilities={stationMenus(data, 'facilities').flatMap(entry => entry.target.kind === 'destinations' ? entry.target.destinationIds.flatMap(id => {
            const destination = data.destinations.find(item => item.id === id);
            if (!destination) return [];
            const local = ws.meta.privateEditor?.facilities?.[id];
            return [{ id, categoryId: entry.id, name: destination.name.ko || id, floor: floorOfNode(data, destination.nodeId) || '—',
              hours: local?.hours || '—', closedDays: local?.closedDays.join(' · ') || '—', status: local?.status || null }];
          }) : [])}
          onOpenFacility={(menuId, id) => selectMenu('facilities', menuId, id)}
          stationEditor={liveStation && <details className="live-station-edit">
            <summary className="link-button">역 이름 수정</summary>
            <form className="live-controls stack" aria-label="역 이름 수정" onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              apply(updateStation(ws, { name: { ko: String(f.get('nameKo') ?? ''), en: String(f.get('nameEn') ?? '') } }));
            }}>
              <BilingualFields name="name" label="역 이름" value={station.name} />
              <button type="submit">역 이름 적용</button>
            </form>
          </details>} />}
      {group && <LiveMenuList key={`${group.id}:${menuSelection ?? ''}`} group={group.id} entries={entries} ws={ws}
        selectedId={menuSelection} focusDestination={facilityFocus} apply={apply} assetUrls={p.assetUrls} onClearSelection={() => {
          setMenuSelection(null);
          setFacilityFocus(null);
        }} />}
      {view === 'floors' && <LiveFloors ws={ws} onOpen={openFloor} onManage={manageFloor} onAdd={addFloor} assetUrls={p.assetUrls} />}
      {view === 'map' && !floor && <LiveFloors ws={ws} onOpen={openFloor} onManage={manageFloor} onAdd={addFloor} assetUrls={p.assetUrls} />}
      {view === 'map' && floor && <LiveMap key={floor.id} ws={ws} floor={floor} floors={data.floors} mapUrl={p.mapUrl} onSelect={p.onFloorChange} apply={apply}
        onAdd={addFloor} onManage={manageFloor} onBack={() => navigate('floors')} onRoute={() => navigate('route')} />}
      {view === 'route' && (floor && p.mapUrl ? <RouteEditScreen ws={ws} onWorkspace={p.onWorkspace} floorId={floor.id} workspace
        mapUrl={p.mapUrl} photoUrls={p.assetUrls} onFloorChange={p.onFloorChange}
        onAddFloor={addFloor}
        onFloorMenu={manageFloor}
        selection={routeSelection} onSelectionChange={setRouteSelection}
        onNotice={p.onError} />
        : <div className="stack live-form live-controls"><p>길안내 편집에 사용할 층과 평면도를 먼저 등록하세요.</p>
          <button type="button" onClick={() => navigate('floors')}>층·지도 열기</button></div>)}
      {view === 'qr' && <>
        <div className="adm-main-head"><PageTitle title="QR 관리" /></div>
        <LiveQrRecords ws={ws} apply={apply} />
      </>}
      {view === 'allRecords' && <>
        <div className="adm-main-head live-record-heading">
          <PageTitle title="전체 목적지·메뉴" />
          <Button size="s" variant="secondary" onClick={() => navigate('backup')}>백업·클라우드로 돌아가기</Button>
        </div>
        <LiveLinkedRecords ws={ws} apply={apply} />
      </>}
      {view === 'backup' && <>
        <div className="adm-main-head"><PageTitle title="백업·클라우드" /></div>
        <div className="live-columns live-backup live-controls">
        {p.exchange}
        <section className="stack" aria-label="고급 편집">
          <h2>고급 편집</h2>
          <p>미연결 목적지와 분류 밖 메뉴를 전체 목록에서 확인할 수 있습니다.</p>
          <div className="row">
            <Button size="s" variant="secondary" onClick={() => navigate('allRecords')}>전체 목적지·메뉴</Button>
            <Button size="s" variant="secondary" onClick={p.onCompatibility}>호환 편집 열기</Button>
          </div>
        </section>
        <section className="stack" aria-label="초안 구조 검사">
          <h2>초안 구조 검사</h2>
          <p>경로 엔진 검증, 현장 확인 및 운영 게시는 별도입니다.</p>
          {(() => {
            const errors = draftProblems(ws.draft);
            return errors.length ? <ul>{errors.map((error, i) => <li key={i}>{error}</li>)}</ul> : <p>편집 구조 및 참조 오류가 없습니다.</p>;
          })()}
        </section>
        </div>
      </>}
      </main>
      {canvas && <div className="live-canvas-draft">{draft}</div>}
    </div>
    {floorDialog && <LiveFloorDialog key={station.id} ws={ws} action={floorDialog} assetUrls={p.assetUrls} onClose={() => setFloorDialog(null)}
      onFloorChange={id => { if (view !== 'route') p.onFloorChange(id); }} apply={apply} />}
  </div>;
}
