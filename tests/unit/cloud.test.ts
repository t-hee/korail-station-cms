// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { createStationCloudClient } from '../../src/cloud/client';
import { importStationZip } from '../../src/exchange/stationZip';
import { readFileSync } from 'node:fs';
const revision = 'a'.repeat(64);
const pointer = { protocol: 'station-cloud-v1', stationId: 'TEST', revision, updatedAt: '2026-12-03T00:00:00Z' };
describe('독립 클라우드 클라이언트', () => {
  it('빌드 설정 출처만 허용', () => {
    for (const origin of ['http://example.com', 'https://example.com/path', 'https://example.com?x=1']) expect(() => createStationCloudClient(origin)).toThrow();
  });
  it('404와 인증 실패를 구분하고 정상 revision만 수용', async () => {
    expect(await createStationCloudClient('http://127.0.0.1', async () => new Response('', { status: 404 })).current('TEST')).toBeNull();
    await expect(createStationCloudClient('http://127.0.0.1', async () => new Response('', { status: 401 })).current('TEST')).rejects.toThrow('401');
    expect(await createStationCloudClient('http://127.0.0.1', async () => new Response(JSON.stringify(pointer))).current('TEST')).toEqual({ revision, updatedAt: pointer.updatedAt });
  });
  it('기존 exporter 사용·CAS·인증 cookie 옵션·workspace 보존', async () => {
    const bytes = new Uint8Array(readFileSync('contract/v1.1/mock-station.zip'));
    const imported = await importStationZip(bytes, { parser: new DOMParser(), decode: async () => ({ width: 640, height: 480 }) });
    expect(imported.ok).toBe(true); if (!imported.ok) return;
    const before = JSON.stringify(imported.ws.draft); let calls = 0;
    const client = createStationCloudClient('http://127.0.0.1', async (_url, init) => {
      calls++; expect(init?.method).toBe('PUT'); expect(init?.credentials).toBe('include'); expect(new Headers(init?.headers).get('If-Match')).toBe(`"${revision}"`);
      expect(init?.body).toBeInstanceOf(Uint8Array); return new Response(JSON.stringify({ pointer }));
    });
    await client.save(imported.ws, revision); expect(calls).toBe(1); expect(JSON.stringify(imported.ws.draft)).toBe(before);
    await expect(createStationCloudClient('http://127.0.0.1', async () => new Response('', { status: 409 })).save(imported.ws, revision)).rejects.toThrow('409');
    expect(JSON.stringify(imported.ws.draft)).toBe(before);
  });
  it('새 사진의 provided/pending은 파일·API 전송 0회로 차단하며 상태를 보정하지 않는다', async () => {
    const bytes = new Uint8Array(readFileSync('contract/v1.1/mock-station.zip'));
    const imported = await importStationZip(bytes, { parser: new DOMParser(), decode: async () => ({ width: 640, height: 480 }) });
    expect(imported.ok).toBe(true); if (!imported.ok) return;
    const workspace = { ...imported.ws, draft: { ...imported.ws.draft, data: { ...imported.ws.draft.data,
      assets: imported.ws.draft.data.assets.map((asset, index) => index === 0 ? { ...asset, source: 'provided' as const, usageApproval: { status: 'pending' as const, evidenceRef: null } } : asset),
    } } };
    const before = JSON.stringify(workspace.draft); let calls = 0;
    const client = createStationCloudClient('http://127.0.0.1', async () => { calls++; return new Response('{}'); });
    await expect(client.save(workspace, revision)).rejects.toThrow('media-rights-required');
    expect(calls).toBe(0); expect(JSON.stringify(workspace.draft)).toBe(before);
  });
});

