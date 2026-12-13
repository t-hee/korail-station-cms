import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DirectedEdge, EdgeKind, LocalizedText, Point, StationNode } from '../../../contract';
import { addEdge, addNode, deleteEdge, deleteNode, setEdgeMidpoints, setSurveyDistance, updateEdge, updateEdgeGuideText, updateNode, moveNode } from '../../../domain/editor/commands';
import { attachEdgePhoto, detachEdgePhoto, setEdgeArrow, setEdgePhotoAlt } from '../../../domain/editor/photos';
import type { CommandResult, StationWorkspace } from '../../../domain/editor/state';
import { prepareStationPhoto } from '../../../exchange/pilotPhoto';
import { EDGE_KIND_LABELS } from '../../panels/EdgeEditor';
import { LocalizedInput } from '../../panels/LocalizedInput';
import { CoordForm } from '../../panels/NodeEditor';
import { PhotoPanel } from '../../panels/PhotoPanel';
import { guideMissing, legacyGuideText } from '../../../domain/guideStatus';
import { Button } from '../components/Button';
import { ConfirmDeleteModal } from '../components/ConfirmDelete';
import { Input } from '../components/Controls';
import { FloorRows } from '../components/FloorRows';
import { PhotoUploadModal } from '../components/Photo';
import { RouteMap, type RouteMode } from '../components/RouteMap';
import { edgeDone, formatMeters, nodeDone, nodePhotoCount, NODE_TYPES, rolesForType, type NodeType } from '../data/routeView';
import { IconChevronDown14, IconChevronRight14, IconImage16 } from '../icons';
import type { FloorMenuAction } from './MapEditScreen';

/** Insets match the floating panels in live.css, leaving space for map controls. */
export function editorInsets(width: number, withInspector: boolean) {
  if (width < 760) return { left: 0, right: 0, top: 60, bottom: 60 };
  const panel = Math.max(210, Math.min(width * .2361, 340)) + 20;
  return { left: panel, right: withInspector ? panel : 20, top: 60, bottom: 60 };
}

export interface RouteEditScreenProps {
  ws: StationWorkspace;
  /** 기존 도메인 명령이 돌려준 새 작업본 (저장은 바깥의 기존 자동 저장이 맡음) */
  onWorkspace: (next: StationWorkspace) => void;
  floorId: string;
  onFloorChange: (floorId: string) => void;
  mapUrl: string | null;
  /** 사진 assetId → URL (기존 useAssetUrls) */
  photoUrls: ReadonlyMap<string, string>;
  onAddFloor: () => void;
  workspace?: boolean;
  /** 새로고침 전 마지막으로 고른 지점·구간(현재 초안에 있을 때만 씀)과 선택 변경 알림 */
  selection?: { nodeId: string | null; edgeId: string | null } | null;
  onSelectionChange?: (selection: { nodeId: string | null; edgeId: string | null }) => void;
  onFloorMenu: (floorId: string, action: FloorMenuAction) => void;
  /** 실패·안내 문구 */
  onNotice: (text: string) => void;
}

type Tab = 'nodes' | 'edges';
type Filter = 'all' | 'todo' | 'done';
const STEP_FREE: { value: boolean | null; label: string }[] = [
  { value: true, label: '예' },
  { value: false, label: '아니오' },
  { value: null, label: '확인 필요' },
];
const STATUS_LABELS: Record<DirectedEdge['status'], string> = { open: '통행 가능', closed: '폐쇄', unknown: '확인 필요' };

const CONNECTOR_KINDS = ['stairs', 'escalator', 'elevator', 'ramp'] as const;

/**
 * 길안내 편집 (Figma 558:7153 · 558:7385 · 558:7269 · 558:7827).
 * 지점·구간 추가·수정·삭제는 모두 기존 domain/editor 명령(addNode, addEdge, updateEdge, attachEdgePhoto …)을 그대로 부름.
 * 경로 계산은 하지 않음(규칙 4).
 */
