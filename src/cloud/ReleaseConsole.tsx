import { useRef, useState, type FormEvent } from 'react';
import type { DraftEnvelope } from '../contract';
import type { StationWorkspace } from '../domain/editor/state';
import { browserDecode } from '../exchange/rasterFile';
import { importStationZip } from '../exchange/stationZip';
import { sha256Hex } from '../lib/sha256';
import { downloadBytes } from '../ui/workspace/download';
import { createStationCloudClient, type ChangeList, type CloudReview, type PassageSummary, type ReleaseStatus } from './client';
import { findingTarget, findingTitle, groupRecommendations, type FindingView } from './findingLabels';

type Client = ReturnType<typeof createStationCloudClient>;
type Loaded = { revision: string; draft: DraftEnvelope; workspace: StationWorkspace; sha256: string };
type Summary = ReleaseStatus & { draftRevision: string | null };
type PendingPublication = { revision: string; pilotUntil?: string | undefined };
function matchesPublication(summary: Summary, pending: PendingPublication | null) {
  return pending !== null && summary.publishedRevision === pending.revision && summary.publishedActive !== false &&
    (!pending.pilotUntil || (summary.publishedPilotUntil !== undefined && summary.publishedPilotUntil === pending.pilotUntil));
}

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
  if (message === 'pilot-revision-closed') return '시범 운영에는 새 revision을 게시하지 않습니다. 이미 게시한 시범 revision의 기간 갱신·종료만 할 수 있고, 새 자료는 정규 게시로 올리세요.';
  if (message === 'cloud-http-422') return '서버가 입력이나 보관 자료를 거부했습니다. 게시 사전 검사 결과와 통행 상태를 확인하세요.';
  return '클라우드 작업을 완료하지 못했습니다. 저장된 작업과 공개 버전은 서버 상태 다시 확인에서 확인하세요.';
}

