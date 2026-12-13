import { useEffect, useRef, useState } from 'react';
import type { StationWorkspace } from '../domain/editor/state';
import { browserDecode } from '../exchange/rasterFile';
import { importStationZip } from '../exchange/stationZip';
import { downloadBytes } from '../ui/workspace/download';
import { ReleaseConsole } from './ReleaseConsole';
import { PilotWorkspace } from './PilotWorkspace';
import { djnPilotEnabled } from './pilotUi';
import { createStationCloudClient, type SavedRevision } from './client';

const messages = {
  disabled: '클라우드 API가 설정되지 않았습니다.',
  loading: '서버 저장 상태를 확인하는 중입니다.',
  ready: '서버 상태를 확인했습니다. 클라우드 저장은 직접 실행합니다.',
  saving: '파일과 초안을 저장하는 중입니다.',
  saved: '클라우드에 저장했습니다. 아직 공개되지 않았습니다.',
  conflict: '다른 편집자가 먼저 저장했습니다. 로컬 ZIP을 보존하고 최신 서버 ZIP과 비교하세요.',
  rights: '새 사진·지도의 사용 권한 승인이 필요해 업로드를 차단했습니다. 로컬 데이터와 이전 서버 버전은 유지됩니다. 실제 자료를 합성 자료로 자동 변경하지 않습니다.',
  timeout: '클라우드 요청 시간이 초과되었습니다. 현재 서버 revision을 다시 확인하세요.',
  uploadTimeout: 'ZIP 저장 요청 시간이 초과되었습니다. 서버에 이미 저장됐을 수 있습니다. 현재 revision을 다시 확인하고 서버 ZIP과 비교한 뒤 저장 여부를 판단하세요.',
  saveInProgress: '같은 역사의 클라우드 저장이 진행 중입니다. 완료 후 현재 revision을 다시 확인하세요.',
  error: '클라우드 연결 또는 서버 응답을 확인하지 못했습니다. 로컬 데이터는 유지됩니다.',
  authentication: 'Cloudflare Access 로그인 또는 이 역사에 대한 관리자 권한을 확인하세요.',
  requesting: '게시 검사를 요청하는 중입니다.',
  blocked: '게시 필수 조건을 충족하지 못했습니다. 저장된 초안은 유지됩니다.',
  requested: '게시 권한이 있는 관리자에게 게시 검토를 요청했습니다.',
  downloading: '서버 ZIP을 내려받아 구조와 자산을 검사하는 중입니다.',
} as const;
type CloudStatus = keyof typeof messages;

function errorStatus(error: unknown): CloudStatus {
  switch (error instanceof Error ? error.message : '') {
    case 'cloud-timeout': return 'timeout';
    case 'cloud-save-in-progress': return 'saveInProgress';
    case 'cloud-http-409': return 'conflict';
    case 'media-rights-required': return 'rights';
    case 'cloud-http-401':
    case 'cloud-http-403': return 'authentication';
    default: return 'error';
  }
}