export function RouteEditScreen(p: RouteEditScreenProps) {
  const { ws, floorId } = p;
  const data = ws.draft.data;
  const floor = data.floors.find((f) => f.id === floorId) ?? data.floors[0]!;
  const nodes = useMemo(() => data.nodes.filter((n) => n.floorId === floor.id), [data.nodes, floor.id]);
  const nodeIds = useMemo(() => new Set(nodes.map((n) => n.id)), [nodes]);
  // 이 층에서 출발하는 구간 (층 사이 구간 포함)
  const edges = useMemo(() => data.edges.filter((e) => nodeIds.has(e.fromNodeId)), [data.edges, nodeIds]);
  const nodeById = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data.nodes]);
  const name = (id: string) => nodeById.get(id)?.name.ko || id;

  const restoredEdge = p.selection?.edgeId && data.edges.some(e => e.id === p.selection?.edgeId) ? p.selection.edgeId : null;
  const restoredNode = !restoredEdge && p.selection?.nodeId && data.nodes.some(n => n.id === p.selection?.nodeId) ? p.selection.nodeId : null;
  const [tab, setTab] = useState<Tab>(restoredEdge ? 'edges' : 'nodes');
  const [filter, setFilter] = useState<Filter>('all');
  const [mode, setMode] = useState<RouteMode>('select');
  const [addType, setAddType] = useState<NodeType>('waypoint');
  const [typeMenu, setTypeMenu] = useState(false);
  const [nodeId, setNodeId] = useState<string | null>(restoredNode);
  const [edgeId, setEdgeId] = useState<string | null>(restoredEdge);
  const [pending, setPending] = useState<string | null>(null);
  const [twoWay, setTwoWay] = useState(false);
  const [focus, setFocus] = useState<{ point: Point; key: number } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'node' | 'edge'; id: string } | null>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const { onSelectionChange } = p;
  useEffect(() => { onSelectionChange?.({ nodeId, edgeId }); }, [onSelectionChange, nodeId, edgeId]);

  useEffect(() => {
    if (!typeMenu) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setTypeMenu(false);
      setMode('select');
    };
    const onOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !toolbar.current?.contains(event.target)) setTypeMenu(false);
    };
    window.addEventListener('keydown', onEscape);
    window.addEventListener('pointerdown', onOutside);
    return () => {
      window.removeEventListener('keydown', onEscape);
      window.removeEventListener('pointerdown', onOutside);
    };
  }, [typeMenu]);

  const run = <T,>(r: CommandResult<T>, then?: (v: T) => void) => {
    if (!r.ok) {
      p.onNotice(r.message + (r.references?.length ? ` (${r.references.join(', ')})` : ''));
      return false;
    }
    then?.(r.value);
    return true;
  };
  const apply = (r: CommandResult) => run(r, p.onWorkspace);

  const selectNode = (id: string | null, pan = false) => {
    setNodeId(id);
    setEdgeId(null);
    if (id) setTab('nodes');
    const n = id ? nodeById.get(id) : undefined;
    if (pan && n) {
      if (n.floorId !== floor.id) {
        setPending(null);
        p.onFloorChange(n.floorId);
      }
      setFocus({ point: n.point, key: Date.now() });
    }
  };
  const selectEdge = (id: string | null, pan = false) => {
    setEdgeId(id);
    setNodeId(null);
    if (id) setTab('edges');
    const e = id ? data.edges.find((x) => x.id === id) : undefined;
    if (pan && e) {
      const start = nodeById.get(e.fromNodeId);
      if (start && start.floorId !== floor.id) {
        setPending(null);
        p.onFloorChange(start.floorId);
      }
      const point = e.geometry[Math.floor(e.geometry.length / 2)] ?? start?.point;
      if (point) setFocus({ point, key: Date.now() });
    }
  };

  const changeFloor = (id: string) => {
    setNodeId(null);
    setEdgeId(null);
    setPending(null);
    p.onFloorChange(id);
  };

  const onMapNode = (id: string | null) => {
    if (mode === 'connect' && id) {
      if (!pending) return setPending(id);
      if (pending === id) return setPending(null);
      // 길 잇기: 기존 addEdge를 그대로 씀. 단방향/양방향은 도구 아래에서 고르고, 종류는 보행로로 시작(구간 탭에서 바꿈)
      run(addEdge(ws, pending, id, { kind: 'walkway', withReverse: twoWay }), (v) => {
        p.onWorkspace(v.ws);
        setPending(null);
        selectEdge(v.edgeIds[0] ?? null);
      });
      return;
    }
    selectNode(id);
  };

  const onMapBackground = (pt: Point) => {
    run(addNode(ws, floor.id, pt), (v) => {
      const r = updateNode(v.ws, v.nodeId, { roles: rolesForType([], addType) });
      p.onWorkspace(r.ok ? r.value : v.ws);
      selectNode(v.nodeId);
    });
  };

  const setModeTo = (m: RouteMode) => {
    setMode(m);
    setPending(null);
    setTypeMenu(false);
  };

  const nodeRows = nodes.filter((n) => filter === 'all' || nodeDone(n, data.edges) === (filter === 'done'));
  const edgeRows = edges.filter((e) => filter === 'all' || edgeDone(e) === (filter === 'done'));
  const nodeCounts = { all: nodes.length, done: nodes.filter((n) => nodeDone(n, data.edges)).length };
  const edgeCounts = { all: edges.length, done: edges.filter(edgeDone).length };
  const counts = tab === 'nodes' ? nodeCounts : edgeCounts;

  const selNode = nodeId ? nodeById.get(nodeId) : undefined;
  const selEdge = edgeId ? data.edges.find((e) => e.id === edgeId) : undefined;

  return (
    <div className="route-edit">
      <RouteMap
        viewBox={floor.viewBox ?? { minX: 0, minY: 0, width: 1000, height: 600 }}
        mapUrl={p.mapUrl}
        nodes={nodes}
        edges={edges}
        selectedNodeId={nodeId}
        selectedEdgeId={edgeId}
        pendingNodeId={pending}
        mode={mode}
        onSelectNode={onMapNode}
        onSelectEdge={(id) => (mode === 'select' ? selectEdge(id) : undefined)}
        onBackgroundClick={onMapBackground}
        onNodeMove={(id, pt) => apply(moveNode(ws, id, pt))}
        onMidpointsChange={(id, mids) => apply(setEdgeMidpoints(ws, id, mids))}
        resetKey={floor.id}
        focus={focus}
        insets={width => p.workspace ? editorInsets(width, true) : { left: 380, right: 360, top: 60, bottom: 60 }}
      />

      <aside className="route-panel route-panel--explorer" aria-label="지점·구간 목록">
        <FloorRows workspace={p.workspace ?? false} floors={data.floors.map((f) => ({ id: f.id, name: f.name.ko || f.id }))} selectedId={floor.id} onSelect={changeFloor} onAdd={p.onAddFloor} onMenu={p.onFloorMenu} />
        <div className="route-tabs" role="tablist">
          {(['nodes', 'edges'] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'route-tab is-active' : 'route-tab'} onClick={() => setTab(t)}>
              {t === 'nodes' ? '지점' : '구간'} <span className="route-tab__count">{t === 'nodes' ? nodes.length : edges.length}</span>
            </button>
          ))}
        </div>
        <div className="segmented" role="radiogroup" aria-label="완료 상태">
          {(
            [
              ['all', '전체', counts.all],
              ['todo', '미완료', counts.all - counts.done],
              ['done', '안내 입력됨', counts.done],
            ] as const
          ).map(([f, label, n]) => (
            <button key={f} type="button" role="radio" aria-checked={filter === f} className={filter === f ? 'segment is-on' : 'segment'} onClick={() => setFilter(f)}>
              {label} <span className="segment__count">{n}</span>
            </button>
          ))}
        </div>
        <div className="route-list" role="list">
          {tab === 'nodes'
            ? nodeRows.map((n) => {
                const c = nodePhotoCount(n, data.edges);
                return (
                  <ListRow
                    key={n.id}
                    title={n.name.ko || '이름 없음'}
                    sub={`${n.id} · 사진 ${c.withPhoto}/${c.total} 방향`}
                    done={nodeDone(n, data.edges)}
                    selected={n.id === nodeId}
                    onClick={() => selectNode(n.id, true)}
                  />
                );
              })
            : edgeRows.map((e) => (
                <ListRow
                  key={e.id}
                  title={`${name(e.fromNodeId)} → ${name(e.toNodeId)}`}
                  sub={[e.id, EDGE_KIND_LABELS[e.kind], formatMeters(e)].filter(Boolean).join(' · ')}
                  done={edgeDone(e)}
                  selected={e.id === edgeId}
                  onClick={() => selectEdge(e.id, true)}
                />
              ))}
          {(tab === 'nodes' ? nodeRows : edgeRows).length === 0 && (
            <p className="route-list__empty t-body-13-regular">{tab === 'nodes' ? '지점 추가로 지도에 지점을 찍어 주세요.' : '길 잇기로 지점 두 개를 이어 주세요.'}</p>
          )}
        </div>
      </aside>

      <div className="route-toolbar-wrap" ref={toolbar}>
        <div className="route-toolbar" role="toolbar" aria-label="지도 도구">
          <ToolbarButton active={mode === 'select'} label="선택" icon={<IconCursor />} onClick={() => setModeTo('select')} />
          <ToolbarButton
            active={mode === 'addNode'}
            label="지점 추가"
            icon={<IconPlusCircle />}
            expanded={typeMenu}
            onClick={() => {
              setMode('addNode');
              setPending(null);
              setTypeMenu(!typeMenu);
            }}
          />
          <ToolbarButton active={mode === 'connect'} label="길 잇기" icon={<IconConnect />} onClick={() => setModeTo('connect')} />
        </div>
        {typeMenu && (
          <ul className="menu node-type-menu" role="menu" aria-label="어떤 지점인가요?">
            {NODE_TYPES.map((t) => (
              <li key={t.type}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={addType === t.type}
                  className={addType === t.type ? 'menu-item node-type is-on' : 'menu-item node-type'}
                  onClick={() => {
                    setAddType(t.type);
                    setTypeMenu(false);
                  }}
                >
                  <NodeTypeIcon type={t.type} />
                  <span className="node-type__text">
                    <span className="menu-item__title t-body-13-bold">{t.title}</span>
                    <span className="menu-item__desc t-caption-11-regular">{t.description}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {mode === 'connect' && (
          <div className="segmented connect-direction" role="radiogroup" aria-label="잇는 방향">
            {(
              [
                [false, '단방향 →'],
                [true, '양방향 ⇄'],
              ] as const
            ).map(([v, label]) => (
              <button key={label} type="button" role="radio" aria-checked={twoWay === v} className={twoWay === v ? 'segment is-on' : 'segment'} onClick={() => setTwoWay(v)}>
                {label}
              </button>
            ))}
          </div>
        )}
        {mode !== 'select' && !typeMenu && (
          <p className="map-hint t-label-12-medium" role="status">
            {mode === 'addNode'
              ? `지도를 누르면 ${NODE_TYPES.find((t) => t.type === addType)!.title} 지점이 생겨요.`
              : pending
                ? `${name(pending)}에서 ${twoWay ? '양방향으로 ' : ''}이어질 지점을 누르세요.`
                : `이을 지점 두 개를 차례로 누르세요. ${twoWay ? '양방향' : '처음 누른 지점 → 두 번째 지점 한 방향'}으로 이어요.`}
          </p>
        )}
      </div>

      {selNode && (
        <NodeInspector
          key={selNode.id}
          node={selNode}
          floorName={floor.name.ko}
          ws={ws}
          photoUrls={p.photoUrls}
          name={name}
          onApply={apply}
          onRun={run}
          onWorkspace={p.onWorkspace}
          onSelectEdge={(id) => selectEdge(id, true)}
          onDelete={() => setConfirm({ kind: 'node', id: selNode.id })}
        />
      )}
      {selEdge && (
        <EdgeInspector
          key={selEdge.id}
          edge={selEdge}
          floorName={floor.name.ko}
          ws={ws}
          photoUrls={p.photoUrls}
          name={name}
          onApply={apply}
          onRun={run}
          onWorkspace={p.onWorkspace}
          onNotice={p.onNotice}
          onSelectNode={(id) => selectNode(id, true)}
          onDelete={() => setConfirm({ kind: 'edge', id: selEdge.id })}
        />
      )}

      {confirm && (
        <ConfirmDeleteModal
          title={
            confirm.kind === 'node'
              ? `${name(confirm.id)} 지점과 연결된 구간 ${data.edges.filter((e) => e.fromNodeId === confirm.id || e.toNodeId === confirm.id).length}개를 함께 삭제할까요?`
              : `${(() => {
                  const e = data.edges.find((x) => x.id === confirm.id);
                  return e ? `${name(e.fromNodeId)} → ${name(e.toNodeId)}` : confirm.id;
                })()} 구간을 삭제할까요?`
          }
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const c = confirm;
            setConfirm(null);
            const result = c.kind === 'node' ? deleteNode(ws, c.id) : deleteEdge(ws, c.id);
            if (!apply(result)) return;
            setNodeId(null);
            setEdgeId(null);
          }}
        />
      )}
    </div>
  );
}

function ListRow({ title, sub, done, selected, onClick }: { title: string; sub: string; done: boolean; selected: boolean; onClick: () => void }) {
  return (
    <div role="listitem">
      <button type="button" className={selected ? 'list-row is-selected' : 'list-row'} aria-current={selected || undefined} onClick={onClick}>
        <span className="list-row__text">
          <span className="list-row__title t-body-14-bold">{title}</span>
          <span className="list-row__sub t-label-12-regular">{sub}</span>
        </span>
        <span className={done ? 'tag tag--done' : 'tag tag--todo'}>{done ? '안내 입력됨' : '미완료'}</span>
      </button>
    </div>
  );
}

function ToolbarButton({ active, label, icon, expanded, onClick }: { active: boolean; label: string; icon: ReactNode; expanded?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={active ? 'toolbar-button is-active' : 'toolbar-button'} aria-pressed={active} aria-expanded={expanded} onClick={onClick}>
      {icon}
      <span className="t-body-13-medium">{label}</span>
    </button>
  );
}

function InspectorHeader({ kind, floor, title, code, children }: { kind: '지점' | '구간'; floor: string; title: string; code: string; children?: ReactNode }) {
  return (
    <header className="inspector__head">
      <p className="inspector__kind t-label-12-bold">
        {kind === '지점' ? <IconTarget /> : <IconArrow />}
        {kind} <span className="inspector__floor t-label-12-regular">{floor}</span>
      </p>
      <h2 className="t-heading-18-bold">{title}</h2>
      <p className="inspector__code t-label-12-regular">{code}</p>
      {children}
    </header>
  );
}

interface InspectorBase {
  ws: StationWorkspace;
  floorName: string;
  photoUrls: ReadonlyMap<string, string>;
  name: (id: string) => string;
  onApply: (r: CommandResult) => boolean;
  onRun: <T>(r: CommandResult<T>, then?: (v: T) => void) => boolean;
  onWorkspace: (ws: StationWorkspace) => void;
  onDelete: () => void;
}

/** 한 칸 글자: 입력 중에는 화면에만, 칸을 벗어나거나 Enter일 때 기존 명령으로 반영 */
function CommitInput({ value, onCommit, ...rest }: { value: string; onCommit: (v: string) => void; placeholder?: string; 'aria-label': string; required?: boolean }) {
  const [v, setV] = useState(value);
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      // 바깥 값이 바뀌면(되돌리기 등) 입력칸도 맞춤

      setV(value);
    }
  }, [value]);
  const commit = () => v !== value && onCommit(v);
  return <Input {...rest} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />;
}

