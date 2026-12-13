# CMS 2차 실역사 저장과 이용객 테스트 준비

기준일은 2026-12-09 한국 시간입니다. 실제 자료 사용, 이용객 테스트, 팀의 테스트 운영 권한은 승인됐습니다. 아래의 역사 ID, 기록 코드, 사진별 권리 근거와 승인 기간, 통행 확인 일시는 실제 확인값으로 입력합니다.

## 등록 환경과 변경 범위

- 등록용 worktree `<로컬 경로>/korail-station-cms-registration`, 브랜치 `feat/cms-integration`, HEAD `96ea9667e9529c6037e961343d16a2b299cf8b96`입니다. 기존 브라우저 프로필로 `http://127.0.0.1:49181/`을 계속 사용합니다.
- 2차 구현은 `<임시 경로>/korail-cms-release-ready-20261209`의 `feat/cms-release-ready`에 있습니다. 1차 등록용 주소의 IndexedDB는 열거나 변경하지 않았습니다. 테스트 서버는 49182·49183, Pages 로컬 smoke는 49184·49185를 사용했습니다.
- Fork `t-hee/korail-station-cms`의 동일 이름 브랜치는 조회 시 없었습니다. 자동 Branch Preview 설정을 원격 관리 화면에서 확인하지 못했으므로 푸시는 보류했습니다.
- 모바일 고정 커밋 `90037faf52fdde040bd9272bf0323431c85400d0`의 기존 validator, ZIP·미디어 검사, Access JWT, revision·R2 공용 코드를 `vendor/mobile-station/`에 바이트 단위로 고정했습니다. `source.json`과 `scripts/verify-mobile-vendor.mjs`가 파일 목록과 해시를 대조합니다. 원본 `contract/v1.1/`과 모바일 저장소 파일은 변경하지 않았습니다.

```sh
cd <로컬 경로>/korail-station-cms-registration
npm run dev -- --host 127.0.0.1 --port 49181 --strictPort
```

등록 작업이 끝나면 1차 CMS의 ZIP을 승인된 위치에 내려받고 2차 승인 UI 또는 배포 CMS로 가져옵니다. 서로 다른 포트·호스트 간에 IndexedDB가 공유되지 않습니다. 실제 자료·관리자 자격증명은 Git이나 개발 로그에 넣지 않습니다.

## 관리자 흐름

1. 등록 기기에서 확인한 원본을 1차 CMS에 입력하고 ZIP을 백업합니다. 사용 역 ID는 `[A-Z][A-Z0-9]{0,15}` 형식으로 확정합니다. `TEST`는 선택할 수 없습니다. ID를 바꾸면 지점·구간·사진 등의 객체 접두와 참조도 바뀌므로 문자열 대치로 실제 역사 ZIP을 승격하지 않습니다.
2. 2차 CMS의 **백업·클라우드**에서 ZIP을 가져옵니다. **자료 검증 기록**에서 해당 기록과 revision을 선택합니다. 실측·현장 검증 근거, 실제 확인 일시, 자료별 공개 사용 승인 코드, 개발용 여부를 기록합니다. 코드는 원문을 가리키는 영숫자·점·하이픈·밑줄 식별자입니다. 원문 승인 문서·개인 식별자는 내부 승인 저장소에 보관합니다. 기존 축척·실측 근거도 공개본에는 해당 코드만 사용합니다.
3. **클라우드에 저장**으로 승인 기록을 포함한 초안 ZIP을 올립니다. 인증과 역사별 쓰기 권한, 해시, 안전한 XML·사진 헤더, v1.1 참조, 파일별 사용 승인 및 CAS를 통과해야 합니다. 새로 등록한 pending 지도·사진은 로컬에 남습니다. 서버 버전이 있으면 내려받아 비교한 후 변경을 확인합니다. 409이면 양쪽 ZIP을 보존하고 current를 다시 읽습니다.
4. **서버 초안과 공개 revision 확인 → 서버 ZIP 검사 및 불러오기**에서 승인 대상 서버 draft를 선택합니다. 브라우저가 서버 ZIP의 지도와 사진을 검사·디코딩합니다. 게시자는 같은 revision에 대해 권한을 부여한 주체의 기록 코드, 승인 코드, UTC 시작·만료, 실제 공개 검토 및 디코딩 확인을 제출합니다. 서버는 제출자와 서버 확인 시각, 자료별 ID·revision·해시·권한 근거를 비공개 R2에 기록합니다.
5. **현장 통행 확인**에서 모든 방향 구간을 각각 통행 가능 또는 폐쇄로 확인합니다. 기본 선택값은 없습니다. 실제 확인 일시, 만료와 근거 코드를 함께 제출합니다. 서버가 선택 revision의 모든 구간을 중복 없이 포함하는지 확인합니다. 운영자가 정한 최대 유효 분을 넘거나 확인이 만료·철회되면 공개 `/control`은 `unavailable`입니다. 구간을 확인한 사람과 기록한 사람의 관계는 내부 근거에 남깁니다.
6. **게시 사전 검사**에서 공통 검증과 미디어·통행 조건을 통과시킵니다. 게시 권한 및 게시 스위치가 있는 관리자가 승인 코드를 입력하고 선택한 revision을 명시적으로 승인합니다. 게시 중 저장이 실패하거나 다른 게시자가 current를 먼저 바꾸면 기존 포인터가 유지됩니다.
7. 문제가 있는 공개본은 즉시 미디어 공개 확인 또는 통행 확인을 철회할 수 있습니다. 이전 버전을 복구하려면 과거 게시 이력에서 해당 revision을 불러오고 유효한 권한·통행 확인 및 사전 검사를 갖춘 뒤 **선택한 공개 버전 복구**를 실행합니다. 복구 과정에서도 current가 바뀌면 다시 확인합니다.

