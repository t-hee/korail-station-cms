# CMS 통합 1차와 데이터 등록 인계

2026-12-09, 한국 시간

## 1. 범위와 Git 기준

별도 worktree `<임시 경로>/korail-cms-integration-20261209`의 `feat/cms-integration`에서 작업했습니다. CMS의 기존 체크아웃과 모바일 저장소를 편집하지 않았습니다.

| 참조 | SHA |
|---|---|
| Fork `feat/cloud-sync` | `5b559b88746f45ab0a1807b595be392b78d63fed` |
| 원본 `ui/redesign-01` | `b8eefbc0632777433d9e56eee39f2520ccffbc64` |
| 공통 조상 | `0ab154f17fe230188c2e0c1de16db4a43a02e297` |
| 층 기능 PR #8 | `5bec59dd04d19f316791d0cf64d0537bd5f5b7dc`, 신규 UI의 조상 |
| 통합 병합 | `f9996a1e38d5c4ae7ccf57841c5b3988a800500e` |
| 기능 및 회귀 검사 | `783836171991f487bb9f5fd3596bbff8a505baba` |

신규 UI와 cloud-sync의 고유 커밋은 각각 18개와 3개였습니다. 병합 시 `.gitignore`에서 로컬 Secret과 지도 미리보기 복사본에 대한 양쪽 제외 규칙을 모두 유지했습니다. 원격 UI에서 들어온 공백 오류 세 곳을 정리했습니다. 별도 지도 편집기 PR #1은 참고만 했습니다.