export function ReleaseConsole({ station, origin, pilot = false }: { station: string; origin: string; pilot?: boolean }) {
  const client = () => createStationCloudClient(origin, undefined, pilot);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [revision, setRevision] = useState('');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [control, setControl] = useState<CloudReview | null>(null);
  const [validation, setValidation] = useState<Awaited<ReturnType<Client['validate']>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [unconfirmedPublication, setUnconfirmedPublication] = useState<PendingPublication | null>(null);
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
    if (matchesPublication(next, unconfirmedPublication)) {
      setUnconfirmedPublication(null);
      setStatus(`공개 revision ${next.publishedRevision} 게시 완료를 서버에서 확인했습니다.`);
      return;
    }
    // 5-I: 정규·시범 모두 서버 초안을 바로 불러와 자동으로 게시 사전 검사를 합니다(별도 단계 없음).
    if (selected) await load(selected, next);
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
    if (release.canPublish) setControl(await connection.review(station, selected, 'passage'));
    setLoaded({ revision: selected, draft: checked.ws.draft, workspace: checked.ws, sha256: await sha256Hex(zip) });
    if (release.canWrite) {
      const check = await connection.validate(station, selected);
      setValidation(check);
      setStatus(check.ready ? '서버 초안을 불러왔습니다. 게시 사전 검사를 통과했습니다.' : '서버 초안을 불러왔습니다. 미충족 항목을 확인하세요.');
    } else setStatus('서버 초안의 ZIP, 지도 및 사진 디코딩을 확인했습니다.');
  }

  async function savePassage(previous: CloudReview, body: object) {
    if (!loaded) return;
    setValidation(null);
    const receipt = await client().saveReview(station, loaded.revision, 'passage', previous.etag, body);
    setControl(receipt);
    setStatus('통행 상태를 저장했습니다.');
  }

  async function validate() {
    if (!loaded) return;
    setValidation(null);
    const checked = await client().validate(station, loaded.revision);
    setValidation(checked);
    setStatus(checked.ready ? '게시 사전 검사를 통과했습니다.' : '게시 사전 검사에 미충족 항목이 있습니다.');
  }

  async function publishApproved(rollback: boolean, selectedUntil?: string) {
    if (!loaded || !summary?.canWrite || !summary.canPublish || !summary.publicationEnabled || !validation?.ready ||
      unconfirmedPublication || (loaded.revision === summary.publishedRevision && !canRenew)) return;
    const target = loaded.revision;
    const renewalUntil = pilot ? selectedUntil : undefined;
    const pending = { revision: target, pilotUntil: renewalUntil };
    setStatus('서버에서 공개 자료를 검사하고 저장하는 중입니다. 최대 120초까지 걸릴 수 있습니다.');
    try {
      const confirmation = validation.confirmationVersion
        ? { version: validation.confirmationVersion, media: validation.mediaToConfirm.map(item => item.key) } : null;
      const result = await client().publish(station, target, summary.publishedRevision, pilot && !validation.mediaToConfirm.length ? null : confirmation,
        rollback, renewalUntil, summary.publishedPilotUntil);
      clearLoaded();
      setSummary({ ...summary, publishedRevision: result.revision, publishedActive: true,
        ...(renewalUntil ? { publishedPilotUntil: renewalUntil, pilotWindowActive: true } : {}),
        history: [...new Set([...summary.history, ...(summary.publishedRevision ? [summary.publishedRevision] : [])])].filter(id => id !== result.revision) });
      setStatus(`공개 revision ${result.revision} ${rollback ? '복구 완료' : '게시 완료'}`);
    } catch (error) {
      // 서버가 게시 전에 거부한 경우(상태 변경·확인할 사진 변경)는 게시되지 않았으므로 바로 다시 검사해 바뀐 내용을 보여 줍니다.
      if (error instanceof Error && (error.message === 'publication-not-ready' || error.message === 'confirmation-outdated')) {
        setValidation(null);
        const checked = await client().validate(station, target).catch(() => null);
        setValidation(checked);
        setStatus(error.message === 'confirmation-outdated'
          ? '확인할 사진 목록이 바뀌었습니다. 다시 확인한 뒤 게시하세요.'
          : '게시 직전에 서버 상태가 바뀌어 게시하지 않았습니다. 다시 검사한 결과를 확인하세요.');
        return;
      }
      const diagnosis = error instanceof Error && error.message === 'cloud-timeout' ?
        '게시 응답 대기 시간이 초과되었습니다.' : labelError(error);
      setValidation(null);
      setUnconfirmedPublication(pending);
      setStatus(`${diagnosis} 서버 revision을 조회합니다.`);
      try {
        const next = await readSummary();
        setSummary(next);
        if (matchesPublication(next, pending)) {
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

  const renewTarget = loaded?.revision ?? revision;
  const canRenew = Boolean(renewTarget && summary && renewTarget === summary.publishedRevision && (pilot || summary.publishedActive === false));
  const pilotBlock = !summary?.canPublish ? '현재 계정에 DJN 시험 게시 권한이 없습니다. 게시 권한이 있는 계정으로 로그인해 주세요.'
    : !summary.canWrite ? '현재 계정에 DJN 서버 쓰기 권한이 없습니다.'
    : !summary.publicationEnabled ? '운영 CMS의 DJN 시험 게시 스위치가 꺼져 있습니다.'
    : !summary.draftRevision || revision !== summary.draftRevision ? '현재 서버 시험 초안 revision을 선택해 주세요.'
    : unconfirmedPublication ? '이전 요청의 게시 여부를 서버에서 다시 확인해 주세요.'
    : loaded?.revision !== revision ? '선택한 서버 시험 초안을 먼저 확인해 주세요.'
    : !validation?.ready ? '게시 사전 검사를 통과하면 갱신할 수 있습니다.' : null;
  const rollback = Boolean(loaded && summary?.history.includes(loaded.revision));
  const options = [...new Set([summary?.draftRevision, summary?.publishedRevision, ...(summary?.history ?? [])].filter(Boolean))];

  return <section className="stack" aria-label={pilot ? 'DJN 시험 게시' : '실제 역사 게시'}>
    <h2>{pilot ? 'DJN 시험 검증·게시' : '실제 역사 검증·게시'}</h2>
    <button type="button" disabled={busy} onClick={() => void perform(refresh)}>서버 초안과 공개 revision 확인</button>
    <p role="status">{status}</p>
    {summary && <>
      <p>클라우드 초안 <code>{summary.draftRevision ?? '없음'}</code></p>
      <p>현재 공개 revision <code>{summary.publishedRevision ?? '없음'}</code> · {publicationState(summary, pilot)}</p>
      {pilot && <>
        <p>시험 운영 설정 종료(UTC) <code>{summary.pilotUntil ?? '만료 또는 미설정'}</code></p>
        <p>기존 공개 승인 종료(UTC) <code>{summary.publishedPilotUntil ?? '없음'}</code></p>
        {summary.publishedRevision && summary.pilotWindowActive === false && <p>시험 공개 기간이 종료됐습니다.</p>}
      </>}
      <p>{summary.publicationEnabled ? '게시 환경 활성' : '게시 환경 비활성'}</p>
      {summary.canWrite && summary.canPublish && summary.publishedActive && summary.publishedRevision &&
        <button type="button" disabled={busy} onClick={() => {
          const { publishedRevision, publishedPilotUntil } = summary;
          if (!publishedRevision || !window.confirm('현재 공개를 종료할까요?')) return;
          void perform(async () => {
            await client().endPublication(station, publishedRevision, publishedPilotUntil);
            await refresh();
          });
        }}>{pilot ? '시험 공개 종료' : '운영 공개 종료'}</button>}
      <label>검토할 서버 revision<select disabled={busy} value={revision} onChange={e => { setRevision(e.target.value); clearLoaded(); }}>
        <option value="">선택</option>
        {options.map(id => <option key={id} value={id ?? ''}>{id}</option>)}
      </select></label>
      <button type="button" disabled={!revision || busy} onClick={() => void perform(() => load())}>서버 ZIP 검사 및 불러오기</button>
    </>}
    {pilot && summary && <form className="stack" aria-label="DJN 시험 공개 기간" key={`pilot-publish:${revision}:${summary.pilotUntil}`}
      onSubmit={event => {
        const form = submitted(event);
        if (pilotBlock || field(form, 'confirmed') !== 'on') return;
        const entered = field(form, 'pilotUntil').trim();
        const until = new Date(entered);
        if (!Number.isFinite(until.getTime()) || until.toISOString() !== entered || until.getTime() <= Date.now()) {
          setStatus('현재보다 늦은 종료 시각을 UTC(YYYY-MM-DDTHH:mm:ss.sssZ)로 입력하세요.');
          return;
        }
        void perform(() => publishApproved(false, entered));
      }}>
      <label>시험 공개 종료 (UTC)<input name="pilotUntil" required autoCapitalize="off" autoCorrect="off" spellCheck={false}
        defaultValue={summary.pilotUntil ?? summary.publishedPilotUntil} /></label>
      <label className="check"><input type="checkbox" name="confirmed" aria-label="게시 대상 확인" required />
        선택한 revision과 종료 시각으로 시험 공개합니다.</label>
      {pilotBlock && <p id="pilot-publish-block">{pilotBlock}</p>}
      <button type="submit" disabled={busy || pilotBlock !== null} aria-describedby={pilotBlock ? 'pilot-publish-block' : undefined}>
        {canRenew ? '같은 revision으로 시험 기간 갱신' : '선택한 revision 게시'}
      </button>
    </form>}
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

      {summary.canPublish && summary.canWrite && control && <details>
        <summary>방향 구간 통행 상태</summary>
        <PassageForm key={`${loaded.revision}:${control.etag}`} loaded={loaded} control={control} busy={busy}
          save={values => void perform(() => savePassage(control, values))} />
      </details>}
      <button type="button" disabled={busy || !summary.canWrite} onClick={() => void perform(validate)}>게시 사전 검사</button>
      {validation && <section className="stack" aria-label="게시 사전 검사 결과">
        <p>{passageText(validation.passage, validation.controlReady)}</p>
        {pilot && <p>모든 출발·목적지 조합 {validation.pathsReady ? '연결 확인' : '미확인'} · 사진 픽셀 한도 {validation.pixelReady ? '충족' : '초과'} · 전송 한도 {validation.bytesReady ? '충족' : '초과'}</p>}
        <FindingList findings={validation.findings} />
      </section>}
      {!pilot && validation && <ChangeView changes={validation.changes} />}
      {!pilot && (!summary.canPublish || !summary.canWrite) && <p>게시 권한이 없어 검사 결과만 볼 수 있습니다. 게시·종료·복구는 게시 권한이 있는 관리자가 합니다.</p>}
      {!pilot && summary.canPublish && summary.canWrite && !summary.publicationEnabled && <p>게시 환경이 비활성이라 게시할 수 없습니다.</p>}
      {!pilot && summary.canPublish && summary.canWrite && summary.publicationEnabled && (loaded.revision !== summary.publishedRevision || canRenew) &&
        (rollback || loaded.revision === summary.draftRevision) && <form className="stack" key={`publish:${loaded.revision}`} onSubmit={event => {
          const form = submitted(event);
          if (!validation?.ready || unconfirmedPublication || field(form, 'confirmed') !== 'on') return;
          void perform(() => publishApproved(rollback));
        }}>
          {validation && validation.mediaToConfirm.length > 0 && <p>사용 권한 확인 기록이 없는 사진·지도 {validation.mediaToConfirm.length}장(새로 추가·변경했거나 서버 기록이 없음): {validation.mediaToConfirm.map(item => item.id).join(', ')}</p>}
          <label className="check"><input type="checkbox" name="confirmed" required />{validation && validation.mediaToConfirm.length > 0
            ? '공개해도 되는 사진만 포함했고, 선택한 revision의 운영 공개를 승인합니다.' : '선택한 revision의 운영 공개를 승인합니다.'}</label>
          <button type="submit" disabled={busy || !validation?.ready || Boolean(unconfirmedPublication)}>{rollback ? '선택한 공개 버전 복구' : canRenew ? '같은 revision 재게시' : '선택한 revision 게시'}</button>
        </form>}
    </>}
  </section>;
}

function PassageForm({ loaded, control, busy, save }: {
  loaded: Loaded; control: CloudReview; busy: boolean; save: (values: object) => void;
}) {
  const edges = loaded.draft.data.edges;
  const review = control.review;
  const previous = review?.revision === loaded.revision && review.revoked !== true && review.edgeCount === edges.length &&
    Array.isArray(review.closedEdgeIds);
  const closed = new Set(previous ? review.closedEdgeIds as unknown[] : []);
  const unknown = new Set(previous && Array.isArray(review.unknownEdgeIds) ? review.unknownEdgeIds : []);
  // 5-G: 저장된 기록이 없으면 서버의 승계 계획(이전 게시에서 이어받은 상태·첫 게시의 초안 상태)을 기본값으로 보여 줍니다.
  const proposed = !previous && control.proposal?.states ? control.proposal.states : null;
  const initial = (id: string) => previous ? closed.has(id) ? 'closed' : unknown.has(id) ? 'unknown' : 'open' : proposed?.[id] ?? 'unknown';
  return <form className="stack" onSubmit={event => {
    const values = submitted(event);
    save({ edges: edges.map(edge => ({ id: edge.id, status: field(values, edge.id) })) });
  }}>
    {previous && <p>기존 통행 상태를 불러왔습니다. 변경된 구간을 저장하면 모바일에 반영됩니다.</p>}
    {proposed && <p>{control.proposal?.source === 'inherited' ? '공개 중인 revision의 통행 상태를 이어받은 값입니다.' : '초안에서 구간마다 정한 통행 상태입니다.'} 바꿀 구간이 없으면 저장하지 않아도 게시할 때 이 상태로 기록됩니다.</p>}
    {!previous && !proposed && <p>이전 게시의 통행 기록이 없어 이어받을 수 없습니다. 구간마다 통행 상태를 정해 저장하세요.</p>}
    {edges.map(edge => <label key={edge.id}>{edge.id} · {edge.guide.instruction.ko}
      <select name={edge.id} defaultValue={initial(edge.id)}>
        <option value="open">통행 가능</option>
        <option value="closed">통행 제한 또는 폐쇄</option>
        <option value="unknown">통행 상태 확인 불가</option>
      </select>
    </label>)}
    <button type="submit" disabled={busy}>통행 상태 저장</button>
  </form>;
}

function FindingList({ findings }: { findings: readonly FindingView[] }) {
  const blockers = findings.filter(finding => finding.severity === 'blocker');
  const groups = groupRecommendations(findings);
  return <>
    {blockers.length > 0 ? <section aria-label="게시 전에 고칠 오류">
      <h3>게시 전에 고칠 오류 {blockers.length}건</h3>
      <ul>{blockers.map((finding, index) => <li key={index}>{findingTitle(finding)} <span className="muted">{findingTarget(finding)}</span></li>)}</ul>
    </section> : <p>게시를 막는 오류가 없습니다.</p>}
    {groups.length > 0 && <section aria-label="선택 항목(권장)">
      <h3>선택 항목(권장) · 게시는 막지 않습니다</h3>
      {groups.map(group => <details key={group.code}>
        <summary>{group.title} {group.items.length}건</summary>
        <ul>{group.items.map((finding, index) => <li key={index}>{findingTarget(finding)}</li>)}</ul>
      </details>)}
    </section>}
  </>;
}

function passageText(passage: PassageSummary | null, ready: boolean) {
  if (!passage) return `통행 상태 ${ready ? '사용 가능' : '확인 필요'}`;
  const counts = `폐쇄 ${passage.closedEdgeIds.length} · 확인 필요 ${passage.unknownEdgeIds.length}`;
  if (passage.source === 'own') return `통행 상태: 이 revision에 저장한 기록 (${counts})`;
  if (passage.source === 'draft-status') return `통행 상태: 첫 게시라 초안의 구간 상태를 씁니다 (${counts})`;
  if (passage.source === 'inherited') return `통행 상태: 공개 중인 revision에서 이어받음 (${counts}${passage.defaultedEdgeIds.length ? ` · 이어받지 않은 새·변경 구간 ${passage.defaultedEdgeIds.length}개` : ''})`;
  return '통행 상태: 이전 게시의 통행 기록이 없어 이어받을 수 없습니다. 아래 ‘방향 구간 통행 상태’에서 정해 저장하세요.';
}

function publicationState(summary: ReleaseStatus, pilot: boolean) {
  if (!summary.publishedRevision) return pilot ? '시험 공개 없음' : '아직 정규 게시 없음';
  if (summary.publicationEnded) return '게시 종료됨(모바일에 게시 종료로 표시)';
  if (pilot) return summary.pilotWindowActive ? '시험 공개 중' : '시험 공개 기간 종료';
  return summary.publishedActive === false ? '공개 중 아님' : '공개 중';
}

const changeKinds: Record<string, string> = {
  station: '역사', floor: '층', node: '지점', edge: '구간', destination: '목적지', qr: 'QR', menu: '메뉴', category: '분류', asset: '사진·지도',
};

/** 최종 확인용 변경사항 요약입니다. 지금 공개본(초안 기준)과 비교한 추가·변경·삭제만 보여 줍니다. */
function ChangeView({ changes }: { changes: ChangeList | null }) {
  if (!changes) return <p>지금 공개본과 비교할 수 없습니다.</p>;
  if (changes.first) return <p>첫 정규 게시입니다.</p>;
  const groups: [string, ChangeList['added']][] = [['추가', changes.added], ['변경', changes.changed], ['삭제', changes.removed]];
  const total = groups.reduce((sum, [, items]) => sum + items.length, 0);
  if (total === 0) return <p>지금 공개본과 내용이 같습니다.</p>;
  return <section aria-label="지금 공개본과 달라지는 점">
    <h3>지금 공개본과 달라지는 점 {groups.map(([label, items]) => `${label} ${items.length}`).join(' · ')}</h3>
    {groups.filter(([, items]) => items.length > 0).map(([label, items]) => <details key={label}>
      <summary>{label} {items.length}건</summary>
      <ul>{items.map(item => <li key={`${item.kind}:${item.id}`}>{changeKinds[item.kind] ?? item.kind} {item.id}</li>)}</ul>
    </details>)}
  </section>;
}