미디어 제공자는 서버 검사와 인증된 게시자의 실제 공개 검토 및 브라우저 디코딩 확인을 함께 요구합니다. Worker가 사진 픽셀을 별도로 판독하거나 사람이 확인한 내용을 대신 인증하지 않습니다. 검토 없이 검증 체크를 입력하면 운영 승인 근거가 되지 않습니다.

## 저장과 공개 API

R2 바인딩 `STATION_RELEASE_DATA`는 기존 TEST 바인딩과 물리적으로 다른 전용 비공개 버킷을 사용합니다. 객체 경로의 공통 접두는 `station-cloud/v1/real-station-release/<station>/`입니다.

| 영역 | 내용 |
|---|---|
| `draft/` | 초안 current, 원본 ZIP, 계약 문서, 자산, 불변 revision |
| `operations/` | 승인·통행 확인, 내부 증빙 코드와 Access 사용자, 검토·게시 시도 기록 |
| `published/` | 불변 게시 문서·공개 사용 승인된 자산, current 및 이전 게시 revision |

공개 API는 GET만 처리합니다. current로 확인되거나 과거 게시된 revision의 `manifest`, `station`, `assets/<assetId>`, `control`을 제공합니다. 미게시 초안·ZIP·내부 감사 정보는 공개 경로로 조회할 수 없습니다. 공개 응답은 `Cache-Control: no-store`를 사용합니다. 이미지 MIME·SHA-256은 manifest와 맞아야 합니다. 모바일이 다른 origin에 있을 경우 설정된 모바일 origin에만 credentials 요청을 허용하는 CORS 헤더를 응답합니다. 공개 조회 자체에는 로그인과 관리자 JWT가 필요하지 않습니다.

## Cloudflare 대시보드 설정

실제 프로젝트 설정 변경과 배포는 별도 작업입니다. 기존 TEST Preview 모바일 엔드포인트를 그대로 둡니다.