export function CloudSyncPanel({ workspace, pilot = false }: { workspace: StationWorkspace; pilot?: boolean }) {
  const release = import.meta.env.VITE_STATION_RELEASE_ENABLED === 'true';
  const origin = release ? window.location.origin : import.meta.env.VITE_STATION_API_ORIGIN as string | undefined;
  const [status, setStatus] = useState<CloudStatus>(origin ? 'loading' : 'disabled');
  const [saved, setSaved] = useState<SavedRevision | null>(null);
  const [savedWorkspace, setSavedWorkspace] = useState<StationWorkspace | null>(null);
  const [acknowledged, setAcknowledged] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<string | null>(null);
  const generation = useRef<object>({});
  const saveRunning = useRef(false);
  const station = workspace.draft.data.station.id;

  useEffect(() => {
    const request = (generation.current = {});
    if (origin) void Promise.resolve().then(() => createStationCloudClient(origin, undefined, pilot, release).current(station)).then(value => {
      if (request === generation.current) { setSaved(value); setStatus('ready'); }
    }).catch(error => { if (request === generation.current) setStatus(errorStatus(error)); });
    return () => { generation.current = {}; };
  }, [origin, station, pilot, release]);

  async function refresh() {
    if (!origin) return;
    const request = (generation.current = {});
    setStatus('loading');
    setSaved(null);
    setSavedWorkspace(null);
    setAcknowledged(null);
    setDownloaded(null);
    try {
      const value = await createStationCloudClient(origin, undefined, pilot, release).current(station);
      if (request === generation.current) { setSaved(value); setStatus('ready'); }
    } catch (error) { if (request === generation.current) setStatus(errorStatus(error)); }
  }

  async function download() {
    if (!origin || !saved) return;
    const request = (generation.current = {});
    const revision = saved.revision;
    setStatus('downloading');
    try {
      const bytes = await createStationCloudClient(origin, undefined, pilot, release).downloadDraft(station, revision);
      const inspected = await importStationZip(bytes, { parser: new DOMParser(), decode: browserDecode });
      if (!inspected.ok || inspected.summary.stationId !== station) throw Error('invalid-cloud-archive');
      if (request !== generation.current) return;
      downloadBytes(bytes, `${station}-cloud-${revision}.zip`, 'application/zip');
      setDownloaded(revision);
      setStatus('ready');
    } catch (error) { if (request === generation.current) setStatus(errorStatus(error)); }
  }

  const comparable = saved && savedWorkspace === null;
  const savable = ['ready', 'saved', 'blocked', 'requested', 'rights'].includes(status) && (!comparable || acknowledged === saved.revision);
  async function save() {
    if (!origin || !savable || saveRunning.current) return;
    saveRunning.current = true;
    const captured = workspace;
    const request = (generation.current = {});
    setStatus('saving');
    try {
      const result = await createStationCloudClient(origin, undefined, pilot, release).save(captured, saved?.revision ?? null);
      if (request !== generation.current) return;
      setSaved(result);
      setSavedWorkspace(captured);
      setStatus('saved');
    } catch (error) {
      if (request !== generation.current) return;
      const failure = errorStatus(error);
      if (failure === 'conflict' || failure === 'timeout' || failure === 'saveInProgress') {
        setSavedWorkspace(null);
        setAcknowledged(null);
        setDownloaded(null);
      }
      if (failure === 'timeout' || failure === 'saveInProgress') setSaved(null);
      setStatus(failure === 'timeout' ? 'uploadTimeout' : failure);
    } finally { saveRunning.current = false; }
  }

  async function publication() {
    if (!origin || !saved || savedWorkspace !== workspace) return;
    setStatus('requesting');
    const request = (generation.current = {});
    try {
      const result = await createStationCloudClient(origin, undefined, pilot, release).requestPublication(station, saved.revision);
      if (request === generation.current) setStatus(result.status === 'blocked' ? 'blocked' : 'requested');
    } catch (error) { if (request === generation.current) setStatus(errorStatus(error)); }
  }

  const busy = ['loading', 'saving', 'requesting', 'downloading'].includes(status);
  return <><section className="stack" aria-label={pilot ? '시험 초안 저장' : '클라우드 저장'} data-testid={pilot ? 'pilot-cloud-sync-panel' : 'cloud-sync-panel'}>
    <h2>{pilot ? 'DJN 시험 초안 클라우드 저장' : '클라우드 저장'}</h2>
    <p className="muted small">브라우저 자동 저장·ZIP 백업·클라우드 저장·운영 공개 승인은 각각 별개입니다.</p>
    <p role="status">{messages[status]}</p>
    {saved && <p className="small" style={{ overflowWrap: 'anywhere' }} data-testid="saved-cloud-revision">서버 revision: {saved.revision}</p>}
    {savedWorkspace && savedWorkspace !== workspace && <p className="small">저장 후 추가 로컬 수정이 있습니다. 위 revision은 이전 snapshot입니다.</p>}
    <div className="row wrap">
      <button type="button" className="btn-secondary" onClick={() => void refresh()} disabled={!origin || busy}>현재 revision 다시 확인</button>
      <button type="button" className="btn-secondary" onClick={() => void download()} disabled={!saved || busy || status === 'conflict'}>서버 ZIP 내려받기</button>
    </div>
    {saved && downloaded === saved.revision && <p>서버 ZIP을 내려받았습니다. 로컬 복원은 백업·가져오기에서 확인 후 실행하세요.</p>}
    {comparable && status !== 'conflict' && <label className="check">
      <input type="checkbox" checked={acknowledged === saved.revision} disabled={busy || downloaded !== saved.revision}
        onChange={(e) => setAcknowledged(e.target.checked ? saved.revision : null)} />
      서버 ZIP과 비교했고 이 revision을 현재 로컬 초안으로 교체하는 데 동의합니다.
    </label>}
    <button type="button" onClick={() => void save()} disabled={!origin || busy || !savable}>클라우드에 저장</button>
    <button type="button" onClick={() => void publication()} disabled={!origin || !saved || busy || savedWorkspace !== workspace || !savable}>게시 검토 요청</button>
    <p className="small">게시는 게시 권한이 있는 관리자가 자동 검사 결과를 보고 최종 확인 한 번으로 합니다.</p>
  </section>
  {release && origin && !pilot && station !== 'TEST' && <ReleaseConsole station={station} origin={origin} />}
  {release && origin && !pilot && djnPilotEnabled && station === 'DJN' && <>
    <ReleaseConsole station={station} origin={origin} pilot />
    <PilotWorkspace workspace={workspace} renderCloud={candidate => <CloudSyncPanel workspace={candidate} pilot />} />
  </>}
  </>;
}
