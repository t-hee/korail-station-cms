# DJN 사용자 테스트 운영 인계

2026년 12월 9일 KST. 목표는 12월 9일 밤 배포, 12월 10일 12시경 이용객 테스트다. 아래 실제 데이터와 운영 검증을 마친 뒤 이용객에게 QR을 공개한다.

## 로컬 등록 환경과 릴리스 기준

- 등록판은 `<로컬 경로>/korail-station-cms-final`의 `feat/cms-desktop-figma`와 `cbcaebfaf4d1eeb6ed46bf7bcd17b8b846e929fb`다. `http://127.0.0.1:49181/`에서 HTTP 200을 확인했다. 등록 서버, 브라우저 IndexedDB, 로컬 원본 자료는 그대로 유지했다. 기존 `eb24633` 등록판은 롤백 후보로 보존했다.
- 확인한 최신 백업 `DJN-djn-draft-r4-20261209-0338.zip`에는 `djn-draft-r4`, 3층 지도 1개와 승인 대기 미디어 1개가 있었다. 지점·방향성 구간·QR·목적지·메뉴는 각각 0개였다. 현재 편집 중인 데이터는 이 백업보다 새로울 수 있다.
- CMS 운영 후보 `feat/cms-djn-release`는 최종 등록판을 포함하며 변경은 테스트와 이 인계 문서다. 공식 CMS 원격 `naomichoi510/korail-station-cms`와 Fork `t-hee/korail-station-cms`의 `main`은 확인 시점에 `0ab154f17fe230188c2e0c1de16db4a43a02e297`였다. 후보가 이 커밋을 포함한다. 필요하면 Preview 자동 빌드 범위를 확인한 뒤 Fork에 후보를 일반 push하고 공식 저장소 `main` 대상 PR을 검토한다. 이 작업에서 push·PR·병합·배포는 수행하지 않았다.
- 모바일 `t-hee/station-qr-guide`의 원격 `main`은 `e2b209cc38fa650dbe23cc2577d1a71829c50b59`였고 `feat/mobile-ui-integration`의 로컬 HEAD는 `9dd26a9cc96b59d1c22c6367a7cae5eb8dfa3d11`이다. Claude 작업 트리의 Published 통합 변경은 배포할 고정 SHA에 포함됐는지 별도로 확인한다. 이번 작업에서 모바일 서버·Functions·UI·Published 소비 계층은 수정하지 않았다. 별도 모바일 서버 병합 대상은 없다.

## 관리자 로컬 등록과 자료 준비

1. 기존 브라우저의 49181 등록판에서 대전역 `DJN`의 자료를 이어서 등록한다. 최신 로컬 저장을 확인하고 ZIP을 보관한다. 운영시간은 기존 언어별 필드를 사용한다. 맞이방 개방과 매표 창구의 별도 필드는 v1.1 후속 과제다.
2. 실제 경로가 지나는 층의 공개용 SVG와 축척 근거를 등록한다. 출발은 9·10번 승강장의 공통 노드, 재설정은 3층 맞이방의 9번 노드에 연결한다. 실제 설치 QR 식별자만 등록한다. 9·10번에 QR이 두 개라면 두 QR ID가 같은 출발 노드를 가리킬 수 있다. 재설정 노드의 QR은 해당 노드에 따로 연결한다.
3. 현장 확인으로 지점·층간 연결·방향별 구간·길이·안내 문구·화살표·사진을 등록한다. 역방향은 실제로 확인된 경우 독립 구간으로 등록한다. 성심당(2층)과 물품보관소 1·2·3의 도착 노드를 각각 연결하고 `NavigationEntry`에서 이번 안내 범위를 검토한다. 모바일 식별자 `facilities`, `dining`, `luggage-lockers`를 유지한다. 두 출발 지점과 네 목적지의 조합 8개를 확인한다.
4. 지도와 사진마다 승인 주체, 공개 사용 범위, 유효기간, 승인 근거와 파일의 연결을 내부 대장에 남긴다. CMS에서 자료별 실제 사용 승인 코드를 등록한다. 클라우드 초안 저장에도 미디어 사용 승인과 파일 무결성이 필요하다. 서버는 실제 역사에 합성 출처 파일을 거부한다. 기록 코드가 실제 근거를 가리키고 공개 API에 승인된 자료만 포함되는지는 게시자가 확인한다.
5. 최신 ZIP을 기존 등록판에서 내보낸다. Cloudflare에 배포한 뒤 관리자가 로그인된 별도 CMS origin에서 ZIP을 가져오고 `백업·클라우드`에서 서버 포인터를 확인한 후 `클라우드에 저장`을 실행한다. 이전 서버 draft가 있으면 revision을 비교하고 409가 나면 서버에서 최신 상태를 확인한다. 등록판 IndexedDB에 운영 사이트 데이터를 덮어쓰지 않는다.

