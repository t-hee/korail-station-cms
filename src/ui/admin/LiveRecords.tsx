import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Category, Destination, LocalizedText, NavigationEntry, NodeRole, QrLocation } from '../../contract';
import { deleteCategory, deleteDestination, deleteNavigationEntry, deleteQr, saveCategory, saveDestination, saveDestinationMenu, saveQr } from '../../domain/editor/commands';
import { missingLocalizedText, missingLocationText } from '../../domain/editor/requiredLocationText';
import { fail, type CommandResult, type Data, type StationWorkspace } from '../../domain/editor/state';
import { attachArrivalPhoto, updateArrivalPhoto } from '../../domain/editor/photos';
import { prepareStationPhoto } from '../../exchange/pilotPhoto';
import { Button } from './components/Button';
import { ConfirmDeleteModal } from './components/ConfirmDelete';
import { NodeDropdown } from './components/Dropdown';
import { PhotoChip, PhotoUploadModal } from './components/Photo';
import { Pagination, TableCellField, TableEmpty } from './components/Table';
import { IconRoute } from './icons';
import { TRANSPORT_TYPES, type TransportType } from './screens/TransportScreen';
import { FACILITY_TYPES } from '../../domain/facilityTypes';

const field = (form: FormData, name: string) => String(form.get(name) ?? '');
const localized = (form: FormData, name: string): LocalizedText => ({ ko: field(form, name + 'Ko'), en: field(form, name + 'En') });
const optionalText = (value: LocalizedText) => value.ko || value.en ? value : null;

export function BilingualFields({ name, label, value }: { name: string; label: string; value?: LocalizedText }) {
  return <div className="live-fields">
    <label>{label} 한국어<input name={name + 'Ko'} defaultValue={value?.ko} /></label>
    <label>{label} 영어<input name={name + 'En'} defaultValue={value?.en} lang="en" /></label>
  </div>;
}

function RecordForm({ title, onSave, onDelete, highlighted = false, children }: {
  title: string; onSave: (data: FormData) => boolean; onDelete?: () => void; highlighted?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!highlighted) return;
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, [highlighted]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (onSave(new FormData(form)) && !onDelete) form.reset();
  }
  return <form ref={ref} className={highlighted ? "stack live-form is-highlighted" : "stack live-form"} tabIndex={-1} aria-label={title} onSubmit={submit}>
    <h3>{title}</h3>
    {children}
    <div className="row">
      <button type="submit">{onDelete ? '수정 적용' : '등록'}</button>
      {onDelete && <button type="button" className="btn-secondary" onClick={() => {
        if (window.confirm(`${title} 항목을 삭제하시겠습니까?`)) onDelete();
      }}>삭제</button>}
    </div>
  </form>;
}

function RequiredInputNotice({ missing }: { missing: readonly string[] }) {
  return missing.length > 0 ? <p className="notice notice-info" role="status">
    게시 필수 입력 누락 · {missing.join(' · ')}. 초안으로 저장할 수 있습니다.
  </p> : null;
}

function NodeSelect({ data, role, value = '' }: { data: Data; role: Extract<NodeRole, 'qr' | 'destination'>; value?: string }) {
  const nodes = data.nodes.filter(n => n.roles.includes(role) || n.id === value);
  return <label>{role === 'qr' ? '출발 지점' : '도착 지점'}
    <select name="node" defaultValue={value} required>
      <option value="">지점 편집에서 역할을 지정한 뒤 선택하세요</option>
      {nodes.map(n => <option key={n.id} value={n.id}>{n.name.ko || n.id} · {data.floors.find(f => f.id === n.floorId)?.name.ko || n.floorId} · {n.id}</option>)}
    </select>
  </label>;
}

type RecordProps = { ws: StationWorkspace; apply: (result: CommandResult) => boolean };

