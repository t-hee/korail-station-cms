import { useState } from 'react';
import type { Floor } from '../../contract';
import { inspectSvgFile } from '../../exchange/svgFile';
import type { FloorMapInput } from '../../domain/editor/commands';

export function FloorPanel(props: {
  floors: readonly Floor[];
  currentFloorId: string | null;
  canEdit: boolean;
  currentFloor?: Floor | null;
  showAddForm?: boolean;
  onCloseAdd?: () => void;
  onSelect: (id: string) => void;
  onAddFloor: (floorNumber: number, nameKo: string, nameEn: string, map: FloorMapInput) => string | null;
  onSetScale: (floorId: string, metersPerUnit: number | null) => string | null;
}) {
  const { floors, currentFloorId, canEdit, onSelect, onAddFloor, onSetScale } = props;
  const [adding, setAdding] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const current = props.currentFloor ?? floors.find((f) => f.id === currentFloorId) ?? null;
  const shown = props.showAddForm ?? adding;
  function closeAdd() { setAdding(false); props.onCloseAdd?.(); }

  async function submitFloor(form: HTMLFormElement) {
    const fd = new FormData(form);
    const file = fd.get('map');
    const n = Number(fd.get('floorNumber'));
    if (!(file instanceof File) || file.size === 0) return setProblems(['평면도 SVG 파일을 고르세요.']);
    if (!/\.svg$/i.test(file.name)) return setProblems(['확장자가 .svg인 파일만 가져올 수 있습니다.']);
    const r = await inspectSvgFile(file).catch(() => ({ ok: false, problems: ['평면도 파일을 읽을 수 없습니다.'] }) as const);
    if (!r.ok) return setProblems(r.problems);
    const err = onAddFloor(n, String(fd.get('nameKo') ?? ''), String(fd.get('nameEn') ?? ''), {
      bytes: new Blob([r.bytes as Uint8Array<ArrayBuffer>], { type: 'image/svg+xml' }),
      contentHash: r.contentHash,
      byteLength: r.byteLength,
      viewBox: r.root.viewBox,
      width: r.root.width,
      height: r.root.height,
    });
    if (err) return setProblems([err]);
    setProblems([]);
    closeAdd();
  }

  return (
    <section>
      <h2>층</h2>
      <ul className="floor-list">
        {floors.map((f) => (
          <li key={f.id}>
            <button type="button" className={f.id === currentFloorId ? 'floor-item active' : 'floor-item'} aria-pressed={f.id === currentFloorId} onClick={() => onSelect(f.id)}>
              <strong>{f.name.ko || f.id}</strong>
              <span className="muted">{f.id}</span>
              {!f.mapAssetId && <span className="badge badge-warn">평면도 없음</span>}
            </button>
          </li>
        ))}
      </ul>
      {canEdit && props.showAddForm === undefined && !adding && (
        <button type="button" className="btn-secondary" onClick={() => setAdding(true)}>
          + 평면도로 층 추가
        </button>
      )}
      {shown && (
        <form
          className="stack"
          aria-label="층 추가"
          onSubmit={(e) => {
            e.preventDefault();
            void submitFloor(e.currentTarget);
          }}
        >
          <label>
            층 번호
            <input name="floorNumber" type="number" min={1} step={1} defaultValue={props.showAddForm === undefined ? 3 : ''} required />
          </label>
          <label>
            이름(한국어)
            <input name="nameKo" defaultValue={props.showAddForm === undefined ? "3층" : ""} />
          </label>
          <label>
            이름(영어)
            <input name="nameEn" defaultValue={props.showAddForm === undefined ? "Floor 3" : ""} lang="en" />
          </label>
          <label>
            평면도 SVG
            <input name="map" type="file" accept=".svg,image/svg+xml" required />
          </label>
          {problems.length > 0 && (
            <ul className="problems" role="alert">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          <div className="row">
            <button type="submit">추가</button>
            <button type="button" className="btn-secondary" onClick={() => (closeAdd(), setProblems([]))}>
              취소
            </button>
          </div>
        </form>
      )}
      {current && canEdit && current.mapAssetId && <ScaleForm key={`${current.id}:${current.revision}`} floor={current} onSetScale={onSetScale} />}
    </section>
  );
}

function ScaleForm({ floor, onSetScale }: { floor: Floor; onSetScale: (floorId: string, mpu: number | null) => string | null }) {
  const [mpu, setMpu] = useState(floor.metersPerUnit === null ? '' : String(floor.metersPerUnit));
  const [error, setError] = useState<string | null>(null);
  const perMeter = Number(mpu) > 0 ? (1 / Number(mpu)).toFixed(2) : null;
  return (
    <form
      className="stack scale-form"
      aria-label="축척"
      onSubmit={(e) => {
        e.preventDefault();
        setError(onSetScale(floor.id, mpu.trim() === '' ? null : Number(mpu)));
      }}
    >
      <h3>축척 (거리 자동 계산)</h3>
      <label>
        지도 1단위 = ? m
        <input type="number" step="any" min={0} value={mpu} onChange={(e) => setMpu(e.target.value)} placeholder="예: 0.133" />
      </label>
      {perMeter && <span className="muted">1m ≈ {perMeter}단위</span>}
      {error && <p className="problems" role="alert">{error}</p>}
      <button type="submit">축척 저장</button>
      <p className="muted small">축척은 선택입니다. 축척이 없으면 거리를 계산하지 않습니다. 계산된 거리는 경로 비교용 근삿값이며 검증된 값이 아닙니다.</p>
    </form>
  );
}
