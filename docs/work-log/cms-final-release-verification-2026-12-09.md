# CMS 3차 등록 지원 및 최종 릴리스 검증

2026-12-09, 한국 시간

## 등록용 CMS와 적용 범위

등록용 `feat/cms-integration`의 HEAD는 `96ea9667e9529c6037e961343d16a2b299cf8b96`입니다. `<로컬 경로>/korail-station-cms-registration`에서 기존 `http://127.0.0.1:49181/`을 유지했습니다. 등록 기기의 브라우저 또는 IndexedDB와 관리자 작업에는 접근하지 않았습니다.

등록용 1차 서버 대상 Playwright 2개를 새 브라우저 프로필에서 실행했습니다. QR ID와 활성 상태, 같은 출발 지점에 연결한 QR 2개의 한·영 이름·설명, 목적지의 한·영 이름·설명과 도착 지점, 메뉴 연결을 저장했습니다. 층과 SVG 지도, 축척, 단방향·층간 연결, 사진과 화살표, 한·영 안내가 ZIP과 새 브라우저 세션에 복원되는 것을 확인했습니다.

1차 등록용 CMS에서는 필수 이름·설명 누락을 즉시 표시하지 않습니다. 현재 서버에서 입력을 계속할 수 있습니다. 릴리스 후보는 QR, 목적지, 카테고리, 메뉴별 미입력 문구를 표시하며, 이름이나 설명이 없는 QR·목적지의 검증 기록을 차단합니다. 빈 문구를 허용하는 초안 저장과 ZIP 교환은 유지됩니다. 1차 작업본을 옮길 때 먼저 ZIP을 내려받아 동일 역사 ID를 확인한 뒤 별도 주소의 2차 CMS에서 가져옵니다. 승인·유효 기간·통행 확인 기록은 2차 관리자 화면에서 추가합니다.

## 실제 자료 등록 순서

1. 확인된 역사 ID `DJN`을 사용합니다. 기존 작업공간을 열고 해당 프로젝트의 실제 자료와 대조합니다. 역사 ID는 대문자로 시작하는 영문 대문자·숫자 1~16자입니다. 이미 신뢰된 QR 주소와 ID는 그대로 등록합니다.
2. 층 번호, 한·영 이름, 안전한 SVG와 실제 축척 근거를 입력합니다. 기본 제공 3층 지도는 실제 승인된 파일과 대조합니다. 지도 교체 시 축척과 영향받는 항목의 검증 상태를 다시 확인합니다.
3. 현장 자료의 지점과 방향별 구간을 등록합니다. 층간 구간은 층, 연결 종류, 허용 방향과 실측 거리 근거를 확인합니다. 역방향을 따로 작성해야 하면 해당 방향의 현장 자료와 사진·문구를 사용합니다.
4. 승강장 QR과 맞이방 QR마다 고유 ID, 한·영 이름과 설명, 상태, 출발 노드를 입력합니다. 승강장의 여러 QR이 같은 출발 지점을 가리킬 수 있습니다. QR마다 네 개의 필수 언어 필드를 각각 입력합니다.
5. 성심당과 물품보관소 1~3은 별도 목적지로 도착 지점에 연결하고 CMS에서 발급한 목적지 ID를 기록합니다. v1.1에서 활성 상태를 직접 입력하는 항목은 QR입니다. 목적지는 도착 지점의 검증, 메뉴 연결, 실제 경로를 확인합니다.
6. 카테고리 ID는 `facilities`를 사용합니다. 메뉴 ID `dining`에는 성심당을, `luggage-lockers`에는 등록한 보관소 세 목적지를 연결합니다. 모바일은 해당 카테고리의 메뉴 ID를 시설 유형으로 읽습니다. 메뉴와 카테고리의 한·영 이름도 입력합니다.
7. 각 방향 구간의 사진과 한·영 대체텍스트, 화살표, 제목, 촬영 요구와 한·영 안내 문구를 작성합니다. 로컬 저장 완료 뒤 ZIP을 내려받습니다. 승인된 전달 위치에 ZIP을 보관하고, 원본 ZIP의 SHA-256과 역사 ID를 같이 기록합니다.
8. 2차 CMS에서 해당 ZIP을 열고 자료별 실제 검증·사용 승인 코드 및 확인 시각을 기록합니다. 공개용 근거 식별 코드로 내부 승인 기록을 참조합니다. Access와 지정 역사에 대한 쓰기 권한을 확인한 뒤 서버에서 초안 revision을 저장합니다. 게시자는 별도 미디어·통행 확인과 게시 승인 단계를 수행합니다.

일괄 전달에는 기존 v1.1 ZIP 가져오기를 사용합니다. Figma 좌표, Drive 파일명, 승인 문서에서 관계나 방향을 자동 추정하는 변환기는 추가하지 않았습니다. 대량 등록용으로 실제 출처가 제공되면 층별 viewBox·좌표 체계, 노드 및 방향별 구간 ID, 사진 파일 대응, 언어·승인 근거가 명시된 자료를 먼저 대조해야 합니다.