function QrForm({ ws, apply, qr }: RecordProps & { qr?: QrLocation }) {
  return <RecordForm title={qr?.id ?? '새 QR'} {...(qr ? { onDelete: () => apply(deleteQr(ws, qr.id)) } : {})}
    onSave={(f) => apply(saveQr(ws, qr?.id ?? null, {
      id: field(f, 'id'), nodeId: field(f, 'node'), label: localized(f, 'label'), description: localized(f, 'description'),
      signName: optionalText(localized(f, 'sign')), status: field(f, 'status') === 'active' ? 'active' : 'inactive',
    }))}>
    {qr && <RequiredInputNotice missing={missingLocationText(qr)} />}
    <label>QR ID<input name="id" required maxLength={64} defaultValue={qr?.id} /></label>
    <NodeSelect data={ws.draft.data} role="qr" {...(qr ? { value: qr.nodeId } : {})} />
    <BilingualFields name="label" label="표시 이름" {...(qr ? { value: qr.label } : {})} />
    <BilingualFields name="description" label="위치 설명" {...(qr ? { value: qr.description } : {})} />
    <BilingualFields name="sign" label="현장 표지 이름" {...(qr?.signName ? { value: qr.signName } : {})} />
    <label>QR 상태<select name="status" defaultValue={qr?.status ?? 'inactive'}><option value="inactive">비활성</option><option value="active">활성 초안</option></select></label>
  </RecordForm>;
}

function DestinationForm({ ws, apply, destination, menus, initialMenuId, onCreate }: RecordProps & {
  destination?: Destination; menus?: readonly NavigationEntry[]; initialMenuId?: string; onCreate?: (id: string) => void;
}) {
  return <RecordForm title={destination?.id ?? '새 목적지'} {...(destination ? { onDelete: () => apply(deleteDestination(ws, destination.id)) } : {})}
    onSave={(f) => {
      const saved = saveDestination(ws, destination?.id ?? null, {
        nodeId: field(f, 'node'), name: localized(f, 'name'), description: localized(f, 'description'),
        platformNumber: field(f, 'number') ? Number(field(f, 'number')) : null,
      });
      if (destination || !saved.ok) return apply(saved);
      // 새 목적지와 메뉴 연결을 같은 작업공간 변경으로 반영합니다.
      const id = saved.value.draft.data.destinations.at(-1)!.id;
      const menuId = field(f, 'menu');
      let next: CommandResult = saved;
      if (menuId) {
        const menu = menus?.find(entry => entry.id === menuId);
        if (!menu || menu.target.kind !== 'destinations') return apply(fail('연결할 목적지 메뉴를 다시 선택하세요.'));
        next = saveDestinationMenu(saved.value, {
          id: menu.id, categoryId: menu.categoryId, name: menu.name, legacyMobileDestinationId: menu.legacyMobileDestinationId,
          destinationIds: [...menu.target.destinationIds, id],
        }, true);
      }
      const applied = apply(next);
      if (applied) onCreate?.(id);
      return applied;
    }}>
    {destination && <>
      <label>목적지 ID<input readOnly value={destination.id} /></label>
      <RequiredInputNotice missing={missingLocationText(destination)} />
    </>}
    <NodeSelect data={ws.draft.data} role="destination" {...(destination ? { value: destination.nodeId } : {})} />
    <BilingualFields name="name" label="목적지 이름" {...(destination ? { value: destination.name } : {})} />
    <BilingualFields name="description" label="목적지 설명" {...(destination ? { value: destination.description } : {})} />
    <label>현장 승강장 번호 (해당 시)<input type="number" name="number" min="1" step="1" defaultValue={destination?.platformNumber ?? ''} /></label>
    {!destination && menus && <label>연결할 메뉴
      <select name="menu" defaultValue={initialMenuId ?? ''}>
        <option value="">나중에 연결</option>
        {menus.flatMap(entry => entry.target.kind === 'destinations' ? [
          <option key={entry.id} value={entry.id}>{entry.name.ko || entry.id} · {entry.id}</option>,
        ] : [])}
      </select>
    </label>}
  </RecordForm>;
}

function CategoryForm({ ws, apply, category, categoryId }: RecordProps & { category?: Category; categoryId?: string }) {
  return <RecordForm title={category?.id ?? '새 카테고리'} {...(category ? { onDelete: () => apply(deleteCategory(ws, category.id)) } : {})}
    onSave={(f) => apply(saveCategory(ws, category?.id ?? field(f, 'id'), localized(f, 'name'), Boolean(category)))}>
    {category && <RequiredInputNotice missing={missingLocalizedText(category.name, '카테고리 이름')} />}
    <label>카테고리 ID<input name="id" required maxLength={64} readOnly={Boolean(category || categoryId)} defaultValue={category?.id ?? categoryId} /></label>
    <BilingualFields name="name" label="카테고리 이름" {...(category ? { value: category.name } : {})} />
  </RecordForm>;
}

