# DJN 현장 시험 텍스트 안내 및 서버 초안 복구

공개 문서 생성 시 알려진 임시 이미지 해시에 일치하는 사진과 그 사진의 화살표를 제외한다. 승인된 안내 문구 및 방향 간선 revision은 원본 그대로 사용한다. 시험 기간에 DJN-D004와 그 목적지로만 쓰는 도착 사진을 공개 범위에서 제외한다. 원본 초안 및 정식 게시와 계약 v1.1은 보존한다. 실제 사진·지도는 기존 승인과 바이트 검사를 거친다.

CMS 백업·클라우드에서 독립된 DJN 시험 검증·게시 영역의 서버 초안과 공개 revision 확인을 누르면 현재 시험 서버 revision과 증빙을 불러온다. 기존 유효 기록은 같은 revision에서 공개 자산의 ID, revision, 해시, 사용 승인 근거를 대조한 후 활용한다. 통행 상태가 바뀐 구간만 수정하며 만료 또는 갱신 기간 연장에는 전 구간 현장 재확인이 필요하다. 등록 자료가 바뀌어 개별 검토가 필요하면 사전 검사에 남은 항목만 선택하고 실제 근거로 일괄 적용한다. 새 revision의 미디어와 통행 기록을 자동 생성하지 않는다.

r1350의 로컬 서버 ZIP에는 게시 투영만 적용해 지점 30개, 구간 41개, QR 3개를 보존하고 목적지 3개와 실사진 31장을 공급하는 것을 확인했다. 임시 이미지 13개는 제외했다. 합성 통제 조건에서 아홉 경로를 검증했다. 실제 운영 R2, 통행 기록 및 미디어 승인 기록은 변경하지 않았다.

실행한 검사 명령은 npm run typecheck, npm run test, npm run lint, npm run verify:contract, npm run test:e2e:pilot, npm run test:e2e:release, CMS·모바일 Production 빌드 및 Pages Functions 컴파일이다. 모바일 소스 기준은 vendor/mobile-station/source.json의 pilotCommit을 따른다. 현장 시험 소비기는 CMS 공개 변경에 앞서 배포한다.
