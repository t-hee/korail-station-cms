import type { DirectedEdge, EdgeKind, LocalizedText, Point } from '../../contract';
import { LocalizedInput } from './LocalizedInput';
import { legacyGuideText } from '../../domain/guideStatus';

export const EDGE_KIND_LABELS: Record<EdgeKind, string> = {
  walkway: '보행로',
  stairs: '계단',
  escalator: '에스컬레이터',
  elevator: '엘리베이터',
  ramp: '경사로',
  door: '출입문',
  other: '기타',
};

const STATUS_LABELS: Record<DirectedEdge['status'], string> = { open: '통행 가능', closed: '폐쇄', unknown: '확인 필요' };

export function EdgeEditor(props: {
  edge: DirectedEdge;
  nodeName: (id: string) => string;
  canEdit: boolean;
  onPatch: (p: { kind?: EdgeKind; stepFree?: boolean | null; status?: DirectedEdge['status'] }) => void;
  onGuide: (p: { title?: LocalizedText; instruction?: LocalizedText; landmark?: LocalizedText | null; requiredPhoto?: string }) => void;
  onMidpoints: (mids: Point[]) => void;
  onSelectEdge: (id: string) => void;
  onCreateReverse: () => void;
  onDelete: () => void;
  missing?: string[];
  photoPanel?: React.ReactNode;
}) {
  const { edge, nodeName, canEdit, onPatch, onGuide, onMidpoints, onSelectEdge, onCreateReverse, onDelete, missing = [], photoPanel } = props;
  const mids = edge.geometry.slice(1, -1);
  const d = edge.distanceMeters;

  const addMidpoint = () => {
    const g = edge.geometry;
    let best = 0;
    let bestLen = -1;
    for (let i = 1; i < g.length; i++) {
      const len = Math.hypot(g[i]!.x - g[i - 1]!.x, g[i]!.y - g[i - 1]!.y);
      if (len > bestLen) {
        best = i;
        bestLen = len;
      }
    }
    const a = g[best - 1]!;
    const b = g[best]!;
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const next = [...mids];
    next.splice(best - 1, 0, m);
    onMidpoints(next);
  };

  return (
    <div className="stack" aria-label="구간 편집">
      <h2>구간 {edge.id}</h2>
      <p>
        {nodeName(edge.fromNodeId)} → {nodeName(edge.toNodeId)}
      </p>
      <p className="muted small">
        {edge.verification.status === 'verified' ? '검증됨' : '미검증'} · revision {edge.revision}
      </p>
      {missing.length > 0 && <p className="missing">미완성: {missing.join(', ')}</p>}
      <fieldset disabled={!canEdit} className="stack plain">
        <label>
          종류
          <select value={edge.kind} onChange={(e) => onPatch({ kind: e.target.value as EdgeKind })}>
            {(Object.keys(EDGE_KIND_LABELS) as EdgeKind[]).map((k) => (
              <option key={k} value={k}>
                {EDGE_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          단차 없음(엘베 이용 길에 사용)
          <select
            value={edge.stepFree === null ? 'null' : String(edge.stepFree)}
            onChange={(e) => onPatch({ stepFree: e.target.value === 'null' ? null : e.target.value === 'true' })}
          >
            <option value="true">예</option>
            <option value="false">아니요</option>
            <option value="null">확인 필요</option>
          </select>
        </label>
        <label>
          통행 상태
          <select value={edge.status} onChange={(e) => onPatch({ status: e.target.value as DirectedEdge['status'] })}>
            {(Object.keys(STATUS_LABELS) as DirectedEdge['status'][]).map((k) => (
              <option key={k} value={k}>
                {STATUS_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <div>
          거리:{' '}
          {d ? (
            <>
              {d.value} m <span className="muted small">({d.source === 'scaledMap' ? '축척 자동 계산' : d.source})</span>
            </>
          ) : (
            <span className="badge badge-warn">없음 · 층 축척을 등록하세요</span>
          )}
        </div>
        <div>
          반대 방향:{' '}
          {edge.reverseEdgeId ? (
            <button type="button" className="link" onClick={() => onSelectEdge(edge.reverseEdgeId!)}>
              {edge.reverseEdgeId}
            </button>
          ) : (
            <button type="button" className="btn-secondary" onClick={onCreateReverse}>
              반대 방향 구간 만들기
            </button>
          )}
        </div>
        {edge.geometry.length >= 2 && (
          <div className="row">
            <span>중간점 {mids.length}개</span>
            <button type="button" className="btn-secondary" onClick={addMidpoint}>
              + 중간점
            </button>
            <button type="button" className="btn-secondary" disabled={mids.length === 0} onClick={() => onMidpoints(mids.slice(0, -1))}>
              마지막 중간점 삭제
            </button>
          </div>
        )}
        <h3>안내</h3>
        <LocalizedInput key={`i-${edge.id}`} label="안내 문구 (방향은 직접 입력)" value={edge.guide.instruction} onCommit={(v) => onGuide({ instruction: v })} multiline />
        {legacyGuideText(edge).map((line) => <p key={line} className="muted small">{line}</p>)}
        {edge.guide.landmark && <LocalizedInput key={`l-${edge.id}`} label="랜드마크 (선택)" value={edge.guide.landmark} onCommit={(v) => onGuide({ landmark: v.ko === '' && v.en === '' ? null : v })} />}
        {photoPanel}
        <button type="button" className="btn-danger" onClick={onDelete}>
          구간 삭제
        </button>
      </fieldset>
    </div>
  );
}