## Exporter와 모바일 검증

별도 Playwright 브라우저에서 CMS 도메인 명령으로 합성 `LABX` 작업공간을 만들고 실제 브라우저 IndexedDB에 저장했습니다. 앱을 다시 열어 CMS **ZIP 백업 내려받기**로 두 파일을 생성했습니다. ZIP 내부 JSON을 수정하지 않았습니다. 모바일 작업공간의 **실제 ZIP 로더**와 기존 공통 엔진을 읽기 전용으로 묶어 별도 Chromium에서 실행했습니다. 브라우저 자체 SVG·사진 검사와 Blob 이미지 디코딩을 사용했습니다.

| 합성 출발 | 합성 식당 대응 | 합성 보관소 1 | 합성 보관소 2 | 합성 보관소 3 |
|---|---|---|---|---|
| 승강장 QR A | 3단계 | 3단계 | 3단계 | 3단계 |
| 맞이방 QR A | 1단계 | 1단계 | 1단계 | 1단계 |

승강장 출발 4건에는 모두 `LABX-E002` 층간 이동이 포함됩니다. 맞이방 출발 4건은 합성 2층 안에서 끝납니다. 각 조합에서 출발 및 도착 노드, 방향별 edge 순서, 사진 로딩, 사진 화살표, 한국어·영어 안내를 확인했습니다. 승강장 QR B는 QR A와 같은 노드를 가리키며 canonical QR은 구분됩니다. 맞이방 QR로 같은 식당 목적지를 유지한 경우 경로가 새 출발점에서 재계산되는 것과 모바일 시설 목록의 `dining` 한 곳 및 `luggage-lockers` 세 곳을 확인했습니다. 실제 iPhone 재스캔 및 화면 전환은 별도 검증입니다.

불완전본에서는 다음을 각각 확인했습니다.

- 두 번째 QR 한·영 설명 누락은 공통 게시 진단에서 두 필드로 검출되며 모바일 안내 투영은 `missing-text`를 반환합니다.
- 안내 사진 누락은 `guide-incomplete`를 반환합니다.
- 방향성 구간 누락은 `no-route`를 반환합니다.

```sh
CMS_E2E_PORT=49182 CMS_EXPORTER_OUTPUT_DIR=<임시 경로>/cms-v3-exporter-evidence npm run test:e2e -- tests/e2e/exporter-handoff.spec.ts --workers=1
npm run test:exporter:mobile -- <로컬 경로>/station-qr-guide <임시 경로>/cms-v3-exporter-evidence
```

최종 합성 ZIP은 등록 데이터 및 Git 파일과 구분해 로컬 백업 디렉터리에 보관합니다. 모바일 담당자는 실제 ZIP을 받으면 실제 식별자로 8개 조합을 반복하고, 현장 Safari에서 위치 재설정 시 목적지 유지, 경로의 현재 통행 상태 재확인, 사진 표시를 검증합니다. 합성 좌표와 안내 문구는 현장 검증에 사용하지 않습니다.

## Cloudflare와 병합 절차

현재 Cloudflare 계정 대시보드의 바인딩, Access 정책과 자동 Preview 배포 범위를 직접 확인하지 못했습니다. 기존 절차의 판단을 확대하지 않습니다. 2차 문서의 설정 목록을 적용하며 `STATION_RELEASE_STATION_ID=DJN`에 대한 실제 운영 설정은 관리자 조치입니다. [2차 대시보드 상세 절차](cms-release-readiness-2026-12-09.md)

1. 사용 확정한 CMS Pages 프로젝트와 HTTPS 호스트를 확인합니다. 공식 CMS `naomichoi510/korail-station-cms`, Production `main`, 빌드 `npm run build`, 출력 `dist`입니다. 기존 정상 배포와 TEST Preview 설정은 그대로 둡니다.
2. 실제 테스트 전용 비공개 R2를 Production의 `STATION_RELEASE_DATA`에 바인딩합니다. Production 변수에 `STATION_CLOUD_ENV=real-station-release`, 실제 CMS hostname과 역사 ID, 모바일 origin, 통행 확인 최대 유효 분을 지정합니다. Access Team·Audience와 `STATION_ADMIN_ROLES`를 서버에 설정합니다. `VITE_STATION_RELEASE_ENABLED=true`는 CMS 빌드 설정이며 `STATION_PUBLISH_ENABLED`는 권한 검증 동안 `false`로 유지합니다.
3. CMS 관리 호스트의 편집 화면과 `/api/admin/*`를 Access로 보호합니다. 공개 경로 예외는 `/api/stations/*`에만 둡니다. 로그인 없는 모바일 기기에서 공개 current·문서·사진을 확인하고, 내부 API와 draft ZIP이 차단되는지 별도로 확인합니다. 모바일 빌드의 `VITE_STATION_CLOUD_ORIGIN`에 같은 공개 API 호스트를 설정합니다.
4. 실제 승인 기간과 자료별 근거·통행 확인을 등록해 사전 검사를 실행합니다. 게시 권한을 검증한 뒤 게시 스위치를 활성화합니다. 공개 테스트 전 iPhone Safari의 실제 QR과 8개 경로를 확인합니다. 승인 철회 및 구버전 복구를 점검합니다. 코드 롤백은 Pages의 이전 정상 배포로, 데이터 롤백은 관리자 콘솔의 이전 공개 revision으로 수행합니다.
5. 원본 CMS main의 조회 SHA는 `0ab154f17fe230188c2e0c1de16db4a43a02e297`이며 후보의 조상입니다. 배포 정책 확인 후 Fork의 `feat/cms-release-ready`를 일반 푸시로 올리고, GitHub에서 base `naomichoi510/korail-station-cms:main`, compare `t-hee/korail-station-cms:feat/cms-release-ready`로 PR을 여는 순서입니다. 변경 파일, 계약 불변, 로컬 QA 및 실제 운영 확인 결과를 PR에 첨부합니다. 원본 main 병합과 이용객 공개는 최종 승인 후 실행합니다.