describe('클라우드 요청 제한시간', () => {
  const origin = 'http://127.0.0.1';

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException('시간 초과', 'TimeoutError')), ms);
      return controller.signal;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function workspace() {
    const result = await importStationZip(new Uint8Array(readFileSync('contract/v1.1/mock-station.zip')), { parser: new DOMParser() });
    if (!result.ok) throw Error(result.problems.join(', '));
    return result.ws;
  }

  function delayedResponse(signal: AbortSignal, delay: number, response: Response): Promise<Response> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(response), delay);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(signal.reason);
      }, { once: true });
    });
  }

  function delayedArchive(signal: AbortSignal, delay: number): Response {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const timer = setTimeout(() => {
          controller.enqueue(new Uint8Array([1, 2, 3]));
          controller.close();
        }, delay);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          controller.error(new DOMException('응답 본문 중단', 'AbortError'));
        }, { once: true });
      },
    });
    return new Response(body, { headers: { 'Content-Type': 'application/zip' } });
  }

  it('11초 이후 ZIP 저장에 성공하고 별도 클라이언트의 동시 저장은 전송하지 않는다', async () => {
    const ws = await workspace();
    const started = Promise.withResolvers<void>();
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      started.resolve();
      expect(init?.method).toBe('PUT');
      expect(new Headers(init?.headers).get('If-Match')).toBe(`"${revision}"`);
      return delayedResponse(init!.signal!, 11_000, Response.json({ pointer }));
    });
    const first = createStationCloudClient(origin, fetcher).save(ws, revision);
    const checked = expect(first).resolves.toEqual({ revision, updatedAt: pointer.updatedAt });
    await expect(createStationCloudClient(origin, fetcher).save(ws, revision)).rejects.toThrow('cloud-save-in-progress');
    await started.promise;
    expect(AbortSignal.timeout).toHaveBeenCalledExactlyOnceWith(120_000);
    await vi.advanceTimersByTimeAsync(11_000);
    await checked;
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('ZIP 저장은 120초에서 시간 초과로 끝나고 자동 재시도 없이 잠금을 해제한다', async () => {
    const ws = await workspace();
    const started = Promise.withResolvers<void>();
    const fetcher = vi.fn<typeof fetch>()
      .mockImplementationOnce(async (_url, init) => {
        started.resolve();
        return delayedResponse(init!.signal!, 121_000, Response.json({ pointer }));
      })
      .mockResolvedValueOnce(new Response(null, { status: 409 }));
    const result = createStationCloudClient(origin, fetcher).save(ws, revision);
    const rejected = expect(result).rejects.toThrow('cloud-timeout');
    await started.promise;
    const signal = fetcher.mock.calls[0]?.[1]?.signal;
    await vi.advanceTimersByTimeAsync(119_999);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(createStationCloudClient(origin, fetcher).save(ws, revision)).rejects.toThrow('cloud-http-409');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('ZIP 다운로드는 헤더 이후 느린 응답 본문에도 120초를 적용한다', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockImplementationOnce(async (_url, init) => delayedArchive(init!.signal!, 11_000))
      .mockImplementationOnce(async (_url, init) => delayedArchive(init!.signal!, 121_000));
    const client = createStationCloudClient(origin, fetcher);
    const success = expect(client.downloadDraft('TEST', revision)).resolves.toEqual(new Uint8Array([1, 2, 3]));
    await vi.advanceTimersByTimeAsync(11_000);
    await success;
    const failure = expect(client.downloadDraft('TEST', revision)).rejects.toThrow('cloud-timeout');
    await vi.advanceTimersByTimeAsync(119_999);
    expect(fetcher.mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await failure;
    expect(vi.mocked(AbortSignal.timeout).mock.calls).toEqual([[120_000], [120_000]]);
  });

  it('게시 요청은 11초 뒤 성공하고 120초에서 자동 재시도 없이 종료한다', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockImplementationOnce(async (_url, init) => delayedResponse(init!.signal!, 11_000, Response.json(pointer)))
      .mockImplementationOnce(async (_url, init) => delayedResponse(init!.signal!, 121_000, Response.json(pointer)));
    const client = createStationCloudClient(origin, fetcher);
    const success = expect(client.publish('TEST', revision, null, { version: 'cms-publish-confirmation-1', media: [] }, false)).resolves.toMatchObject({ revision });
    await vi.advanceTimersByTimeAsync(11_000);
    await success;
    const failure = expect(client.publish('TEST', revision, null, { version: 'cms-publish-confirmation-1', media: [] }, false)).rejects.toThrow('cloud-timeout');
    await vi.advanceTimersByTimeAsync(119_999);
    expect(fetcher.mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await failure;
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(vi.mocked(AbortSignal.timeout).mock.calls).toEqual([[120_000], [120_000]]);
  });

  it('현재 revision과 소규모 요청은 10초를 유지하고 연결 오류와 구분한다', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockImplementationOnce(async (_url, init) => delayedResponse(init!.signal!, 11_000, Response.json(pointer)))
      .mockImplementationOnce(async (_url, init) => delayedResponse(init!.signal!, 11_000, Response.json({})))
      .mockRejectedValueOnce(new TypeError('network failed'));
    const client = createStationCloudClient(origin, fetcher);
    const current = expect(client.current('TEST')).rejects.toThrow('cloud-timeout');
    await vi.advanceTimersByTimeAsync(10_000);
    await current;
    const review = expect(client.requestPublication('TEST', revision)).rejects.toThrow('cloud-timeout');
    await vi.advanceTimersByTimeAsync(10_000);
    await review;
    await expect(client.current('TEST')).rejects.toThrow('network failed');
    expect(vi.mocked(AbortSignal.timeout).mock.calls).toEqual([[10_000], [10_000], [10_000]]);
  });
});