function NodeInspector(p: InspectorBase & { node: StationNode; onSelectEdge: (id: string) => void }) {
  const { node, ws } = p;
  const data = ws.draft.data;
  const setName = (patch: Partial<LocalizedText>) => p.onApply(updateNode(ws, node.id, { name: { ...node.name, ...patch } }));
  const linked = data.edges.filter((e) => e.fromNodeId === node.id || e.toNodeId === node.id);
  // 층간 연결은 관리자가 이동수단과 도착 지점을 명시합니다.
  const others = data.nodes.filter((n) => n.floorId !== node.floorId && n.roles.includes('connector'));
  const floorName = (id: string) => data.floors.find((f) => f.id === id)?.name.ko ?? '';
  const [target, setTarget] = useState('');
  const [connector, setConnector] = useState<EdgeKind | ''>('');
  return (
    <aside className="route-panel route-panel--inspector" aria-label="지점 정보">
      <InspectorHeader kind="지점" floor={p.floorName} title={node.name.ko || '이름 없음'} code={node.id} />
      <div className="inspector__body">
        <section className="inspector__sec">
          <h3 className="t-title-15-bold">이름</h3>
          <label className="form-field">
            <span className="form-field__label t-label-12-medium">
              한국어<span className="form-field__req">*</span>
            </span>
            <CommitInput aria-label="이름 한국어" required value={node.name.ko} placeholder="예: 3층 맞이방 입구" onCommit={(ko) => setName({ ko })} />
          </label>
          <label className="form-field">
            <span className="form-field__label t-label-12-medium">English</span>
            <CommitInput aria-label="이름 영어" value={node.name.en} placeholder="e.g. 3F Concourse entrance" onCommit={(en) => setName({ en })} />
          </label>
        </section>
        <section className="inspector__sec live-controls">
          <h3 className="t-title-15-bold">역할</h3>
          {NODE_TYPES.map(({ role, title }) => <label className="check" key={role}>
            <input type="checkbox" checked={node.roles.includes(role)} onChange={e => p.onApply(updateNode(ws, node.id, {
              roles: e.target.checked ? [...node.roles, role] : node.roles.filter(r => r !== role),
            }))} />
            {title}
          </label>)}
          <label className="check">
            <input type="checkbox" checked={node.roles.includes('landmark')} onChange={e => p.onApply(updateNode(ws, node.id, {
              roles: e.target.checked ? [...node.roles, 'landmark'] : node.roles.filter(role => role !== 'landmark'),
            }))} />
            랜드마크
          </label>
          {node.roles.includes('connector') && (
            <div className="inspector__inline">
              <SelectBox
                label="연결할 다른 층 이동수단"
                value={target}
                placeholder={others.length ? '선택' : '다른 층에 이동수단 지점이 없어요'}
                options={others.map((n) => ({ value: n.id, label: `${floorName(n.floorId)} ${n.name.ko || n.id}` }))}
                onChange={setTarget}
              />
              <SelectBox label="층간 구간 종류" value={connector} placeholder="종류 선택"
                options={CONNECTOR_KINDS.map(kind => ({ value: kind, label: EDGE_KIND_LABELS[kind] }))}
                onChange={value => setConnector(value as EdgeKind | '')} />
              <Button
                size="s"
                disabled={!others.some(n => n.id === target) || !connector}
                onClick={() => {
                  if (!connector) return;
                  p.onRun(addEdge(ws, node.id, target, { kind: connector, withReverse: false }), (v) => {
                    p.onWorkspace(v.ws);
                  });
                }}
              >
                이 방향 연결
              </Button>
            </div>
          )}
        </section>
        <details className="inspector__sec live-controls">
          <summary>좌표 직접 입력</summary>
          <CoordForm key={`${node.point.x},${node.point.y}`} point={node.point} onMove={point => p.onApply(moveNode(ws, node.id, point))} />
        </details>
        <section className="inspector__sec">
          <h3 className="t-title-15-bold">
            연결된 길 <span className="badge-count">{linked.length}</span>
          </h3>
          {linked.length === 0 && <p className="t-body-13-regular is-muted">길 잇기로 다른 지점과 이어 주세요.</p>}
          {linked.map((e) => (
            <PathRow key={e.id} edge={e} url={e.guide.photo ? (p.photoUrls.get(e.guide.photo.assetId) ?? null) : null} onClick={() => p.onSelectEdge(e.id)} />
          ))}
        </section>
      </div>
      <footer className="inspector__foot">
        <Button variant="danger" onClick={p.onDelete}>
          지점 삭제
        </Button>
      </footer>
    </aside>
  );
}

