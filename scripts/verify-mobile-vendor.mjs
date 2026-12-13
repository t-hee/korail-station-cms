import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = 'vendor/mobile-station';
const { files, commit, pilotCommit } = JSON.parse(readFileSync(`${root}/source.json`, 'utf8'));
// 선택: 모바일 저장소 경로를 주면 source.json의 commit에서 같은 경로의 파일과 바이트를 비교합니다.
const mobile = process.argv[2];

function list(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return list(path);
    if (!entry.isFile()) throw Error(`고정 사본에 일반 파일이 아닌 항목이 있습니다. ${path}`);
    return path.slice(root.length + 1);
  });
}

const paths = list(root).filter(path => path !== 'source.json').sort();
if (JSON.stringify(paths) !== JSON.stringify(Object.keys(files).sort())) throw Error('모바일 고정 사본 파일 목록 변경');
for (const path of paths) {
  const bytes = readFileSync(`${root}/${path}`);
  if (createHash('sha256').update(bytes).digest('hex') !== files[path]) throw Error(`모바일 고정 사본 변경 ${path}`);
  const prefix = 'packages/station-core/contract/v1.1/';
  if (path.startsWith(prefix) && !bytes.equals(readFileSync(`contract/v1.1/${path.slice(prefix.length)}`))) throw Error('v1.1 계약 타입 불일치');
}
if (mobile) {
  if (!/^[0-9a-f]{40}$/.test(commit) || (pilotCommit !== undefined && pilotCommit !== commit)) throw Error('source.json 원본 커밋 메타데이터 불일치');
  for (const path of paths) {
    const source = execFileSync('git', ['-C', mobile, 'show', `${commit}:${path}`], { maxBuffer: 16 * 1024 * 1024 });
    if (!source.equals(readFileSync(`${root}/${path}`))) throw Error(`모바일 원본 커밋과 바이트 불일치 ${path}`);
  }
  console.log(`모바일 원본 커밋 ${commit.slice(0, 7)}과 ${paths.length}개 파일 바이트 일치`);
}
console.log(`모바일 검증·인증 고정 사본 ${paths.length}개 및 계약 타입 바이트 일치`);