function MenuForm({ ws, apply, entry, highlighted = false, categoryId, onUnlink }: RecordProps & {
  entry?: NavigationEntry; highlighted?: boolean; categoryId?: string; onUnlink?: (ids: readonly string[]) => void;
}) {
  const data = ws.draft.data;
  const target = entry?.target;
  if (entry && target && target.kind !== 'destinations') return <p>{entry.name.ko || entry.id} · 기존 {target.kind} 메뉴</p>;
  const previouslyLinked = target?.kind === 'destinations' ? target.destinationIds : [];
  return <RecordForm title={entry?.id ?? '새 목적지 메뉴'} highlighted={highlighted} {...(entry ? { onDelete: () => {
    if (apply(deleteNavigationEntry(ws, entry.id))) onUnlink?.(previouslyLinked);
  } } : {})}
    onSave={(f) => {
      const destinationIds = f.getAll('destination').map(String);
      const applied = apply(saveDestinationMenu(ws, {
        id: entry?.id ?? field(f, 'id'), categoryId: field(f, 'category'), name: localized(f, 'name'),
        legacyMobileDestinationId: field(f, 'legacy') || null, destinationIds,
      }, Boolean(entry)));
      if (applied) onUnlink?.(previouslyLinked.filter(id => !destinationIds.includes(id)));
      return applied;
    }}>
    {entry && <RequiredInputNotice missing={[
      ...missingLocalizedText(entry.name, '메뉴 이름'),
      ...(entry.target.kind === 'destinations' && !entry.target.destinationIds.length ? ['연결할 목적지'] : []),
    ]} />}
    <label>메뉴 ID<input name="id" required maxLength={64} readOnly={Boolean(entry)} defaultValue={entry?.id}
      {...(!entry && categoryId === 'facilities' ? { list: 'facility-type-ids' } : {})} /></label>
    {/* 편의시설 새 메뉴는 모바일 고정 slug 중 아직 없는 것을 제안합니다(입력 강제 아님). */}
    {!entry && categoryId === 'facilities' && <datalist id="facility-type-ids">
      {FACILITY_TYPES.filter(type => !data.navigationEntries.some(item => item.id === type.id))
        .map(type => <option key={type.id} value={type.id}>{type.ko}</option>)}
    </datalist>}
    <label>카테고리<select name="category" required defaultValue={entry?.categoryId ?? categoryId ?? ''}><option value="">카테고리 선택</option>
      {data.categories.filter(c => entry || !categoryId || c.id === categoryId).map(c => <option key={c.id} value={c.id}>{c.name.ko || c.id} · {c.id}</option>)}
    </select></label>
    <BilingualFields name="name" label="메뉴 이름" {...(entry ? { value: entry.name } : {})} />
    <fieldset><legend>연결할 목적지</legend>
      {data.destinations.length === 0 && <p>등록된 목적지가 없습니다.</p>}
      {data.destinations.map(d => <label className="check" key={d.id}>
        <input type="checkbox" name="destination" value={d.id} defaultChecked={previouslyLinked.includes(d.id)} />
        {d.name.ko || d.id} · {d.id}
      </label>)}
    </fieldset>
    <label>기존 모바일 연결 ID (해당 시)<input name="legacy" maxLength={64} defaultValue={entry?.legacyMobileDestinationId ?? ''} /></label>
  </RecordForm>;
}