/** Figma `Path Row` — 사진 썸네일 · "출발 → 도착" · 구간 종류 */
function PathRow({ edge, url, onClick }: { edge: DirectedEdge; url: string | null; onClick: () => void }) {
  return (
    <button type="button" className="path-row" onClick={onClick}>
      <span className="path-row__thumb">{url ? <img src={url} alt="" /> : <IconImage16 />}</span>
      <span className="path-row__text">
        <span className="path-row__title t-body-13-bold">
          {edge.fromNodeId} → {edge.toNodeId}
        </span>
        <span className="t-label-12-regular is-muted">{EDGE_KIND_LABELS[edge.kind]}</span>
      </span>
      <IconChevronRight14 />
    </button>
  );
}

function EdgeInspector(p: InspectorBase & { edge: DirectedEdge; onSelectNode: (id: string) => void; onNotice: (t: string) => void }) {
  const { edge, ws } = p;
  const [tab, setTab] = useState<'basic' | 'guide'>('basic');
  const [photoDialog, setPhotoDialog] = useState(false);
  const photoTrigger = useRef<HTMLButtonElement>(null);
  function closePhoto() {
    setPhotoDialog(false);
    photoTrigger.current?.focus();
  }
  const photoUrl = edge.guide.photo ? (p.photoUrls.get(edge.guide.photo.assetId) ?? null) : null;
  const mids = Math.max(0, edge.geometry.length - 2);
  const setInstruction = (patch: Partial<LocalizedText>) => p.onApply(updateEdgeGuideText(ws, edge.id, { instruction: { ...edge.guide.instruction, ...patch } }));

  const pickPhoto = async (file: File, keepArrow: boolean) => {
    // 4-G: 모든 역에서 방향 적용·1600px WebP 최적화 후 검사 → attachEdgePhoto(사진 ID 유지, 같은 구도면 화살표 유지 선택)
    const r = await prepareStationPhoto(file);
    if (!r.ok) return `${file.name}: ${r.problems.join(' ')}`;
    const attached = p.onRun(
      attachEdgePhoto(ws, edge.id, {
        bytes: new Blob([r.bytes as Uint8Array<ArrayBuffer>], { type: r.mimeType }),
        mimeType: r.mimeType,
        ext: r.ext,
        width: r.width,
        height: r.height,
        contentHash: r.contentHash,
        byteLength: r.byteLength,
      }, { retainId: true, keepArrow }),
      (v) => {
        p.onWorkspace(v.ws);
        if (v.arrowRemoved) p.onNotice('사진을 바꿔서 화살표를 지웠어요. 새 사진에 다시 넣어 주세요.');
      },
    );
    if (!attached) return '구간에 사진을 적용하지 못했습니다.';
    closePhoto();
  };

  const addMidpoint = () => {
    // 마지막 두 점의 가운데에 중간점 하나 추가 (기존 setEdgeMidpoints)
    const g = edge.geometry;
    if (g.length < 2) return p.onNotice('층 사이 구간에는 중간점을 넣을 수 없어요.');
    const a = g[g.length - 2]!;
    const b = g[g.length - 1]!;
    p.onApply(setEdgeMidpoints(ws, edge.id, [...g.slice(1, -1), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }]));
  };

  return (
    <aside className="route-panel route-panel--inspector" aria-label="구간 정보">
      <InspectorHeader kind="구간" floor={p.floorName} title={`${p.name(edge.fromNodeId)} → ${p.name(edge.toNodeId)}`} code={edge.reverseEdgeId ? `${edge.id} ⇄ ${edge.reverseEdgeId}` : edge.id}>
        <div className="route-tabs route-tabs--inspector" role="tablist">
          {(['basic', 'guide'] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'route-tab is-active' : 'route-tab'} onClick={() => setTab(t)}>
              {t === 'basic' ? '기본' : '안내'}
            </button>
          ))}
        </div>
      </InspectorHeader>
      <div className="inspector__body">
        {tab === 'basic' ? (
          <dl className="prop-list">
            <Prop label="출발 지점">
              <button type="button" className="endpoint" onClick={() => p.onSelectNode(edge.fromNodeId)}>
                <span className="t-body-13-medium">{p.name(edge.fromNodeId)}</span>
                <span className="endpoint__id t-label-12-regular">{edge.fromNodeId}</span>
                <IconChevronRight14 />
              </button>
            </Prop>
            <Prop label="도착 지점">
              <button type="button" className="endpoint" onClick={() => p.onSelectNode(edge.toNodeId)}>
                <span className="t-body-13-medium">{p.name(edge.toNodeId)}</span>
                <span className="endpoint__id t-label-12-regular">{edge.toNodeId}</span>
                <IconChevronRight14 />
              </button>
            </Prop>
            <Prop label="방향">
              {edge.reverseEdgeId ? <span>독립 반대 방향 {edge.reverseEdgeId}</span> :
                <Button size="s" onClick={() => p.onRun(addEdge(ws, edge.toNodeId, edge.fromNodeId,
                  { kind: edge.kind, withReverse: false }), result => p.onWorkspace(result.ws))}>
                  반대 방향 별도 등록
                </Button>}
            </Prop>
            <Prop label="구간 종류">
              <SelectBox
                label="구간 종류"
                value={edge.kind}
                options={(Object.keys(EDGE_KIND_LABELS) as EdgeKind[]).map((k) => ({ value: k, label: EDGE_KIND_LABELS[k] }))}
                onChange={(v) => p.onApply(updateEdge(ws, edge.id, { kind: v as EdgeKind }))}
              />
            </Prop>
            <Prop label="단차 없음">
              <div className="segmented segmented--s" role="radiogroup" aria-label="단차 없음">
                {STEP_FREE.map((o) => (
                  <button
                    key={o.label}
                    type="button"
                    role="radio"
                    aria-checked={edge.stepFree === o.value}
                    className={edge.stepFree === o.value ? 'segment is-on' : 'segment'}
                    onClick={() => p.onApply(updateEdge(ws, edge.id, { stepFree: o.value }))}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </Prop>
            <Prop label="통행 상태">
              <SelectBox
                label="통행 상태"
                value={edge.status}
                options={(Object.keys(STATUS_LABELS) as DirectedEdge['status'][]).map((k) => ({ value: k, label: STATUS_LABELS[k] }))}
                onChange={(v) => p.onApply(updateEdge(ws, edge.id, { status: v as DirectedEdge['status'] }))}
              />
            </Prop>
            <Prop label="거리">
              {edge.distanceMeters ? (
                <span className="t-body-14-bold">
                  {formatMeters(edge)} <span className="is-muted t-label-12-regular">{edge.distanceMeters.source === 'scaledMap' ? '자동' : '직접 입력'}</span>
                </span>
              ) : (
                <span className="is-muted t-body-13-regular">축척이 없어 계산 안 됨</span>
              )}
              <form aria-label="구간 실측 거리" className="stack live-controls" onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const meters = String(fd.get('meters') ?? '');
                p.onApply(setSurveyDistance(ws, edge.id, meters ? Number(meters) : null));
              }}>
                <label>실측 거리(m)<input name="meters" type="number" min=".001" step=".001"
                  defaultValue={edge.distanceMeters?.source === 'survey' ? edge.distanceMeters.value : ''} /></label>
                <Button htmlType="submit" size="s">거리 적용</Button>
              </form>
            </Prop>
            <Prop label="중간점">
              <span className="prop-inline">
                <span className={mids ? 't-body-13-medium' : 'is-muted t-body-13-regular'}>{mids ? `${mids}개 (지도에서 끌어 옮김)` : '없음'}</span>
                <button type="button" className="link-add t-label-12-medium" onClick={addMidpoint}>
                  + 추가
                </button>
                {mids > 0 && <Button size="s" variant="secondary"
                  onClick={() => p.onApply(setEdgeMidpoints(ws, edge.id, edge.geometry.slice(1, -2)))}>
                  마지막 삭제
                </Button>}
              </span>
            </Prop>
          </dl>
        ) : (
          <>
            <section className="inspector__sec live-controls">
              {guideMissing(edge).length > 0 && <p>미입력 {guideMissing(edge).join(' · ')}</p>}
              <PhotoPanel edge={edge} photoUrl={photoUrl}
                picker={<button ref={photoTrigger} type="button" className="btn-secondary" onClick={() => setPhotoDialog(true)}>
                  {edge.guide.photo ? '사진 교체' : '사진 업로드'}
                </button>}
                onRemove={() => p.onApply(detachEdgePhoto(ws, edge.id))}
                onAlt={alt => p.onApply(setEdgePhotoAlt(ws, edge.id, alt))}
                onArrow={arrow => p.onApply(setEdgeArrow(ws, edge.id, arrow))} />
            </section>
            <section className="inspector__sec">
              <h3 className="t-body-14-bold">
                안내 문구<span className="form-field__req">*</span>
              </h3>
              <CommitInput aria-label="안내 문구 한국어" value={edge.guide.instruction.ko} placeholder="예: 대합실에서 맞이방 쪽 통로에서 오른쪽으로 가주세요." onCommit={(ko) => setInstruction({ ko })} />
              <CommitInput aria-label="안내 문구 영어" value={edge.guide.instruction.en} placeholder="e.g. Corridor toward the concourse" onCommit={(en) => setInstruction({ en })} />
              {legacyGuideText(edge).map(line => <p key={line} className="is-muted t-label-12-regular">{line}</p>)}
              {/* 랜드마크는 새로 입력받지 않고, 이미 값이 있는 구간에서만 고치거나 지울 수 있습니다. */}
              {edge.guide.landmark && <div className="live-controls">
                <LocalizedInput label="랜드마크 (선택)" value={edge.guide.landmark}
                  onCommit={landmark => p.onApply(updateEdgeGuideText(ws, edge.id, {
                    landmark: landmark.ko || landmark.en ? landmark : null,
                  }))} />
              </div>}
            </section>
            {photoDialog && <PhotoUploadModal guide title="안내 사진" subtitle={edge.id} onApply={pickPhoto} autoOptimize arrowReference={edge.guide.arrow ? photoUrl ?? undefined : undefined} onCancel={closePhoto} />}
          </>
        )}
      </div>
      <footer className="inspector__foot">
        <Button variant="danger" onClick={p.onDelete}>
          이 방향 구간 삭제
        </Button>
      </footer>
    </aside>
  );
}