## Cloudflare Pages 구성 순서

1. **Workers & Pages → CMS Pages 프로젝트 → Settings → Build → Branch control**에서 Git 연동이 공식 CMS 저장소의 최종 승인 후 `main` 배포를 가리키는지 확인한다. Preview 브랜치 배포와 인증 범위를 따로 확인한다. CMS·모바일 빌드 명령은 각각 `npm run build`, 출력은 `dist`, 루트는 각 저장소 루트다. CMS 의존성이 지원하는 Node 22.22.2 이상 22.x를 빌드에 지정한다. CMS의 `functions/`와 `dist/_routes.json`을 함께 사용하며 Preview용 단일 HTML은 운영 공급에 사용하지 않는다. 이번 Functions 컴파일 기준은 호환 날짜 `2026-11-01`, 플래그 `nodejs_compat`다. 기존 설정을 검토한 뒤 승인된 배포에 적용한다. [Pages 빌드 설정](https://developers.cloudflare.com/pages/configuration/build-configuration/) · [브랜치 배포 제어](https://developers.cloudflare.com/pages/configuration/branch-build-controls/)
2. **Workers & Pages → Custom domains**에서 확정된 CMS와 모바일의 HTTPS 호스트를 확인한다. **R2 Object Storage → Create bucket**에서 DJN 전용 비공개 버킷을 준비한다. 공개 개발 URL과 버킷 커스텀 도메인은 끈다. **CMS Pages → Settings → Bindings → Add → R2 bucket**에서 Production에만 `STATION_RELEASE_DATA`로 연결한다. 기존 TEST 버킷·바인딩은 분리한다. 저장 키는 `station-cloud/v1/real-station-release/DJN/` 아래 `draft`, `operations`, `published`로 구성된다. [Pages 환경별 바인딩](https://developers.cloudflare.com/pages/functions/bindings/)
3. **Zero Trust → Access controls → Applications → Add an application → Self-hosted**에서 승인된 CMS 호스트의 관리 화면과 `/api/admin/*`를 관리자 계정에 제한한다. 같은 호스트의 `/api/stations/*`에만 더 구체적인 공개 경로 규칙을 적용한다. 기본 Pages 호스트와 Preview 별칭·해시 주소에서도 관리 경로를 우회할 수 없는지 확인한다. Access 앱의 audience와 JWT `sub`별 서버 권한을 설정한다. 권한 확인 단계에는 게시 플래그를 꺼 둔다. [Access 앱 설정](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) · [경로별 정책](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)
4. **Pages → Settings → Variables and Secrets → Production**에서 아래 설정을 적용한다. `VITE_` 변수는 빌드에 반영되도록 배포를 확인한다. 실제 프로젝트명, 공개 호스트, Access 설정 및 저장 버킷은 관리자가 대시보드에서 확정한다.

| 프로젝트 | 변수 또는 바인딩 | 지정값과 역할 |
| --- | --- | --- |
| CMS | `VITE_STATION_RELEASE_ENABLED` | `true` · 운영 검증 UI와 동일 출처 관리자 API |
| CMS | `STATION_CLOUD_ENABLED`, `STATION_CLOUD_ENV` | `true`, `real-station-release` |
| CMS | `STATION_RELEASE_STATION_ID`, `STATION_RELEASE_HOSTNAME` | `DJN`, 확정 CMS 호스트명. 호스트명에 스킴·포트·경로 없이 입력 |
| CMS | `STATION_RELEASE_DATA` | Production 전용 비공개 DJN R2 바인딩 |
| CMS | `STATION_PUBLIC_MOBILE_ORIGIN` | `https://<모바일 호스트>`의 정확한 origin 한 개. 끝 슬래시 없이 입력 |
| CMS | `STATION_CONTROL_MAX_MINUTES` | 현장 담당자가 실제 관리할 통행 확인 최대 유효 분. 양의 정수 |
| CMS | `STATION_ACCESS_TEAM`, `STATION_ACCESS_AUD` | Access Team 호스트(`*.cloudflareaccess.com`)와 관리자 앱 audience |
| CMS | `STATION_ADMIN_ROLES` | 서버 Secret. Access `sub`를 키로 하여 `stations`에 `DJN`, `canWrite`, `canPublish`를 명시 |
| CMS | `STATION_PUBLISH_ENABLED` | 초안과 권한 검증 동안 `false`. 운영 게시 승인을 받은 다음 `true` |
| 모바일 | `VITE_CLOUD_DATA_ENABLED`, `VITE_PUBLISHED_STATION_ID` | `true`, `DJN` |
| 모바일 | `VITE_STATION_CLOUD_ORIGIN`, `VITE_SERVICE_MODE` | `https://<확정 CMS 호스트>`, `operational`. 일반 Production 빌드 사용 |

모바일은 CMS 공개 API를 직접 읽으므로 DJN 버킷 바인딩은 CMS 프로젝트에 둔다. TEST용 스테이징 값과 TAGO 호출 설정은 기존 상태를 유지한다. 아래 공개 API에는 `no-store`가 전달되도록 Cache Everything이나 Access 로그인 리다이렉트가 적용되지 않는지 확인한다. 같은 출처가 아닌 모바일 요청에는 정확한 모바일 origin만 CORS로 허용된다.

## 실제 검증과 공개 순서

1. 관리자 계정으로 CMS 배포에서 초안 저장·조회·ZIP 복원을 확인한다. 읽기 전용 계정 및 로그인 없는 요청으로 쓰기가 막히는지 확인한다. 최초 게시 전 로그인 없는 공개 `current`와 미게시 revision은 404가 정상이다. 503이면 먼저 정식 HTTPS 호스트, 환경 변수, R2 바인딩을 대조한다.
2. `실제 역사 검증·게시`에서 서버 초안 revision을 선택하고 `서버 ZIP 검사 및 불러오기`를 실행한다. 서버가 SVG 및 사진 형식·크기·해시·참조를 검사하고 브라우저가 가져온 ZIP의 미디어를 디코딩한다. `미디어 공개 확인`에서 승인 주체 코드, 공개 승인 코드, UTC 시작·만료, 자료별 공개 범위를 확인한다. 기존 제공자는 검증된 revision에 승인 기록을 결합한다. 승인 코드는 내부 대장을 가리키며 관리자 감사 자료와 원본 ZIP은 공개 API에서 제공하지 않는다.
3. 현장을 직접 확인한 담당자 또는 담당자의 실제 확인 기록을 근거로 권한 있는 게시자가 `현장 통행 확인`에서 같은 서버 revision의 모든 방향성 구간을 가능·차단으로 기록한다. `observedAt`과 `validUntil`은 실제 확인 일시와 만료를 UTC로 입력한다. 서버는 Access 계정 `sub`를 기록한다. 입력자와 확인자가 다르면 내부 근거 코드에 실제 확인자와 위임 관계를 남긴다. 이용객 테스트 중 상태가 바뀌면 해당 Published와 같은 revision을 다시 선택해 갱신하거나 철회한다.
4. `게시 사전 검사`에서 자료 검증, 미디어 확인, 통행 확인 모두 충족하고 최신 서버 draft와 후보 revision이 일치하는지 확인한다. 관리자가 Cloudflare 게시 스위치를 활성화한 뒤 게시자가 실제 승인 근거 코드를 입력해 선택한 revision을 게시한다. 사용자 테스트 시간을 포함하도록 운영자가 통행 확인을 다시 수행한다.
5. 로그인하지 않은 브라우저에서 `GET /api/stations/DJN/current`의 revision을 확인한다. `GET /api/stations/DJN/revisions/<revision>/manifest`, `/station`, `/assets/<assetId>`, `/control`을 같은 revision에서 확인한다. 사진 응답은 MIME·바이트 해시와 모바일 origin CORS를 대조한다. `/package`와 관리자 승인 기록이 공개되지 않는지 확인한다. `/control`은 `fresh`와 확인된 차단 ID 목록만 제공하며 미확인·만료·철회는 `unavailable`이다. 전송 및 저장 오류도 모바일에서 안내 시작을 차단해야 한다.
6. 모바일 담당자에게 권한 있는 채널로 최신 검증 ZIP과 CMS의 `모바일 검증 인계 JSON`을 공유한다. `DJN`, 로컬 draft와 서버 draft·published revision, ZIP SHA-256, 실제 QR·목적지 ID와 노드, `current` 주소와 사진 경로를 포함한다. 확인된 모바일 배포에서 `https://<모바일 호스트>/?origin=<실제 QR ID>`로 진입한다. 출발 위치 2개 × 목적지 4개, 최초 QR → HOME → FAC → NAV → 3층에서 QR 재설정 → 같은 목적지 재탐색 → NAV-04를 실제 기기로 확인한다. 차단 구간 제외·대체 경로 없음·통행 확인 불가도 실운영 전 통제된 검증에서 검사한다. 이미 표시된 안내 화면의 갱신 시점은 현장 검수에 포함한다.
7. 데이터 롤백은 CMS에서 승인과 통행 확인이 현재 유효한 이전 정상 revision을 선택해 복구한다. 이전 버전이 없는 최초 게시에서는 통행 확인 철회로 신규 안내를 중단하고, 미디어 공개 권한을 철회해야 하면 해당 기록도 철회한다. 게시 스위치를 끄는 것은 추가 게시를 막는다. 코드 롤백은 **Workers & Pages → Deployments → 이전 Production 배포 → Rollback to this deployment**에서 수행한다. 코드 롤백과 R2 revision 포인터 복구는 별개다. [Pages 롤백](https://developers.cloudflare.com/pages/configuration/rollbacks/)

## 검증 근거와 남은 차단 요소

- CMS Vitest 134개, Playwright 일반 20개·릴리스 1개, CMS Exporter 합성 ZIP의 모바일 경로 8개와 누락 검출, 타입 검사·ESLint·일반/Preview/릴리스 빌드, Wrangler Pages Functions 컴파일을 수행했다. 계약 v1.1의 Git 트리 바이트 및 고정 vendor 검증이 일치했다. Vite의 기존 번들 크기 경고가 남는다.
- 로컬 workerd와 격리 R2에서 합성 `LAB` 자료 및 임시 RSA/JWKS를 사용해 로그인 없는 수정 차단, 초안 저장·복원, 동시 revision 충돌, 미게시 비공개, 게시·이전 버전 복구, 사진 MIME·SHA-256·CORS, 공개 `/control` 상태 변경·철회를 확인했다. 회귀 테스트는 편집자 권한 거부, 미게시 초안 통행 기록 비공개, 오래된 ETag 거부, 차단 구간의 경로 계산 제외와 통행 정보 만료 시의 실패를 검증한다. 별도 Chrome에서 실제 모바일 로더로 같은 Worker의 공개 revision과 사진을 읽고, 통행 변경으로 경로 계산이 가능해진 뒤 철회 시 다시 차단됨을 확인했다.
- 모바일 `test:cloud`는 타입과 104개 단위 검사까지 완료했다. 일반 E2E 551개와 Cloud E2E 59개는 모바일 담당자 제공 기록이다. 이번에 전체 모바일 E2E를 다시 실행하지 않았다.
- 실제 Cloudflare의 Access·R2·도메인·CORS 동작, 실제 DJN 자료·통행 기록과 공개 revision, 실제 이용객 기기 8경로는 미검증이다. 행정 승인과 별개로 자료별 근거 입력, 실제 ZIP과 현장 검증, 양쪽 후보 SHA 확정, 관리자 최종 배포 승인 및 대시보드 연결이 필요하다. 이 작업에서 실제 운영에 쓰기 작업을 수행하지 않았다.
