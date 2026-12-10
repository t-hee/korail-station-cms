import { useRef, useState, type FormEvent } from 'react';
import type { DraftEnvelope } from '../contract';
import type { StationWorkspace } from '../domain/editor/state';
import { reviewPilotScope } from '../domain/editor/pilotScope';
import { reviewRows } from '../domain/editor/reviews';
import { browserDecode } from '../exchange/rasterFile';
import { importStationZip } from '../exchange/stationZip';
import { sha256Hex } from '../lib/sha256';
import { downloadBytes } from '../ui/workspace/download';
import { createStationCloudClient, type CloudReview, type ReleaseStatus } from './client';

type Client = ReturnType<typeof createStationCloudClient>;
type ProofKind = 'media-review' | 'control-review';
type Loaded = { revision: string; draft: DraftEnvelope; workspace: StationWorkspace; sha256: string };
type Summary = ReleaseStatus & { draftRevision: string | null };

const field = (form: FormData, name: string) => String(form.get(name) ?? '');
function submitted(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}

function labelError(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  if (message === 'cloud-timeout') return '클라우드 요청 시간이 초과되었습니다. 저장 여부와 현재 서버 revision을 다시 확인하세요.';
  if (message === 'cloud-http-409') return 'revision 또는 검증 상태가 바뀌었습니다. 서버 상태를 다시 확인하세요.';
  if (message === 'cloud-http-401' || message === 'cloud-http-403') return 'Access 로그인, 역사 권한 및 게시자 권한을 확인하세요.';
  if (message === 'control-reconfirmation-required') return '통행 확인을 갱신하려면 전체 구간을 현장에서 다시 확인하세요.';
  if (message === 'cloud-http-422') return '검증 입력이나 보관 자료를 서버가 거부했습니다. 근거 코드, 시각과 통행 확인 범위를 확인하세요.';
  return '클라우드 작업을 완료하지 못했습니다. 저장된 작업과 공개 버전은 서버 상태 다시 확인에서 확인하세요.';
}

function ProofState({ value, usable }: { value: CloudReview; usable?: boolean | undefined }) {
  const review = value.review;
  if (!review) return <p>등록된 확인 기록 없음</p>;
  if (review.revoked === true) return <p>확인 기록 철회됨</p>;
  return <p>{usable === false ? '서버 확인 기록 · 이 revision에 재확인 필요' : '서버 확인 기록'} · 유효 기한 {String(review.validUntil ?? '')}</p>;
}