Fork의 두 백업 브랜치가 아직 없으며, 자동 Preview 조건을 확인할 수 없어 이번에는 푸시를 생략하고 영구 위치에 양쪽 브랜치의 Git bundle을 생성합니다. 실제 자료·Secret·공유 R2에 접근하지 않고 작업했습니다.

## 최종 회귀와 변경 범위

- CMS 검사 `npm run verify:contract`, `npm run typecheck`, `npm run lint`, `npm run test` 및 별도 포트의 `test:e2e`·`test:e2e:release`를 실행했습니다.
- 일반 빌드, 단일 HTML Preview 빌드, 실역사 활성 빌드, Wrangler Pages Functions를 검사했습니다. 기존 모바일 클라우드 회귀는 `npm run test:cloud`로 재실행했습니다.
- 등록용 IndexedDB의 호환성은 같은 1차 주소를 사용한 격리 브라우저 저장·복원과 릴리스 후보의 기존 ZIP 회귀로 확인했습니다. 실제 관리자 브라우저 데이터는 검사하지 않았습니다.
- 변경은 CMS의 필수 입력 안내 및 검증 기록 차단, CMS 저장·Exporter·모바일 로더 연결 검사, DJN/TEST 격리 회귀와 인계 문서에 한정했습니다. CMS 릴리스 공급 코드와 모바일 저장소는 변경이 필요하지 않았습니다. v1.1 계약 파일과 기존 모바일 서버 API 응답 규격은 그대로입니다.

| 검증 | 최종 결과 |
|---|---|
| 기존 등록 서버, 새 브라우저 프로필 | Playwright 2개 통과 |
| CMS 단위 및 서버 계약 | Vitest 133개 통과 |
| CMS 전체 브라우저 | 일반 13개 및 게시 콘솔 1개 통과 |
| 실제 CMS Exporter → 모바일 로더 | 경로 8개, 동일 지점 QR, 위치 재설정용 경로, 시설 연결 및 누락 3종 확인 |
| 기존 모바일 클라우드 | 104개 통과 |
| 계약·타입·ESLint·일반·Preview·실역사 활성 빌드 | 통과. Vite 번들 용량 경고는 남았습니다. |
| Pages Functions 컴파일, 로컬 workerd/전용 R2 | 컴파일 통과. 합성 RSA 인증, 원본 ZIP, 동시 저장, 초안 비공개, 공개 게시·복구 재검증 통과 |

합성 ZIP SHA-256은 `LABX-complete.zip`의 `46a6eed3d0c55ee7b53d2b70e2c5c59e35fbff0137e7c5cd1a5c215312f357bd`와 `LABX-incomplete.zip`의 `46d0c05294df6adca447b348c7560f6bbaae0c2a2f6df5e1e666224b4892c308`입니다. 실제 이용객 배포에는 사용할 수 없습니다.

최종 릴리스 worktree는 `<로컬 경로>/korail-station-cms-release`입니다. 등록용 브랜치와 최종 후보 브랜치는 `<로컬 백업 폴더>/cms-integration-release-20261209.bundle`에 보관합니다. 등록용 서버와 주소는 종전 그대로입니다.

기능·검증 커밋은 `d1621a3d7449d3a6549e7b02b7e4f78ddbaa4263`입니다. 실제 사용 승인과 이용객 테스트 승인 자체는 완료됐습니다. 실제 대전역 ZIP, 자료별 근거·통행 확인, 지정 호스트에서의 Access·R2·공개 조회, 모바일 현장 동선 검증은 미실행입니다. 따라서 코드 병합 검토에 올릴 수 있고 Gate 3는 아직 통과하지 않았습니다.
