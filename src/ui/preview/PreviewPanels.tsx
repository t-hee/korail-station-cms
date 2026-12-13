import { useState } from 'react';
import type { RouteFixtureCase, StationDatasetContent } from '../../contract';
import { HELP_TEXT, PREVIEW_ENGINE_LABEL, PROFILE_LABELS, describePatch, type FixturePreview, type PreviewStep } from '../../preview/fixturePreview';
import { EDGE_KIND_LABELS } from '../panels/EdgeEditor';

const originText = (data: StationDatasetContent, c: RouteFixtureCase) =>
  c.query.origin.kind === 'qr' ? `QR ${c.query.origin.qrId}` : `지점 ${c.query.origin.nodeId} (초안 미리보기 전용)`;
const destText = (data: StationDatasetContent, c: RouteFixtureCase) => {
  const d = data.destinations.find((x) => x.id === c.query.destinationId);
  return d ? `${d.name.ko} (${d.id})` : c.query.destinationId;
};

/** 왼쪽: fixture 사례 목록 */
export function PreviewCaseList(p: { data: StationDatasetContent; cases: readonly RouteFixtureCase[]; selectedId: string | null; onSelect: (id: string) => void }) {
  return (
    <section className="stack" aria-label="미리보기 사례">
      <h2>경로 미리보기 사례 {p.cases.length}개</h2>
      <p className="muted small">계약 패키지의 합성 fixture(route-fixtures.json)입니다. CMS가 경로를 직접 찾지 않습니다.</p>
      <ul className="edge-list">
        {p.cases.map((c) => (
          <li key={c.id}>
            <button type="button" className={c.id === p.selectedId ? 'edge-item active' : 'edge-item'} onClick={() => p.onSelect(c.id)}>
              <span className="mono">{c.id}</span> · {PROFILE_LABELS[c.query.profile]}
              <span className="muted small">
                {originText(p.data, c)} → {destText(p.data, c)}
              </span>
              {c.expected.ok ? <span className="badge">성공 {c.expected.cost.value}m</span> : <span className="badge badge-warn">실패: {c.expected.code}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 오른쪽: 선택한 사례의 결과(단계 목록 또는 안전한 실패) */
export function PreviewResult(p: {
  data: StationDatasetContent;
  kase: RouteFixtureCase | null;
  result: FixturePreview | null;
  floorName: (id: string) => string;
  photoUrls: ReadonlyMap<string, string>;
  activeStep: number | null;
  onSelectStep: (s: PreviewStep) => void;
}) {
  const { kase, result } = p;
  return (
    <section className="stack" aria-label="미리보기 결과">
      <div className="preview-banner" role="note">
        <strong>{PREVIEW_ENGINE_LABEL}</strong>
        <br />
        미검증 TEST 합성 데이터 · 합성 비용 · draft-preview 전용. 운영(operational) 안내에서는 TEST·개발용 데이터가 차단됩니다.
      </div>
      {!kase || !result ? (
        <p className="muted">왼쪽에서 사례를 고르세요.</p>
      ) : (
        <>
          <h2>
            {kase.id} · {PROFILE_LABELS[kase.query.profile]}
          </h2>
          <p className="small">
            출발 {originText(p.data, kase)}
            <br />
            목적지 {destText(p.data, kase)}
          </p>
          {kase.patch && <p className="warn-text">{describePatch(kase.patch)}</p>}
          {result.kind === 'failure' && (
            <div className="preview-failure" role="alert" aria-label="안내 불가">
              <p>
                <strong>{result.message}</strong>
              </p>
              <p>{HELP_TEXT}</p>
              <p className="muted small mono">오류 코드 {result.code} · 다른 경로나 데모로 대체하지 않습니다.</p>
            </div>
          )}
          {result.kind === 'mismatch' && (
            <div className="import-problems" role="alert" aria-label="미리보기 불가">
              <p>
                <strong>현재 초안이 fixture와 맞지 않아 미리보기를 표시하지 않습니다.</strong>
              </p>
              <ul>
                {result.problems.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
          )}
          {result.kind === 'route' && (
            <>
              <p>
                <strong>총 {result.steps.length}단계 · 합성 비용 {result.cost}m</strong>
              </p>
              <ol className="preview-steps" aria-label="안내 단계">
                {result.steps.map((s) => (
                  <StepCard key={s.edge.id} step={s} active={p.activeStep === s.index} photoUrls={p.photoUrls} floorName={p.floorName} onSelect={() => p.onSelectStep(s)} />
                ))}
              </ol>
            </>
          )}
        </>
      )}
    </section>
  );
}

function StepCard(p: { step: PreviewStep; active: boolean; photoUrls: ReadonlyMap<string, string>; floorName: (id: string) => string; onSelect: () => void }) {
  const { step } = p;
  const g = step.edge.guide;
  const url = g.photo ? p.photoUrls.get(g.photo.assetId) : undefined;
  const [failed, setFailed] = useState(false);
  const arrow = g.arrow;
  return (
    <li className={p.active ? 'preview-step active' : 'preview-step'} data-step-edge-id={step.edge.id}>
      <button type="button" className="preview-step-head" onClick={p.onSelect}>
        <span className="step-no">{step.index}</span>
        <span>
          {g.title.ko || '(제목 없음)'}
          <span className="muted small">
            {' '}
            · {p.floorName(step.floorId)} · {EDGE_KIND_LABELS[step.edge.kind]} · {step.edge.distanceMeters?.value}m
          </span>
        </span>
      </button>
      {step.incomplete.length > 0 && <p className="warn-text">미완성 시안: {step.incomplete.join(', ')} 없음 (성공 단계로 보지 않음)</p>}
      {step.textOnly && <p className="small muted">사진 없음 · 글 안내 단계(선택 항목)</p>}
      {g.photo && url && (
        <div className="photo-frame">
          <img src={url} alt={g.photo.alt.ko} onError={() => setFailed(true)} onLoad={() => setFailed(false)} />
          {arrow && !failed && arrow.photoRevision === g.photo.assetRevision && (
            <svg className="photo-arrow" viewBox="-20 -20 40 40" style={{ left: `${arrow.x * 100}%`, top: `${arrow.y * 100}%`, transform: `translate(-50%, -50%) rotate(${arrow.rotation}deg)` }} aria-hidden="true">
              <path d="M0 -16 L12 4 L4 4 L4 16 L-4 16 L-4 4 L-12 4 Z" fill="#f59e0b" stroke="#111827" strokeWidth="2" />
            </svg>
          )}
        </div>
      )}
      {failed && <p className="problems">사진을 불러올 수 없습니다.</p>}
      <p className="small">{g.instruction.ko}</p>
      <p className="small muted" lang="en">
        {g.instruction.en}
      </p>
      {step.toFloorId && <p className="small">→ {p.floorName(step.toFloorId)}(으)로 이동합니다. 층 사이 연결은 지도에 한 선으로 그리지 않습니다.</p>}
    </li>
  );
}