1. **Workers & Pages → CMS Pages 프로젝트 → Settings → Build → Branch control**에서 Production 대상 저장소를 공식 CMS `naomichoi510/korail-station-cms`와 최종 검토 후 `main`으로 확인합니다. Fork 백업·개발 브랜치의 자동 Preview와 실제 자료 바인딩을 별도 관리합니다. 빌드 명령 `npm run build`, 출력 디렉터리 `dist`, 루트 저장소입니다. `functions/`와 `dist/_routes.json`이 API 경로를 제공합니다. 빌드 Node 버전은 현재 의존성 엔진 요구를 충족하는 지원 버전으로 지정합니다. [Cloudflare 빌드 설정](https://developers.cloudflare.com/pages/configuration/build-configuration/) · [브랜치 배포 제어](https://developers.cloudflare.com/pages/configuration/branch-build-controls/)
2. **R2 Object Storage → Create bucket**에서 실제 테스트 전용 버킷을 만듭니다. 공개 개발 URL과 버킷 커스텀 도메인은 끕니다. **CMS Pages → Settings → Bindings → Add → R2 bucket**에서 Production의 `STATION_RELEASE_DATA`를 그 버킷에 연결합니다. Preview에는 같은 버킷을 연결하지 않습니다. [Pages 환경별 바인딩](https://developers.cloudflare.com/pages/functions/bindings/)
3. **CMS Pages → Custom domains**에서 확정한 HTTPS 호스트로 연결합니다. **Zero Trust → Access controls → Applications → Add an application → Self-hosted**에서 CMS 호스트 및 관리자 경로를 팀에게만 허용합니다. 일반 이용객 조회는 더 구체적인 `/api/stations/*` 경로에만 Bypass를 설정하고 `/api/admin/*`는 팀 정책과 JWT 검증을 적용합니다. 기본 Pages 주소와 Preview 별칭·해시 URL도 별도로 확인합니다. API 런타임은 실제 설정 호스트 한 곳만 수용합니다. [Access 경로 우선순위](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/) · [경로별 Bypass](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/common-policies/) · [Access JWT 검증](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
4. **CMS Pages → Settings → Variables and Secrets → Add**에서 Production에 다음을 입력합니다. 호스트, 팀, 사용자, 기간은 확인된 값만 사용합니다.

| 이름 | 서버·빌드 용도 |
|---|---|
| `VITE_STATION_RELEASE_ENABLED=true` | CMS 빌드. 실제 역사 관리 UI가 동일 출처 API를 사용합니다. |
| `STATION_CLOUD_ENV=real-station-release`, `STATION_CLOUD_ENABLED=true` | 서버에서 실역사 API를 명시적으로 켭니다. |
| `STATION_RELEASE_HOSTNAME` | 승인된 CMS 호스트명. 스킴·포트·경로 제외 |
| `STATION_RELEASE_STATION_ID` | 확정한 한 개 실제 역사 ID |
| `STATION_CONTROL_MAX_MINUTES` | 운영자가 정한 통행 확인 최대 유효 분 |
| `STATION_PUBLIC_MOBILE_ORIGIN` | 모바일 HTTPS origin 하나. CMS와 같은 출처이면 별도 CORS 설정이 필요 없습니다. |
| `STATION_ACCESS_TEAM`, `STATION_ACCESS_AUD` | Access Team 호스트와 앱 audience |
| `STATION_ADMIN_ROLES` | 서버 Secret. Access `sub`별 `stations`, `canWrite`, `canPublish`를 지정합니다. |
| `STATION_PUBLISH_ENABLED` | 실제 공개 확인 전 `false`. 게시를 승인한 시점에만 `true`. |

5. **Pages → Settings → Functions / Runtime**에서 배포 호환 날짜를 기록하고 로컬 검증에서 사용한 호환 날짜 `2026-11-01` 이상과 호환 플래그 `nodejs_compat`를 설정합니다. 공개 API에 Cache Everything 규칙이나 강제 CDN TTL을 적용하지 않습니다. 실제 브라우저에서 CORS와 관리자 인증을 분리 검증합니다.
6. 배포 후 비로그인 브라우저에서 공개 current·manifest·문서·사진·통행을 확인하고, 미게시 revision과 관리자 API가 보이지 않는지 확인합니다. 인증된 읽기 전용·편집자·게시자 계정으로 쓰기와 게시 권한을 각각 확인합니다. 변경된 ZIP 업로드, 현재 revision 충돌, 실제 이전 공개 버전 복구를 테스트합니다. 정적 Assets와 API 양쪽에서 실제 호스트 및 Preview 차단을 확인합니다.
7. 데이터 롤백은 CMS에서 이전 정상 게시 revision으로 수행합니다. 코드 롤백은 **Workers & Pages → CMS Pages → Deployments → 이전 Production 배포의 ⋯ → Rollback to this deployment**에서 수행합니다. 코드 롤백과 R2 current 복구는 별개입니다. [Cloudflare Pages 롤백](https://developers.cloudflare.com/pages/configuration/rollbacks/)

## 모바일 담당자 인계

게시 콘솔에서 검증 ZIP을 내리고 **모바일 검증 인계 JSON 내려받기**를 사용합니다. 역사 ID, 계약상의 draft revision, 서버 draft 해시 revision, 공개 revision, ZIP SHA-256, QR·목적지와 연결 노드, 공개 current URL이 포함됩니다. 운영 검증에는 공개 revision과 같은 서버 초안 ZIP을 선택합니다.

모바일 빌드에 `VITE_CLOUD_DATA_ENABLED=true`, `VITE_STATION_CLOUD_ORIGIN=https://<확정-CMS-호스트>`, `VITE_SERVICE_MODE=operational`을 적용할 후보 환경을 마련합니다. 기존 경로는 `/cloud/<역ID>?origin=<QR-ID>&destination=<목적지-ID>&profile=shortest`이며 안내 링크는 게시 revision을 고정합니다. 출발 없이 선택하는 시설 흐름과 중간 QR 재설정까지 실제 테스트에서 이어지는지는 모바일 담당자가 확인합니다. 이미 로드된 경로의 후속 단계에서 통행 만료·철회를 언제 다시 검사하는지도 확인 항목입니다.

공개 current의 `revision`으로 `/api/stations/<역ID>/revisions/<revision>/manifest`·`station`·`control`을 사용합니다. 사진·지도 바이트는 같은 revision의 `assets/<assetId>`를 호출합니다. 기존 manifest와 published 모델, 해시, MIME 형식을 유지합니다. 승인 확인 전 사용자 주소에서 열차·개발 도구 등을 활성화하지 않습니다.

## 검증 및 미실행

- `npm run verify:contract`, `npm run typecheck`, `npm run lint`, `npm run test`를 실행했습니다. Vitest 130개가 통과했습니다.
- `CMS_E2E_PORT=49182 npm run test:e2e -- --workers=2`의 11개와 `npm run test:e2e:release -- --workers=1`의 1개가 통과했습니다.
- `npm run build`, `npm run build:preview`, `VITE_STATION_RELEASE_ENABLED=true npm run build`, Wrangler Pages Functions 컴파일을 실행했습니다. Vite의 번들 크기 경고가 남았습니다.
- Pages CLI의 실제 번들을 로컬 workerd로 기동해 미설정 API가 503으로 닫히는 것을 확인했습니다. 별도 임시 Worker와 로컬 R2에서 합성 RSA 서명, ZIP 복원, 저장 CAS 201/409, 초안 비공개, 승인·통행 확인, 공개 게시 및 이전 revision 복구를 검증했습니다. 실제 Access·R2와 운영 HTTP 호출은 없었습니다.
- 기존 모바일 `npm run test:cloud` 104개가 통과했습니다. 모바일 수정이나 커밋은 없습니다.
- 인증 세션, 실제 R2, 실제 승인 자료·QR·이용객 테스트, 원격 push, 원본 main 병합, Cloudflare 대시보드 변경 및 배포는 실행하지 않았습니다. Gate 3의 남은 검증은 실제 자료 해시, 운영자 기록, 지정 공개 호스트, 비로그인 모바일 끝단 및 현장 복구입니다.

## 로컬 커밋 및 변경 파일

- 공통 검증·인증 고정 `a7dd9ab54b6824985e4106baceb7c1dd311b48ae`
- 운영 기능·회귀 검사 `8fd27e2f4d42ac5dca0136a31a9d7a3242c77641`
- 설정 안내는 별도 문서 커밋으로 보존했습니다.

- 서버 및 진입점은 `server/cloud/`, `functions/api/{admin/,}stations/`, `public/_routes.json`입니다.
- 화면과 검증 기록은 `src/cloud/`, `src/domain/editor/reviews.ts`, `src/ui/admin/{LiveAdmin,RecordReviews}.tsx`입니다.
- 고정 사본과 해시 검증은 `vendor/mobile-station/`, `scripts/verify-mobile-vendor.mjs`입니다.
- 테스트는 `tests/unit/cloud-release.test.ts`, `tests/e2e/release-console.spec.ts`와 Playwright 설정 두 개입니다.
- 의존성과 검사 설정은 `package.json`, `package-lock.json`, `eslint.config.js`, `tsconfig.json`, `tsconfig.node.json`이며 Wrangler 로컬 결과는 `.gitignore`로 제외합니다.