export function LiveMenuDetails({ ws, apply, entry, categoryId, transport, assetUrls, operations, focusDestination }: RecordProps & {
  entry: NavigationEntry; categoryId: string; transport: TransportType | undefined; assetUrls: ReadonlyMap<string, string>;
  operations: ReactNode; focusDestination: string | null;
}) {
  const [creating, setCreating] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState<{ id: string; field: 'name' | 'node' } | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(() => {
    const index = entry.target.kind === 'destinations' && focusDestination ? entry.target.destinationIds.indexOf(focusDestination) : -1;
    return index < 0 ? 1 : Math.floor(index / 10) + 1;
  });
  const [photoId, setPhotoId] = useState<string | null>(null);
  const data = ws.draft.data;
  const ids = entry.target.kind === 'destinations' ? entry.target.destinationIds : [];
  const nodes = new Map(data.nodes.map(node => [node.id, node]));
  const floors = new Map(data.floors.map(floor => [floor.id, floor.name.ko || floor.id]));
  const destinations = new Map(data.destinations.map(destination => [destination.id, destination]));
  const assets = new Map(data.assets.map(asset => [asset.id, asset]));
  const photoDestination = photoId ? destinations.get(photoId) : undefined;
  const term = query.trim().toLowerCase();
  const rows = ids.flatMap(id => {
    const destination = destinations.get(id);
    if (!destination) return [];
    const node = nodes.get(destination.nodeId);
    return [destination.name.ko, destination.name.en, node?.name.ko, node?.id, id]
      .some(value => value?.toLowerCase().includes(term)) ? [{ destination, node }] : [];
  });
  const pageCount = Math.max(1, Math.ceil(rows.length / 10));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = rows.slice((currentPage - 1) * 10, currentPage * 10);
  const selectedIds = checked.filter(id => ids.includes(id));
  const allVisible = visibleRows.length > 0 && visibleRows.every(({ destination }) => selectedIds.includes(destination.id));
  const unit = TRANSPORT_TYPES.find(type => type.type === transport);

  function select(idsToSelect: string[], active: boolean) {
    setChecked(current => active ? [...new Set([...current, ...idsToSelect])] : current.filter(id => !idsToSelect.includes(id)));
  }
  function saveCell(destination: Destination, ko: string, nodeId: string) {
    setEditing(null);
    if (!ko.trim()) return apply(fail('목적지 이름을 입력하세요.'));
    if (ko === destination.name.ko && nodeId === destination.nodeId) return true;
    return apply(saveDestination(ws, destination.id, {
      name: { ...destination.name, ko: ko.trim() }, nodeId, description: destination.description, platformNumber: destination.platformNumber,
    }));
  }
  function unlink() {
    if (apply(saveDestinationMenu(ws, {
      id: entry.id, categoryId: entry.categoryId, name: entry.name, legacyMobileDestinationId: entry.legacyMobileDestinationId,
      destinationIds: ids.filter(id => !selectedIds.includes(id)),
    }, true))) setChecked([]);
    setConfirming(false);
  }
  async function pickPhoto(file: File, id: string) {
    const result = await prepareStationPhoto(file);
    if (!result.ok) return result.problems.join(' ');
    if (!apply(attachArrivalPhoto(ws, id, {
      ...result, bytes: new Blob([Uint8Array.from(result.bytes)], { type: result.mimeType }),
    }, true))) return '도착 사진을 적용하지 못했습니다.';
    setPhotoId(null);
  }

  return <section className="content-panel content-panel--sections live-menu-detail" aria-label="선택한 분류 편집">
    {unit && <p className="t-label-12-medium">{unit.title}</p>}
    {entry.id.startsWith('cms-') && <p className="t-label-12-medium">
      기존 모바일 메뉴 ID로 연결해야 하는 항목은 목적지·메뉴 관리에서 해당 ID로 등록할 수 있습니다.
    </p>}
    {entry.target.kind === 'destinations' ? <>
      <div className="live-menu-toolbar">
        <input type="search" className="search-field" aria-label="시설명·도착 지점 검색" placeholder="시설명 · 도착 지점 검색"
          value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} />
        <div className="row">
          <Button size="s" variant="primary" onClick={() => setCreating(true)}>+ 목적지 추가</Button>
          <Button size="s" variant="danger" disabled={!selectedIds.length} onClick={() => setConfirming(true)}>연결 해제</Button>
        </div>
      </div>
      {creating && <div className="live-controls">
        <DestinationForm ws={ws} apply={apply} menus={[entry]} initialMenuId={entry.id} onCreate={() => setCreating(false)} />
        <Button size="s" variant="secondary" onClick={() => setCreating(false)}>목적지 추가 취소</Button>
      </div>}
      {visibleRows.length ? <div className="live-menu-table">
        <table aria-label="연결된 목적지">
          <thead><tr>
            <th scope="col"><input className="checkbox" type="checkbox" aria-label="현재 페이지 모두 선택" checked={allVisible}
              onChange={e => select(visibleRows.map(row => row.destination.id), e.target.checked)} /></th>
            <th scope="col">목적지</th><th scope="col">길안내 도착 지점</th><th scope="col">층</th><th scope="col">도착 사진</th>
          </tr></thead>
          <tbody>{visibleRows.map(({ destination, node }) => <tr key={destination.id}
            className={focusDestination === destination.id ? 'is-selected' : undefined}>
            <td><input className="checkbox" type="checkbox" aria-label={`${destination.id} 선택`} checked={selectedIds.includes(destination.id)}
              onChange={e => select([destination.id], e.target.checked)} /></td>
            <td><TableCellField label="목적지 이름" value={destination.name.ko} type="text" bold
              editing={editing?.id === destination.id && editing.field === 'name'}
              onStartEdit={() => setEditing({ id: destination.id, field: 'name' })} onCancel={() => setEditing(null)}
              onCommit={ko => saveCell(destination, ko, destination.nodeId)} /></td>
            <td><TableCellField label="길안내 도착 지점" value={node?.name.ko || destination.nodeId} type="select"
              editing={editing?.id === destination.id && editing.field === 'node'}
              onStartEdit={() => setEditing({ id: destination.id, field: 'node' })} onCancel={() => setEditing(null)}
              dropdown={<NodeDropdown selectedId={destination.nodeId} placeholder="노드 이름 · 번호 검색"
                options={data.nodes.filter(point => point.roles.includes('destination') || point.id === destination.nodeId)
                  .map(point => ({ id: point.id, title: `${point.name.ko || point.id} · ${point.id}`, meta: floors.get(point.floorId) ?? '' }))}
                onSelect={id => saveCell(destination, destination.name.ko, id)} />} /></td>
            <td>{node ? floors.get(node.floorId) ?? '—' : '—'}</td>
            <td>
              <PhotoChip label={destination.name.ko || destination.id} onClick={() => setPhotoId(destination.id)}
                fileName={destination.arrivalPhoto ? assets.get(destination.arrivalPhoto.assetId)?.path.split('/').at(-1) ?? null : null}
                previewUrl={destination.arrivalPhoto ? assetUrls.get(destination.arrivalPhoto.assetId) ?? null : null} />
              {destination.arrivalPhoto && <details className="live-controls">
                <summary>사진 설명</summary>
                <form aria-label={`${destination.id} 도착 사진 설명`} onSubmit={e => {
                  e.preventDefault();
                  apply(updateArrivalPhoto(ws, destination.id, localized(new FormData(e.currentTarget), 'photoAlt')));
                }}>
                  <BilingualFields name="photoAlt" label="사진 설명" value={destination.arrivalPhoto.alt} />
                  <Button htmlType="submit" size="s">설명 적용</Button>
                  <Button size="s" variant="danger-line" onClick={() => {
                    if (window.confirm('이 목적지의 도착 사진을 제거할까요?')) apply(updateArrivalPhoto(ws, destination.id, null));
                  }}>사진 제거</Button>
                </form>
              </details>}
            </td>
          </tr>)}</tbody>
        </table>
      </div> : <TableEmpty icon={<IconRoute />} title={term ? '검색 결과가 없어요' : '아직 연결된 목적지가 없어요'}
        description={term ? '목적지 이름이나 도착 지점으로 검색해 보세요.' : '기존 목적지를 연결하거나 도착 지점을 지정해 새 목적지를 추가할 수 있어요.'} />}
      {pageCount > 1 && <Pagination page={currentPage} pageCount={pageCount} onChange={setPage} />}
      <details className="live-controls">
        <summary>메뉴 이름과 목적지 연결 수정</summary>
        <MenuForm key={JSON.stringify([entry.id, entry.name, ids])} ws={ws} apply={apply} entry={entry} categoryId={categoryId} />
      </details>
    </> : <p>이 메뉴는 {entry.target.kind === 'tool' ? '도구' : entry.target.kind === 'content' ? '안내 콘텐츠' : '준비 중'} 유형입니다.</p>}
    {operations}
    {photoDestination && <PhotoUploadModal title="도착 사진" subtitle={`${photoDestination.name.ko} · ${photoDestination.id}`}
      onApply={file => pickPhoto(file, photoDestination.id)} autoOptimize onCancel={() => setPhotoId(null)} />}
    {confirming && <ConfirmDeleteModal title={`연결 ${selectedIds.length}개를 해제할까요?`} onConfirm={unlink} onCancel={() => setConfirming(false)} />}
  </section>;
}

