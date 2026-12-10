import { useState, type ReactNode } from 'react';
import type { StationWorkspace } from '../domain/editor/state';
import { pilotScope, reviewPilotScope } from '../domain/editor/pilotScope';
import { reviewRows } from '../domain/editor/reviews';

export function PilotWorkspace({ workspace, renderCloud }: {
  workspace: StationWorkspace;
  renderCloud: (candidate: StationWorkspace) => ReactNode;
}) {
  const data = workspace.draft.data;
  const [qrIds, setQrIds] = useState<string[]>([]);
  const [destinationIds, setDestinationIds] = useState<string[]>([]);
  const [edgeIds, setEdgeIds] = useState<string[]>([]);
  const [candidate, setCandidate] = useState<StationWorkspace | null>(null);
  const [origin, setOrigin] = useState<StationWorkspace | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [reference, setReference] = useState('');
  const [checkedAt, setCheckedAt] = useState('');
  const [approval, setApproval] = useState('');
  const [message, setMessage] = useState('');
  const current = origin === workspace ? candidate : null;
  const needsReview = current ? reviewRows(current).filter(({ row }) =>
    row.developmentOnly || row.verification.status !== 'verified' ||
    ('usageApproval' in row && row.usageApproval.status !== 'approved')) : [];
  const chosen = <T extends string>(value: T[], id: T) => value.includes(id) ? value.filter(item => item !== id) : [...value, id];
  const prepare = () => {
    const result = pilotScope(workspace, { qrIds, destinationIds, edgeIds });
    setSelected([]);
    setReference(''); setCheckedAt(''); setApproval('');
    if (!result.ok) { setCandidate(null); setMessage(result.message); return; }
    setOrigin(workspace);
    setCandidate(result.value);
    setMessage('별도 시험 사본을 준비했습니다. 공개 코드가 없는 척도와 거리는 시험 사본에서 해제했습니다. 걸어서 확인한 대상과 신규 사진만 선택하세요.');
  };
  const review = () => {
    if (!current) return;
    const time = new Date(checkedAt);
    if (!Number.isFinite(time.getTime())) { setMessage('실제 현장 확인 시각을 입력하세요.'); return; }
    const result = reviewPilotScope(current, new Set(selected), {
      reference, verifiedAt: time.toISOString(), mediaApproval: approval,
      mediaHashes: new Map(needsReview.flatMap(({ key, row }) => 'contentHash' in row && selected.includes(key) ? [[key, row.contentHash]] : [])),
    });
    if (!result.ok) { setMessage(result.message); return; }
    setCandidate(result.value);
    setSelected([]);
    setMessage('선택한 항목에 확인 기록을 적용했습니다. 시험 초안을 저장한 뒤 게시 사전 검사를 실행하세요.');
  };
  const pixels = current?.draft.data.assets.reduce((sum, asset) => sum + (asset.kind === 'floorMap' ? 0 : (asset.width ?? 0) * (asset.height ?? 0)), 0);
  return <details>
    <summary>DJN 현장 시험용 사본 만들기</summary>
    <section className="stack" aria-label="현장 시험 범위">
      <p>이 작업본에는 이용객 테스트에서 직접 확인한 QR, 목적지와 방향 구간만 넣습니다. 전체 편집 작업은 이 브라우저에 그대로 있습니다.</p>
      <details><summary>실제 부착·스캔을 확인한 활성 QR ({qrIds.length})</summary>
        {data.qrLocations.filter(qr => qr.status === 'active').map(qr =>
          <label className="check" key={qr.id}><input type="checkbox" checked={qrIds.includes(qr.id)} onChange={() => setQrIds(chosen(qrIds, qr.id))} />{qr.id} · {qr.nodeId} · {qr.label.ko}</label>)}
      </details>
      <details><summary>실제 도착 지점을 확인한 목적지 ({destinationIds.length})</summary>
        {data.destinations.map(d => <label className="check" key={d.id}><input type="checkbox" checked={destinationIds.includes(d.id)}
          onChange={() => setDestinationIds(chosen(destinationIds, d.id))} />{d.id} · {d.name.ko}</label>)}
      </details>
      <details><summary>현장에서 실제 걸은 방향 구간 ({edgeIds.length})</summary>
        {data.edges.filter(e => e.status === 'open').map(e => <label className="check" key={e.id}>
          <input type="checkbox" checked={edgeIds.includes(e.id)} onChange={() => setEdgeIds(chosen(edgeIds, e.id))} />
          {e.id} · {e.fromNodeId} → {e.toNodeId} · {e.guide.title.ko}
        </label>)}
      </details>
      <button type="button" onClick={prepare}>선택 범위의 시험 사본 준비</button>
      <p role="status">{candidate && !current ? '전체 초안이 바뀌었습니다. 범위를 다시 준비하세요.' : message}</p>
      {current && <section className="stack" aria-label="시험 사본 검증">
        <p>사진 픽셀 {pixels?.toLocaleString()} / 64,000,000 · 확인할 대상 {needsReview.length}건</p>
        {needsReview.length > 0 && <details>
          <summary>현장 확인·사진 승인 일괄 기록</summary>
          <button type="button" onClick={() => setSelected(needsReview.map(({ key }) => key))}>재확인 대상 모두 선택</button>
          {needsReview.map(({ key, label, row }) => <label className="check" key={key}>
            <input type="checkbox" checked={selected.includes(key)} onChange={() => setSelected(chosen(selected, key))} />
            {label} · {row.revision}{'contentHash' in row && ` · SHA-256 ${row.contentHash}`}
          </label>)}
          <label>실제 동선 확인 근거 코드<input value={reference} onChange={e => setReference(e.target.value)} /></label>
          <label>실제 확인 시각(이 기기의 시간대)<input type="datetime-local" value={checkedAt} onChange={e => setCheckedAt(e.target.value)} /></label>
          <label>선택한 새 미디어의 사용 승인 코드<input value={approval} onChange={e => setApproval(e.target.value)} /></label>
          <button type="button" disabled={!selected.length} onClick={review}>확인한 항목에만 증빙 적용</button>
        </details>}
        {needsReview.length === 0 && pixels !== undefined && pixels <= 64_000_000 && renderCloud(current)}
      </section>}
    </section>
  </details>;
}
