import { useState, type ReactNode } from 'react';
import type { StationWorkspace } from '../domain/editor/state';
import { pilotScope } from '../domain/editor/pilotScope';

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
  const [message, setMessage] = useState('');
  const current = origin === workspace ? candidate : null;
  const chosen = <T extends string>(value: T[], id: T) => value.includes(id) ? value.filter(item => item !== id) : [...value, id];
  const prepare = () => {
    const result = pilotScope(workspace, { qrIds, destinationIds, edgeIds });
    if (!result.ok) { setCandidate(null); setMessage(result.message); return; }
    setOrigin(workspace);
    setCandidate(result.value);
    setMessage('별도 시험 사본을 준비했습니다. 공개할 자료 범위를 확인한 뒤 서버에 저장하세요.');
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
        <p>사진 픽셀 {pixels?.toLocaleString()} / 64,000,000</p>
        {pixels !== undefined && pixels <= 64_000_000 && renderCloud(current)}
      </section>}
    </section>
  </details>;
}