export function ReleaseConsole({ station, origin, pilot = false }: { station: string; origin: string; pilot?: boolean }) {
  const client = () => createStationCloudClient(origin, undefined, pilot);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [revision, setRevision] = useState('');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [media, setMedia] = useState<CloudReview | null>(null);
  const [control, setControl] = useState<CloudReview | null>(null);
  const [validation, setValidation] = useState<Awaited<ReturnType<Client['validate']>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [unconfirmedPublication, setUnconfirmedPublication] = useState<string | null>(null);
  const running = useRef(false);

  async function perform(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setStatus('');
    try { await action(); }
    catch (error) { setStatus(labelError(error)); }
    finally { setBusy(false); running.current = false; }
  }

  function clearLoaded() {
    setLoaded(null);
    setValidation(null);
    setMedia(null);
    setControl(null);
  }

  async function readSummary(): Promise<Summary> {
    const connection = client();
    const [release, draft] = await Promise.all([connection.release(station), connection.current(station)]);
    return { ...release, draftRevision: draft?.revision ?? null };
  }

  async function refresh() {
    setValidation(null);
    const next = await readSummary();
    const selected = next.draftRevision ?? next.publishedRevision ?? '';
    setSummary(next);
    setRevision(selected);
    if (next.publishedRevision && next.publishedRevision === unconfirmedPublication) {
      setUnconfirmedPublication(null);
      setStatus(`공개 revision ${next.publishedRevision} 게시 완료를 서버에서 확인했습니다.`);
      return;
    }
    if (pilot && selected) await load(selected, next);
    else {
      clearLoaded();
      setStatus('서버 revision을 확인했습니다.');
    }
    setUnconfirmedPublication(null);
  }

  async function load(selected = revision, release = summary) {
    clearLoaded();
    if (!selected || !release) return;
    const connection = client();
    const zip = await connection.downloadDraft(station, selected);
    const checked = await importStationZip(zip, { parser: new DOMParser(), decode: browserDecode });
    if (!checked.ok || checked.summary.stationId !== station) throw Error('invalid-release-archive');
    if (release.canPublish) {
      const [mediaReceipt, controlReceipt] = await Promise.all([
        connection.review(station, selected, 'media-review'), connection.review(station, selected, 'control-review'),
      ]);
      setMedia(mediaReceipt);
      setControl(controlReceipt);
    }
    setLoaded({ revision: selected, draft: checked.ws.draft, workspace: checked.ws, sha256: await sha256Hex(zip) });
    if (pilot && release.canWrite) {
      const check = await connection.validate(station, selected);
      setValidation(check);
      setStatus(check.ready ? '서버 초안을 불러왔습니다. 게시 사전 검사를 통과했습니다.' : '서버 초안을 불러왔습니다. 미충족 항목을 확인하세요.');
    } else setStatus('서버 초안의 ZIP, 지도 및 사진 디코딩을 확인했습니다.');
  }

  async function saveProof(kind: ProofKind, previous: CloudReview, body: object) {
    if (!loaded) return;
    setValidation(null);
    const receipt = await client().saveReview(station, loaded.revision, kind, previous.etag, body);
    if (kind === 'media-review') setMedia(receipt);
    else setControl(receipt);
    setStatus('서버에 확인 기록을 저장했습니다.');
  }

  async function validate() {
    if (!loaded) return;
    setValidation(null);
    const checked = await client().validate(station, loaded.revision);
    setValidation(checked);
    setStatus(checked.ready ? '게시 사전 검사를 통과했습니다.' : '게시 사전 검사에 미충족 항목이 있습니다.');
  }

  async function publishApproved(approvalRef: string, rollback: boolean) {
    if (!loaded || !summary || unconfirmedPublication || loaded.revision === summary.publishedRevision) return;
    const target = loaded.revision;
    setStatus('서버에서 공개 자료를 검사하고 저장하는 중입니다. 최대 120초까지 걸릴 수 있습니다.');
    try {
      const result = await client().publish(station, target, summary.publishedRevision, approvalRef, rollback);
      clearLoaded();
      setSummary({ ...summary, publishedRevision: result.revision,
        history: [...new Set([...summary.history, ...(summary.publishedRevision ? [summary.publishedRevision] : [])])].filter(id => id !== result.revision) });
      setStatus(`공개 revision ${result.revision} ${rollback ? '복구 완료' : '게시 완료'}`);
    } catch (error) {
      const diagnosis = error instanceof Error && error.message === 'cloud-timeout' ?
        '게시 응답 대기 시간이 초과되었습니다.' : labelError(error);
      setValidation(null);
      setUnconfirmedPublication(target);
      setStatus(`${diagnosis} 서버 revision을 조회합니다.`);
      try {
        const next = await readSummary();
        setSummary(next);
        if (next.publishedRevision === target) {
          setUnconfirmedPublication(null);
          setStatus(`공개 revision ${target} ${rollback ? '복구' : '게시'} 완료를 서버에서 확인했습니다.`);
          return;
        }
      } catch {
        setStatus(`${diagnosis} 서버 revision 조회에도 실패했습니다. ‘서버 초안과 공개 revision 확인’을 다시 누르세요.`);
        return;
      }
      setStatus(`${diagnosis} 요청한 revision의 게시 완료가 아직 확인되지 않았습니다. ‘서버 초안과 공개 revision 확인’을 누르세요.`);
    }
  }

  async function savePending(values: FormData) {
    if (!loaded || !summary?.canWrite || !summary.canPublish || loaded.revision !== summary.draftRevision || !validation) return;
    const keys = new Set(values.getAll('targets').map(String).filter(key => validation.reviewKeys.includes(key)));
    const time = new Date(field(values, 'checkedAt'));
    if (!Number.isFinite(time.getTime())) { setStatus('실제 현장 확인 시각을 입력하세요.'); return; }
    const result = reviewPilotScope(loaded.workspace, keys, {
      reference: field(values, 'reference'), verifiedAt: time.toISOString(), mediaApproval: field(values, 'approval'),
      mediaHashes: new Map(reviewRows(loaded.workspace).flatMap(({ key, row }) =>
        keys.has(key) && 'contentHash' in row ? [[key, row.contentHash]] : [])),
    });
    if (!result.ok) { setStatus(result.message); return; }
    const saved = await client().save(result.value, loaded.revision);
    const next = { ...summary, draftRevision: saved.revision };
    setSummary(next);
    setRevision(saved.revision);
    await load(saved.revision, next);
  }

  const rollback = Boolean(loaded && summary?.history.includes(loaded.revision));
  const options = [...new Set([summary?.draftRevision, summary?.publishedRevision, ...(summary?.history ?? [])].filter(Boolean))];

  return <section className="stack" aria-label={pilot ? 'DJN 시험 게시' : '실제 역사 게시'}>
    <h2>{pilot ? 'DJN 시험 검증·게시' : '실제 역사 검증·게시'}</h2>
    <button type="button" disabled={busy} onClick={() => void perform(refresh)}>서버 초안과 공개 revision 확인</button>
    <p role="status">{status}</p>
    {summary && <>
      <p>클라우드 초안 <code>{summary.draftRevision ?? '없음'}</code></p>
      <p>현재 공개 revision <code>{summary.publishedRevision ?? '없음'}</code></p>
      {summary.pilotUntil && <p>시험 종료(UTC) <code>{summary.pilotUntil}</code></p>}
      <p>{summary.publicationEnabled ? '게시 환경 활성' : '게시 환경 비활성'}</p>
      <label>검토할 서버 revision<select disabled={busy} value={revision} onChange={e => { setRevision(e.target.value); clearLoaded(); }}>
        <option value="">선택</option>
        {options.map(id => <option key={id} value={id ?? ''}>{id}</option>)}
      </select></label>
      <button type="button" disabled={!revision || busy} onClick={() => void perform(() => load())}>서버 ZIP 검사 및 불러오기</button>
    </>}
    {loaded && summary && <>
      <p>검토 revision <code>{loaded.revision}</code></p>
      <p>ZIP SHA-256 <code>{loaded.sha256}</code></p>
      <button type="button" disabled={busy} onClick={() => {
        const { draft } = loaded;
        const publicRevision = summary.publishedRevision;
        const data = { stationId: station, draftRevision: draft.revision, serverDraftRevision: loaded.revision, zipSha256: loaded.sha256,
          publishedRevision: publicRevision,
          publicCurrentUrl: `${origin}/api/stations/${station}/${pilot ? 'pilot/' : ''}current`,
          qrLocations: draft.data.qrLocations.map(({ id, nodeId }) => ({ id, nodeId })),
          destinations: draft.data.destinations.map(({ id, nodeId }) => ({ id, nodeId })),
        };
        downloadBytes(new TextEncoder().encode(JSON.stringify(data, null, 2)), `${station}-handoff.json`, 'application/json');
      }}>모바일 검증 인계 JSON 내려받기</button>

      {summary.canPublish && summary.canWrite && media && control && <>
        <details>
          <summary>미디어 공개 확인{pilot && validation?.mediaReady ? ' · 기존 유효 기록 적용' : ''}</summary>
          <ProofState value={media} usable={pilot ? validation?.mediaReady : undefined} />
          <form className="stack" key={`revision-form:${loaded.revision}`} onSubmit={event => {
            const f = submitted(event);
            void perform(() => saveProof('media-review', media, {
              authorityRef: field(f, 'authority'), approvalRef: field(f, 'approval'), validFrom: field(f, 'from'), validUntil: field(f, 'until'),
              browserDecoded: f.get('decoded') === 'on', publicContentReviewed: f.get('reviewed') === 'on',
            }));
          }}>
            <label>승인 주체 기록 코드<input name="authority" required maxLength={96} /></label>
            <label>공개 사용 승인 코드<input name="approval" required maxLength={96} /></label>
            <label>승인 시작 (UTC, 예시 형식 YYYY-MM-DDTHH:mm:ss.sssZ)<input name="from" required /></label>
            <label>승인 만료 (UTC)<input name="until" required /></label>
            <label className="check"><input type="checkbox" name="decoded" required />해당 ZIP의 지도와 사진 검사를 완료했습니다.</label>
            <label className="check"><input type="checkbox" name="reviewed" required />자료별 공개 범위와 개인정보 노출 여부를 확인했습니다.</label>
            <button type="submit" disabled={busy}>미디어 확인 기록 저장</button>
          </form>
          <Revoke disabled={busy || !media.etag} label="공개 사용 확인 철회" save={evidenceRef => void perform(() =>
            saveProof('media-review', media, { revoke: true, evidenceRef }))} />
        </details>
        <details>
          <summary>현장 통행 확인{pilot && validation?.controlReady ? ' · 기존 유효 기록 적용' : ''}</summary>
          <ProofState value={control} usable={pilot ? validation?.controlReady : undefined} />
          <ControlForm key={`${loaded.revision}:${control.etag}`} loaded={loaded} control={control} pilot={pilot} busy={busy}
            save={values => void perform(() => saveProof('control-review', control, values))} />
          <Revoke disabled={busy || !control.etag} label="통행 확인 철회" save={evidenceRef => void perform(() =>
            saveProof('control-review', control, { revoke: true, evidenceRef }))} />
        </details>
      </>}
      <button type="button" disabled={busy || !summary.canWrite} onClick={() => void perform(validate)}>게시 사전 검사</button>
      {validation && <section className="stack" aria-label="게시 사전 검사 결과">
        <p>미디어 확인 {validation.mediaReady ? '유효' : '미충족'} · 통행 확인 {validation.controlReady ? '유효' : '미충족'}</p>
        {pilot && <p>모든 출발·목적지 조합 {validation.pathsReady ? '연결 확인' : '미확인'} · 사진 픽셀 한도 {validation.pixelReady ? '충족' : '초과'} · 전송 한도 {validation.bytesReady ? '충족' : '초과'}</p>}
        {validation.issues.length > 0 && <ul>{validation.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
      </section>}
      {pilot && validation && summary.canPublish && summary.canWrite && loaded.revision === summary.draftRevision &&
        <PendingReviews key={`pending:${loaded.revision}`} workspace={loaded.workspace} keys={validation.reviewKeys} busy={busy}
          save={values => void perform(() => savePending(values))} />}
      {summary.canPublish && summary.canWrite && summary.publicationEnabled && loaded.revision !== summary.publishedRevision &&
        (rollback || loaded.revision === summary.draftRevision) && <form className="stack" key={`publish:${loaded.revision}`} onSubmit={event => {
          const f = submitted(event);
          if (!validation?.ready || unconfirmedPublication || f.get('confirmed') !== 'on') return;
          void perform(() => publishApproved(field(f, 'approval'), rollback));
        }}>
          <label>게시 승인 근거 코드<input name="approval" required maxLength={96} /></label>
          <label className="check"><input type="checkbox" name="confirmed" required />{pilot ? '선택한 revision의 기간 제한 시험 공개를 승인합니다.' : '선택한 revision의 운영 공개를 승인합니다.'}</label>
          <button type="submit" disabled={busy || !validation?.ready || Boolean(unconfirmedPublication)}>{rollback ? '선택한 공개 버전 복구' : '선택한 revision 게시'}</button>
        </form>}
    </>}
  </section>;
}

function PendingReviews({ workspace, keys, busy, save }: {
  workspace: StationWorkspace; keys: readonly string[]; busy: boolean; save: (values: FormData) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const rows = reviewRows(workspace).filter(({ key, row }) => keys.includes(key) &&
    (row.verification.status !== 'verified' || row.developmentOnly ||
      ('usageApproval' in row && row.usageApproval.status !== 'approved')));
  if (!rows.length) return null;
  return <details>
    <summary>다시 확인할 항목 ({rows.length})</summary>
    <form className="stack" onSubmit={event => save(submitted(event))}>
      <button type="button" onClick={() => setSelected(rows.map(row => row.key))}>재확인 대상 모두 선택</button>
      {rows.map(({ key, label, row }) => <label className="check" key={key}>
        <input type="checkbox" name="targets" value={key} checked={selected.includes(key)} disabled={busy}
          onChange={e => setSelected(e.target.checked ? [...selected, key] : selected.filter(id => id !== key))} />
        {label} · {row.revision}{'contentHash' in row && ` · SHA-256 ${row.contentHash}`}
      </label>)}
      <label>현장 확인 근거 코드<input name="reference" required /></label>
      <label>실제 확인 시각(이 기기의 시간대)<input name="checkedAt" type="datetime-local" required /></label>
      <label>선택한 새 미디어의 사용 승인 코드<input name="approval" /></label>
      <p>기록이 바뀌면 새 초안 revision으로 저장합니다. 기존 미디어·통행 확인이 새 revision을 보장하는지 다시 확인해야 합니다.</p>
      <button type="submit" disabled={busy || !selected.length}>선택한 항목에 증빙을 적용하고 시험 초안 저장</button>
    </form>
  </details>;
}

function ControlForm({ loaded, control, pilot, busy, save }: {
  loaded: Loaded; control: CloudReview; pilot: boolean; busy: boolean; save: (values: object) => void;
}) {
  const edges = loaded.draft.data.edges;
  const review = control.review;
  const closed = review?.closedEdgeIds;
  const previous = pilot && review?.revision === loaded.revision && review.revoked !== true &&
    review.edgeCount === edges.length && Array.isArray(closed) && closed.every(id => edges.some(edge => edge.id === id)) ? review : null;
  const recorded = new Set(previous && Array.isArray(closed) ? closed : []);
  const string = (value: unknown) => typeof value === 'string' ? value : '';
  return <form className="stack" onSubmit={event => {
    const values = submitted(event);
    save({ evidenceRef: field(values, 'reference'), observedAt: field(values, 'observed'), validUntil: field(values, 'until'),
      edges: edges.map(edge => ({ id: edge.id, status: field(values, edge.id) })),
      ...(pilot && { reconfirmedAll: values.get('reconfirmed') === 'on' }),
    });
  }}>
    {previous && <p>기존 상태를 불러왔습니다. 변경된 구간만 수정하세요. 만료 또는 기간 연장 시에는 전 구간을 현장에서 다시 확인하세요.</p>}
    <label>현장 통행 확인 근거 코드<input name="reference" required maxLength={96} defaultValue={string(previous?.evidenceRef)} /></label>
    <label>실제 확인 일시 (UTC, 예시 형식 YYYY-MM-DDTHH:mm:ss.sssZ)<input name="observed" required defaultValue={string(previous?.observedAt)} /></label>
    <label>통행 확인 만료 (UTC)<input name="until" required defaultValue={string(previous?.validUntil)} /></label>
    {previous && <label className="check">
      <input type="checkbox" name="reconfirmed" />새 유효기간에 대해 모든 방향 구간을 현장에서 다시 확인했습니다.
    </label>}
    {edges.map(edge => <label key={edge.id}>{edge.id} · {edge.fromNodeId} → {edge.toNodeId}
      <select name={edge.id} defaultValue={previous ? (recorded.has(edge.id) ? 'closed' : 'open') : ''} required>
        <option value="">현장을 확인한 후 선택</option>
        <option value="open">확인된 통행 가능</option>
        <option value="closed">통행 차단</option>
      </select>
    </label>)}
    <button type="submit" disabled={busy}>통행 확인 기록 저장</button>
  </form>;
}

function Revoke({ label, disabled, save }: { label: string; disabled: boolean; save: (reference: string) => void }) {
  return <form className="stack" onSubmit={e => {
    const f = submitted(e);
    if (window.confirm(`${label} 후 현재 공개 이용이 중지될 수 있습니다. 계속할까요?`)) save(field(f, 'reference'));
  }}>
    <label>철회 근거 코드<input name="reference" required maxLength={96} /></label>
    <button className="btn-secondary" type="submit" disabled={disabled}>{label}</button>
  </form>;
}
