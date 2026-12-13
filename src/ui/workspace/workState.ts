/**
 * 새로고침·브라우저 재접속 뒤 마지막 작업 위치를 되살리는 화면 상태(역별).
 * 초안 데이터가 아니라 화면 위치만 담으며, IndexedDB 초안 저장과 별개로 localStorage에 둡니다.
 * 읽은 값은 화면에서 현재 초안에 실제로 있는 ID일 때만 씁니다(없는 층·메뉴·구간은 무시). 데이터는 바꾸지 않습니다.
 */
export interface WorkState {
  panel: string;
  floorId: string | null;
  menu: { group: string; id: string } | null;
  route: { nodeId: string | null; edgeId: string | null } | null;
}

const KEY = 'korail-station-cms:work-state';
const MAX_STATIONS = 20;

const text = (v: unknown, max = 128): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const optionalText = (v: unknown): v is string | null => v === null || text(v);

function parse(value: unknown): WorkState | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!text(v.panel, 32) || !optionalText(v.floorId)) return null;
  const menu = v.menu as Record<string, unknown> | null | undefined;
  const route = v.route as Record<string, unknown> | null | undefined;
  return {
    panel: v.panel,
    floorId: v.floorId,
    menu: menu && text(menu.group, 32) && text(menu.id) ? { group: menu.group, id: menu.id } : null,
    route: route && optionalText(route.nodeId) && optionalText(route.edgeId) ? { nodeId: route.nodeId, edgeId: route.edgeId } : null,
  };
}

function readAll(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(KEY);
    const all = raw ? JSON.parse(raw) as unknown : null;
    return typeof all === 'object' && all !== null && !Array.isArray(all) ? all as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function readWorkState(stationId: string): WorkState | null {
  return Object.hasOwn(readAll(), stationId) ? parse(readAll()[stationId]) : null;
}

export function writeWorkState(stationId: string, state: WorkState): void {
  const all = readAll();
  delete all[stationId];
  const kept = Object.keys(all).slice(-(MAX_STATIONS - 1));
  const next: Record<string, unknown> = {};
  for (const id of kept) next[id] = all[id];
  next[stationId] = state;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* 위치 기록 실패는 초안 저장과 별개입니다. */ }
}
