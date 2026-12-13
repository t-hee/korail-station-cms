import { useState } from 'react';
import type { PhotoOptimizationSkip } from '../../domain/editor/photos';

interface Props {
  targets: number;
  skipped: readonly PhotoOptimizationSkip[];
  busy: boolean;
  message: string | null;
  failures: readonly PhotoOptimizationSkip[];
  onOptimize: () => void;
}

/** 저장된 사진 일괄 최적화. 계산과 저장은 상위(App)가 도메인/교환 모듈로 처리합니다. */
export function PhotoOptimizePanel(p: Props) {
  const [showSkipped, setShowSkipped] = useState(false);
  const rows = [...p.failures, ...(showSkipped ? p.skipped : [])];
  return (
    <section className="stack" aria-label="사진 최적화">
      <h2>사진 최적화</h2>
      <p className="muted small">새로 올리는 사진은 방향을 적용하고 긴 변 1600px WebP로 자동으로 줄입니다. 이미 저장된 사진은 여기서 한꺼번에 줄일 수 있습니다.</p>
      <p>최적화 대상 {p.targets}장{p.skipped.length > 0 && ` · 원본 유지 ${p.skipped.length}장`}</p>
      <div className="row wrap">
        <button type="button" onClick={p.onOptimize} disabled={p.busy || p.targets === 0}>
          원본 ZIP 백업 후 사진 {p.targets}장 최적화
        </button>
        {p.skipped.length > 0 && <button type="button" className="btn-secondary" onClick={() => setShowSkipped(v => !v)}>
          {showSkipped ? '원본 유지 사유 닫기' : '원본 유지 사유 보기'}
        </button>}
      </div>
      <p className="muted small">최적화하기 전에 지금 상태를 ZIP으로 내려받아 원본을 보관합니다. 사진 ID·대체텍스트·화살표 위치는 그대로이고, 바뀐 사진은 새 revision이 됩니다.
        최적화는 사진 사용 승인이나 현장 검증을 대신하지 않습니다. 검증·승인 기록이 있는 사진은 바꾸지 않습니다.</p>
      {p.message && <p className="muted small" role="status">{p.message}</p>}
      {rows.length > 0 && <ul className="small" aria-label="원본을 유지한 사진">
        {rows.map((row, i) => <li key={`${row.assetId}-${i}`}><span className="mono">{row.assetId}</span> {row.reason}</li>)}
      </ul>}
    </section>
  );
}