const recordSections = [
  ['live-destinations', '목적지'], ['live-categories', '카테고리'], ['live-menus', '모바일 메뉴'],
] as const;

export function LiveQrRecords(props: RecordProps) {
  return <div className="live-records-panel">
    <div className="live-records live-controls">
      <section aria-label="QR 목록">
        <h2>QR 목록 ({props.ws.draft.data.qrLocations.length})</h2>
        <p>길안내에서 지점에 QR 역할을 지정한 뒤 여기서 실제 QR ID를 등록하세요. 한 지점에 여러 QR ID를 연결할 수 있습니다.</p>
        <QrForm {...props} />
        {props.ws.draft.data.qrLocations.map(qr => <QrForm key={qr.id} qr={qr} {...props} />)}
      </section>
    </div>
  </div>;
}

export function LiveLinkedRecords({ ws, apply, menuId, scope }: RecordProps & {
  menuId?: string | null;
  scope?: { categoryId: string; entries: readonly NavigationEntry[]; hint: string };
}) {
  const data = ws.draft.data;
  const props = { ws, apply };
  const panel = useRef<HTMLDivElement>(null);
  const [recent, setRecent] = useState<readonly string[]>([]);
  function keepAvailable(ids: readonly string[]) {
    if (ids.length) setRecent(current => [...new Set([...current, ...ids])]);
  }
  const entries = scope?.entries ?? data.navigationEntries;
  const connected = new Set(entries.flatMap(entry => entry.target.kind === 'destinations' ? entry.target.destinationIds : []));
  const destinations = scope ? data.destinations.filter(d => connected.has(d.id) || recent.includes(d.id)) : data.destinations;
  const categories = scope ? data.categories.filter(category => category.id === scope.categoryId) : data.categories;

  return <div className="live-records-panel">
    <nav className="live-record-links" aria-label="기록 섹션">
      {recordSections.map(([id, label]) => <Button key={id} size="s" variant="secondary" onClick={() => {
        const section = panel.current?.querySelector<HTMLElement>(`#${id}`);
        section?.focus({ preventScroll: true });
        section?.scrollIntoView({ block: 'start' });
      }}>{label}</Button>)}
    </nav>
    <div className="live-records live-controls" ref={panel}>
      <section id="live-destinations" aria-label="목적지 관리" tabIndex={-1}>
        <h2>목적지</h2>
        {scope && <p>이 화면의 메뉴에 연결된 목적지를 편집합니다. 연결되지 않은 목적지는 백업·클라우드의 전체 목록에서 확인할 수 있습니다.</p>}
        <DestinationForm {...props} {...(scope ? { menus: entries, onCreate: (id: string) => keepAvailable([id]) } : {})} />
        {destinations.map(destination => <DestinationForm key={destination.id} destination={destination} {...props} />)}
      </section>
      <section id="live-categories" aria-label="카테고리 관리" tabIndex={-1}>
        <h2>카테고리</h2>
        {(!scope || categories.length === 0) && <CategoryForm {...props} {...(scope ? { categoryId: scope.categoryId } : {})} />}
        {categories.map(category => <CategoryForm key={category.id} category={category} {...props} />)}
      </section>
      <section id="live-menus" aria-label="메뉴 관리" tabIndex={-1}>
        <h2>모바일 메뉴</h2>
        {scope && <p>{scope.hint}</p>}
        {!scope && <p>연결되지 않았거나 분류가 일치하지 않는 항목도 이 목록에서 확인할 수 있습니다.</p>}
        {scope && categories.length === 0 ? <p>카테고리를 먼저 등록하세요.</p> :
          <MenuForm {...props} {...(scope ? { categoryId: scope.categoryId } : {})} />}
        {entries.map(entry => <MenuForm key={entry.id} entry={entry} highlighted={entry.id === menuId} {...props}
          {...(scope ? { categoryId: scope.categoryId, onUnlink: keepAvailable } : {})} />)}
      </section>
    </div>
  </div>;
}