- [원본 관리자 UI 브랜치](https://github.com/naomichoi510/korail-station-cms/tree/ui/redesign-01)
- [층 기능 PR #8](https://github.com/naomichoi510/korail-station-cms/pull/8)
- [Fork cloud-sync 브랜치](https://github.com/t-hee/korail-station-cms/tree/feat/cloud-sync)
- [별도 지도 편집기 PR #1](https://github.com/naomichoi510/wayfinding-map-editor/pull/1)

Gate 1과 Gate 2는 로컬 브라우저 검증을 통과했습니다. 실제 자료의 등록은 시작할 수 있습니다. Gate 3은 실제 자료·승인·운영 경로 검증을 기다립니다.

## 2. 데이터 등록 시작

```sh
cd <임시 경로>/korail-cms-integration-20261209
npm run dev -- --host 127.0.0.1 --port 49181 --strictPort
```

`http://127.0.0.1:49181/`을 같은 브라우저 프로필에서 엽니다. IndexedDB는 프로필과 출처에 귀속됩니다. 주소를 바꾸거나 데이터 삭제·재설치 전에 ZIP을 승인된 위치로 내려받으세요. 임시 worktree와 브라우저 저장소의 장기 보관은 별도 ZIP으로 대체합니다.

1. **기본정보**에서 확정한 역사 ID를 사용합니다. 기존 DJN 3층 지도와 축척은 사전 탑재한 검토용 지도입니다. 실제 ID와 지도 출처, 축척 근거는 등록 담당자가 확인합니다. 역 이름과 운영시간은 확인한 한·영 자료로 입력합니다.
2. **층·지도**에서 층 번호와 한·영 이름, 안전한 SVG를 등록합니다. 확인한 축척과 근거를 입력하세요. 실제 평면도 원본과 내부 문서는 승인된 별도 저장소에 보관합니다. SVG에 `style`, 외부 리소스, 능동 콘텐츠가 있으면 검사에서 중단됩니다. 외부 폰트·이미지·CSS를 제거하고 필요한 표현을 정적 도형과 허용되는 SVG 표현 속성으로 옮겨 다시 내보냅니다. 동일한 viewBox라도 지도 파일이 바뀌면 노드·구간·연결된 QR/목적지의 검증과 환산 거리를 다시 확인합니다.
3. **길안내 편집**에서 지도 위에 지점을 찍고 이름과 역할을 설정합니다. 하나의 지점에 QR과 목적지 역할을 함께 등록할 수 있습니다. 출발 지점에서 도착 지점 순으로 구간을 등록합니다. 반대 방향은 실제 통행 방향이 확인된 경우에만 별도로 등록합니다. 층간 이동은 두 층에 이동수단 지점을 찍은 다음 출발 지점에서 도착 지점과 연결 종류를 직접 선택합니다. 층간 거리는 실측 근거와 함께 해당 방향 구간에 입력합니다.
4. 각 방향 구간의 **안내**에서 사진과 한·영 사진 설명, 사진 위 화살표, 제목, 촬영 요구, 안내 문구를 입력합니다. 선택 랜드마크나 노드 좌표 숫자 직접 편집은 **호환 편집 열기**에서 사용할 수 있습니다. 두 편집기는 같은 역사 초안을 사용합니다. 필요한 입력이 비면 구간 카드에 미완성으로 표시됩니다. 안내 입력이 끝나도 운영 승인과 경로 검증 상태는 별개입니다.
5. **QR·목적지·메뉴**에서 고유 QR ID를 등록된 출발 지점에 연결합니다. 여러 QR이 같은 출발 지점을 가리킬 수 있습니다. 목적지를 도착 지점에 연결하고 카테고리와 목적지 메뉴를 등록합니다. 카테고리, 목적지, 노드에 연결이 남으면 연결을 먼저 해제해야 삭제할 수 있습니다. 기존 도구·내용·준비 중 메뉴의 자료와 의미는 유지합니다.
6. 각 입력의 적용 버튼으로 작업본을 갱신합니다. 편집한 초안은 자동으로 저장되며 상단 **저장**으로 즉시 저장을 요청할 수 있습니다. 성공 메시지는 IndexedDB 커밋 후 표시합니다. 저장 실패 시 현재 편집 상태에서 수동 재시도하거나 ZIP을 백업하세요. 두 탭이 같은 역사 초안을 열고 편집하면 오래된 작업의 저장을 거부합니다.
7. **백업·클라우드**에서 저장한 초안을 ZIP으로 내보냅니다. 가져오기에서는 구조와 지도·사진 바이트를 확인한 뒤 역사와 수량을 검토합니다. 이미 있는 역사일 경우 먼저 기존 ZIP을 보존한 뒤 덮어쓰기 여부를 확인합니다. 진단용 JSON에는 지도·사진이 없습니다.
8. 인증된 클라우드 환경에서는 현재 revision을 확인합니다. 다른 저장본이 있으면 서버 ZIP을 받아 로컬 ZIP과 비교하고 필요할 때만 명시적으로 덮어쓰기를 승인합니다. 경합으로 409가 발생하면 자동 저장을 재시도하지 않습니다. 서버 초안을 복원하려면 서버 ZIP을 내려받은 뒤 기존 가져오기 확인 화면을 거칩니다. 미승인 실제 지도·사진은 로컬 초안과 승인된 오프라인 전달 절차에서만 취급하세요.

## 3. 모바일 담당 인계

v1.1 계약 원본과 ZIP 레이아웃은 그대로입니다. 승인된 전달 채널로 내보낸 ZIP을 넘기면서 CMS Git SHA, 역사 ID, draft revision, ZIP SHA-256, 확인할 QR ID·목적지 ID, 기대 방향 구간·층 전환, 계측 근거를 함께 기록합니다. 자료는 Git, 채팅 첨부, 테스트 로그에 올리지 않습니다.

모바일 검증 환경에서 아래를 실행하고 `http://127.0.0.1:4188/dev/cms`에 ZIP을 올립니다. CMS 초안 입력과 별개로 모바일 공통 엔진의 `draft-preview`에서 실제 작업본을 검증합니다.

```sh
npm run dev:test-station -- --port 4188 --strictPort
```

검증 대상은 9·10번 승강장의 고유 QR별 동일 출발 지점, 2층 성심당, 물품보관소 1~3, 맞이방 QR 위치 재설정입니다. 출발, 경유지, 도착의 실제 식별자는 담당자가 확정합니다. 정방향과 반대 방향, 층간 거리와 접근성 조건, 경로 전체의 사진·화살표·한영 안내를 확인합니다. 맞이방 QR 재설정 시 같은 목적지를 유지하는 모바일 동선도 실제 자료로 검증해야 합니다. ZIP 검증과 현장 재스캔은 각각 별도 결과로 기록합니다.

모바일 자동 검사는 `npm run test:core`, `npm run test:cms`, `npm run test:ui-contract`입니다. 4188 포트를 사용하는 수동 검증 서버는 `test:cms` 전에 종료합니다. `verify:cms-exporter`는 과거 고정 CMS 커밋 전용이므로 이번 통합 ZIP에는 업로드 검증을 적용합니다. 공통 경로 엔진은 이번 CMS에 복제하지 않았습니다. 호환 화면의 TEST 미리보기는 합성 fixture 표시만 담당합니다.

## 4. Gate 3 차단 요소와 다음 순서

| 우선순위 | 차단 요소 | 다음 조치와 담당 |
|---|---|---|
| P0 | 실제 지도·방향성·QR 설치 위치·사진·근거가 작업공간과 현장에서 미검증 | 자료 담당자가 역사 ID, 1~3층 안전한 SVG, 실제 지점·구간, 거리, 사진 사용 근거를 확정하고 등록 |
| P0 | 실제 작업본의 공통 경로 엔진과 iPhone 현장 QR 동선 미검증 | 모바일 담당자가 ZIP 오프라인 검증을 수행한 후 승인된 현장 검수 |
| P0 | 인증된 staging은 TEST 관리자 초안만 허용 | 운영 담당자가 실제 역사 전용 환경, Access 역할 분리, 사용자 공개 대상, 클라우드 저장 승인 경로를 결정 |
| P0 | 현재 운영 엔트리의 미디어 감사와 신선한 통행 통제 제공자 미연결 | 운영 담당자가 승인 정책과 제공자를 확정하고 모바일 공개 로더까지 검증. 이 연결 전에 실제 이용객에게 안내를 제공할 수 없음 |
| P1 | 지도 편집기 iframe 대신 검사를 통과한 SVG 파일 등록 경로 사용 | 지도 담당자가 지원되는 정적 SVG로 재내보내기. 편집기 완전 통합은 후속 |

실제 자료의 로컬 입력·검증과 Gate 3의 운영 환경 준비를 병행할 수 있습니다. 사용자 테스트용 배포 및 공개 사용은 P0 해소 후 별도 승인에서 진행합니다.

## 5. 검증과 변경 기록

기준 브랜치에서 `npm ci --no-audit --no-fund`, `npm run verify:contract`, `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`를 실행했습니다. 비교 기준은 Vitest 105개, 브라우저 8개입니다. 기본 포트 5173은 기존 프로세스가 사용 중이어서 별도 49181 포트로 확인했습니다. 샌드박스의 localhost bind EPERM은 테스트 서버만 승인된 재실행으로 해소했습니다.

| 통합 후 실행 명령 | 결과 |
|---|---|
| `npm run verify:contract` | 1.1 패키지 검증 통과, 기술 기준 승인 유지. 운영 미승인 |
| `npm run typecheck`, `npm run lint` | 각각 통과 |
| `npm run test` | 13개 파일, 117개 통과, 실패 0 |
| `CMS_E2E_PORT=49181 npm run test:e2e -- --workers=2` | 11개 통과, 실패 0 |
| `npm run build`, `npm run build:preview` | 각각 통과. Vite 번들 크기 경고 있음 |
| `git diff --cached --check`, 계약 Git 트리 비교 | 통과. `contract/v1.1/` 경로·바이트 동일 |

기존 브라우저 검사 8개의 검증 조건을 보존했습니다. 호환 편집 진입점을 명시하고 양방향이 필요한 테스트에서는 반대 방향 추가를 직접 선택합니다. 과거 지도 교체 테스트의 축척 보존 기대는 계약의 재검증 규칙에 따라 변경했습니다. 신규 검사에는 실제 앱과 합성 미리보기 분리, 층 및 SVG 관리, 단방향·층간 구간·실측 근거, 사진·화살표·한영 안내, 복수 QR, 목적지 참조, ZIP과의 왕복, 저장 실패 및 탭 간 충돌이 들어 있습니다. 클라우드 검사는 응답을 브라우저에서 대체해 기존 인증 요청 설정과 CAS 헤더, 서버 ZIP 확인, 401·409, 저장 성공과 운영 게시 차단을 확인했습니다.

독립 검토에서 확인한 지도 교체 검증과 축척 초기화, 노드 삭제 실패 시 구간 보호, 독립 방향 삭제 및 층간 종류와 실측 근거 문제를 수정했습니다. 기존 합성 미리보기와 지도 편집기 복사본은 별도 경로에 보존했고 실제 관리 화면과 배포 번들에서 iframe 및 메시지 수신기를 연결하지 않았습니다.

실제 Access 세션, 인증된 Preview의 API 및 R2, Cloudflare 환경 변경, Secret 열람, 실제 역사 데이터·Drive 사진 등록, 모바일 저장소 변경, 원격 푸시·PR·배포는 실행하지 않았습니다.

## 6. 변경 파일 목록

```text
M	.gitignore
A	docs/work-log/floor-commands.md
A	docs/work-log/ui-redesign-01.md
M	playwright.config.ts
M	src/app/App.tsx
M	src/cloud/CloudSyncPanel.tsx
M	src/cloud/client.ts
A	src/domain/editor/assets.ts
M	src/domain/editor/commands.ts
A	src/domain/editor/floors.ts
M	src/domain/editor/photos.ts
M	src/exchange/stationZip.ts
M	src/storage/indexedDbRepository.ts
A	src/ui/admin/AdminShell.tsx
A	src/ui/admin/LiveAdmin.tsx
A	src/ui/admin/LiveFloors.tsx
A	src/ui/admin/LiveRecords.tsx
A	src/ui/admin/assets/korail-logo.svg
A	src/ui/admin/components.css
A	src/ui/admin/components/Button.tsx
A	src/ui/admin/components/CategoryList.tsx
A	src/ui/admin/components/ConfirmDelete.tsx
A	src/ui/admin/components/Controls.tsx
A	src/ui/admin/components/Dropdown.tsx
A	src/ui/admin/components/FloorModal.tsx
A	src/ui/admin/components/FloorRows.tsx
A	src/ui/admin/components/GroupHeader.tsx
A	src/ui/admin/components/Module.tsx
A	src/ui/admin/components/Navigation.tsx
A	src/ui/admin/components/Photo.tsx
A	src/ui/admin/components/RouteMap.tsx
A	src/ui/admin/components/Table.tsx
A	src/ui/admin/components/Tooltip.tsx
A	src/ui/admin/data/exitView.ts
A	src/ui/admin/data/facilityView.ts
A	src/ui/admin/data/itemRow.ts
A	src/ui/admin/data/routeView.ts
A	src/ui/admin/icons.tsx
A	src/ui/admin/live.css
A	src/ui/admin/preview/index.html
A	src/ui/admin/preview/main.tsx
A	src/ui/admin/preview/vendor/map-editor.html
A	src/ui/admin/screens/CategoryTable.tsx
A	src/ui/admin/screens/ExitScreen.tsx
A	src/ui/admin/screens/FacilitiesScreen.tsx
A	src/ui/admin/screens/FloorListScreen.tsx
A	src/ui/admin/screens/HomeScreen.tsx
A	src/ui/admin/screens/MapEditScreen.tsx
A	src/ui/admin/screens/RouteEditScreen.tsx
A	src/ui/admin/screens/TransportScreen.tsx
A	src/ui/admin/tokens.css
M	src/ui/panels/FloorPanel.tsx
M	src/ui/workspace/useAssetUrls.ts
M	src/ui/workspace/usePersistence.ts
M	tests/e2e/djn-map.spec.ts
M	tests/e2e/helpers.ts
A	tests/e2e/live-admin.spec.ts
A	tests/e2e/live-cloud.spec.ts
M	tests/e2e/stage-b.spec.ts
M	tests/e2e/stage-c.spec.ts
A	tests/unit/floors.test.ts
A	tests/unit/live-records.test.ts
M	tests/unit/repository.test.ts
M	README.md
A	docs/work-log/cms-integration-2026-12-09.md
```
