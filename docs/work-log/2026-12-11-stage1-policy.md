# 2026-12-11 1단계: 개발 기준·공통 데이터 계약·운영 정책 확정 (CMS)

## 한 일

- 0.5단계 보존 사본 폴더의 번들 2개로 CMS 독립 개발 복제본을 만들었다. 원격 없음, alternates 없음, `git fsck` 정상.
- 로컬 브랜치 `feat/cms-operation-simplification`을 실제 운영 커밋 `585b62a65dc947be9f2a1951bb6157416b43cd24`에서 만들었다(전체 SHA 일치 확인).
- 보존 태그: `ref/cms-base-prod-585b62a`, `ref/cms-managed-5188d50`, `ref/cms-prev-prod-0017d58`, `ref/cms-remote-main-b35543c`(비교 전용). 원래 ref는 `refs/preserved/cms-recovery/*`, `refs/preserved/cms-home/*`에 있다. clone이 자동으로 만든 로컬 브랜치 `fix/djn-pilot-renewal-visibility`는 지웠다(같은 커밋이 `refs/preserved`에 남아 있음).
- 정책 문서 3개를 작성했다(모바일 복제본과 바이트 동일): `docs/final-operation-policy.md`, `docs/managed-data-contract.md`, `docs/final-integration-plan.md`.
- `AGENTS.md`에 managed 정책 프로파일이 계약 문서의 검증·승인·사진·거리 규범을 대신한다는 항목 하나를 추가했다. `contract/v1.1/`은 바꾸지 않았다.

## 실행한 명령과 결과

- `shasum -a 256 -c SHA256SUMS`(보존 폴더, 읽기 전용): 767개 모두 OK
- `python3 -I contract/v1.1/validation/verify-package.py`(`--tsc` 없음): `status: static-checks-passed`, issueCodes 49, errorCodes 12, `openP0: []`, technicalApproval approved, operationalApproval not-approved, typecheck not-run(`--tsc` 미지정)
- `node scripts/verify-mobile-vendor.mjs`: "모바일 검증·인증 고정 사본 42개 및 계약 타입 바이트 일치"
- `contract/v1.1` 31개 파일 다이제스트: 승인 패키지와 같음. PR #3, 06b8a0f, 5188d50, b35543c는 계약 파일을 바꾸지 않음
- `git merge-tree --write-tree HEAD ref/cms-managed-5188d50`: `src/cloud/ReleaseConsole.tsx` 한 파일에서 충돌 3구간. 해소 방침은 `docs/final-integration-plan.md` 5절
- `vendor/mobile-station` 42개 파일 대응:
  - 585b62a: 모바일 c131e36 등과 42/42 동일. 그런데 `source.json`의 `commit`(90037fa)과는 31/42만 같다
  - 5188d50: 06b8a0f와 42/42 동일. `pilotCommit`(e7ef5ee)과는 35/42
  - 세 커밋 모두 `source.json` 해시표 자체는 실제 파일과 일치
- 마무리 확인: `git status`에서 `AGENTS.md` 수정과 `docs/` 새 파일만 보임. `git diff --quiet HEAD -- contract/` 변경 없음

## 실행하지 않은 항목

- 의존성 설치, `npm run typecheck`·`lint`·`test`·`test:e2e*`·`build`, `verify-package.py --tsc`: 의존성 설치가 필요해 실행하지 않았다.
- 원격 push, 브랜치 생성, 후보 병합, 배포, Cloudflare·환경변수 변경, 운영 D1·R2·API 접근, CMS 초안·게시 revision 변경, 시범 기간·수집 종료 시각 변경: 금지 사항이라 하지 않았다.
- `vendor/mobile-station/source.json` 메타데이터 수정: 계약 메타데이터라 5단계로 넘겼다.

## 변경 파일

- `AGENTS.md`(항목 1개 추가)
- `docs/final-operation-policy.md`, `docs/managed-data-contract.md`, `docs/final-integration-plan.md`(새 파일)
- `docs/work-log/2026-12-11-stage1-policy.md`(이 파일)

커밋하지 않았다.
