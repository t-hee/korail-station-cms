import { useState, type ReactNode } from 'react';
import type { DirectedEdge, LocalizedText } from '../../contract';
import { LocalizedInput } from './LocalizedInput';

export function PhotoPanel(props: {
  edge: DirectedEdge;
  photoUrl: string | null;
  onPick?: (file: File) => void;
  picker?: ReactNode;
  onRemove: () => void;
  onAlt: (alt: LocalizedText) => void;
  onArrow: (arrow: { x: number; y: number; rotation: number } | null) => void;
}) {
  const { edge, photoUrl, onPick, onRemove, onAlt, onArrow } = props;
  const photo = edge.guide.photo;
  const arrow = edge.guide.arrow;
  const [placing, setPlacing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  return (
    <section className="stack photo-panel" aria-label="구간 사진">
      <h3>현장 사진</h3>
      {photo ? (
        <>
          <div
            className={placing ? 'photo-frame placing' : 'photo-frame'}
            onClick={(e) => {
              if (!placing) return;
              const r = e.currentTarget.getBoundingClientRect();
              onArrow({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, rotation: arrow?.rotation ?? 0 });
              setPlacing(false);
            }}
          >
            {photoUrl && <img src={photoUrl} alt={photo.alt.ko} onError={() => setLoadFailed(true)} onLoad={() => setLoadFailed(false)} />}
            {/* 화살표는 사진이 정상 로딩된 경우에만 표시 */}
            {arrow && photoUrl && !loadFailed && arrow.photoRevision === photo.assetRevision && (
              <svg className="photo-arrow" viewBox="-20 -20 40 40" style={{ left: `${arrow.x * 100}%`, top: `${arrow.y * 100}%`, transform: `translate(-50%, -50%) rotate(${arrow.rotation}deg)` }} aria-hidden="true">
                <path d="M0 -16 L12 4 L4 4 L4 16 L-4 16 L-4 4 L-12 4 Z" fill="#f59e0b" stroke="#111827" strokeWidth="2" />
              </svg>
            )}
          </div>
          {loadFailed && <p className="problems">사진을 불러올 수 없습니다. 화살표를 표시하지 않습니다.</p>}
          <p className="muted small mono">
            {photo.assetId} · {photo.assetRevision} · 사용 승인 대기
          </p>
          <div className="row">
            <button type="button" className={placing ? '' : 'btn-secondary'} onClick={() => setPlacing((p) => !p)}>
              {placing ? '사진을 클릭해 위치 지정' : arrow ? '화살표 위치 바꾸기' : '화살표 넣기'}
            </button>
            {arrow && (
              <button type="button" className="btn-secondary" onClick={() => onArrow(null)}>
                화살표 지우기
              </button>
            )}
          </div>
          {arrow && (
            <label>
              화살표 방향 {arrow.rotation}° (위 0°, 시계 방향)
              <input type="range" min={0} max={359} step={1} defaultValue={arrow.rotation} key={arrow.rotation} onMouseUp={(e) => onArrow({ ...arrow, rotation: Number(e.currentTarget.value) })} onKeyUp={(e) => onArrow({ ...arrow, rotation: Number(e.currentTarget.value) })} />
            </label>
          )}
          {/* alt는 안내 문구를 고치면 자동으로 바뀔 수 있어, 바깥 값이 바뀌면 입력칸을 다시 그려 오래된 값을 저장하지 않게 합니다. */}
          <LocalizedInput key={`alt-${photo.assetId}-${photo.alt.ko}-${photo.alt.en}`} label="사진 설명(대체텍스트)" value={photo.alt} onCommit={onAlt} />
        </>
      ) : (
        <p className="badge">사진 없음 · 선택 항목</p>
      )}
      <div className="row">
        {props.picker ?? <label className="file-btn">
          {photo ? '사진 교체' : '사진 선택'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onPick?.(f);
              e.target.value = '';
            }}
          />
        </label>}
        {photo && (
          <button type="button" className="btn-danger" onClick={onRemove}>
            사진 빼기
          </button>
        )}
      </div>
      <p className="muted small">임시 사진도 넣을 수 있습니다. 사진을 바꾸면 이 구간 안내는 다시 확인 필요 상태가 되고, 같은 구도라고 확인하지 않으면 화살표는 지워집니다. 사람 얼굴이 나온 사진은 피해 주세요.</p>
    </section>
  );
}