function Prop({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="prop">
      <dt className="t-body-13-regular is-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Figma `Select` — 기본 select에 화살표만 입힘 */
function SelectBox({ label, value, options, placeholder, onChange }: { label: string; value: string; options: { value: string; label: string }[]; placeholder?: string; onChange: (v: string) => void }) {
  return (
    <span className="select-box">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {placeholder !== undefined && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <IconChevronDown14 />
    </span>
  );
}

function NodeTypeIcon({ type }: { type: NodeType }) {
  return (
    <svg className="node-type__icon" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      {type === 'waypoint' && <circle cx="10" cy="10" r="5" fill="var(--blue-500)" />}
      {type === 'destination' && <circle cx="10" cy="10" r="6" fill="var(--neutral-0)" stroke="var(--blue-500)" strokeWidth="2.4" />}
      {type === 'transfer' && <path d="M10 3.5L16.5 15.5H3.5Z" fill="var(--neutral-0)" stroke="var(--blue-500)" strokeWidth="2.2" strokeLinejoin="round" />}
      {type === 'qr' && <path d="M10 3L17 10L10 17L3 10Z" fill="var(--neutral-0)" stroke="var(--blue-500)" strokeWidth="2.2" strokeLinejoin="round" />}
    </svg>
  );
}

const svg16 = (d: string, extra?: ReactNode) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d={d} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    {extra}
  </svg>
);
const IconCursor = () => svg16('M3 2.5L12.5 7L8 8.2L6.6 12.8L3 2.5Z');
const IconPlusCircle = () => svg16('M8 5.3V10.7M5.3 8H10.7', <circle cx="8" cy="8" r="5.8" stroke="currentColor" strokeWidth="1.4" />);
const IconConnect = () => svg16('M4 4.5h5.5a2 2 0 0 1 0 4H6.5a2 2 0 0 0 0 4H12', <><circle cx="3.5" cy="4.5" r="1.5" stroke="currentColor" strokeWidth="1.4" /><circle cx="12.5" cy="12.5" r="1.5" stroke="currentColor" strokeWidth="1.4" /></>);
const IconTarget = () => svg16('M8 8h.01', <><circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" /><circle cx="8" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.4" /></>);
const IconArrow = () => svg16('M3 8h10M9 4l4 4-4 4');
