import type { ReactNode } from 'react';
import './tokens.css';
import './components.css';
import { CategoryNavigation } from './components/CategoryNavigation';
import { NavItem, SubNav, TopBar } from './components/Navigation';
import { IconFlag, IconInfo, IconRoute, IconStar } from './icons';
import type { TransportType } from './screens/TransportScreen';

export type AdminMenu = 'home' | 'exits' | 'transport' | 'facilities';

export interface NavCategory {
  id: string;
  name: string;
  count: number;
}

export interface AdminShellProps {
  menu: AdminMenu;
  openMenus: ReadonlySet<AdminMenu>;
  onMenu: (m: AdminMenu) => void;
  /** 출입구 목록 (count = 연결된 버스·주차장 + 주변 가볼만한 곳 수) */
  exits: NavCategory[];
  onCreateExit: (name: string) => void;
  facilityCategories: NavCategory[];
  transportCategories: NavCategory[];
  selectedCategoryId: string | null;
  onCategory: (menu: AdminMenu, id: string) => void;
  onCreateFacilityCategory: (name: string) => void;
  /** 교통수단 분류 추가: 유형 고르기 → 이름 입력 → Enter */
  onCreateTransportCategory: (type: TransportType, name: string) => void;
  /** 세 목록 공통: 이름 변경 · 삭제 · 순서 변경 */
  onRenameCategory: (menu: AdminMenu, id: string, name: string) => void;
  onDeleteCategory: (menu: AdminMenu, id: string) => void;
  onReorderCategories: (menu: AdminMenu, ids: string[]) => void;
  saveLabel: string;
  saveError?: boolean;
  unsavedCount: number;
  onSave: () => void;
  onBackup: () => void;
  /** 로고를 누르면 기본정보로 */
  onHome?: () => void;
  /** 지도 편집 화면처럼 왼쪽 메뉴 없이 본문이 화면을 꽉 채울 때 (Figma 558:7599) */
  fullBleed?: boolean;
  children: ReactNode;
}

/** 공통 레이아웃: Top Bar + Sub Nav(MENU · 기본정보 · 출입구 · 교통수단 · 편의시설 분류) + 콘텐츠 */
export function AdminShell(p: AdminShellProps) {
  const groups = [
    { id: 'exits', label: '출입구', icon: <IconFlag />, items: p.exits, create: p.onCreateExit },
    { id: 'transport', label: '교통수단', icon: <IconRoute />, items: p.transportCategories,
      create: (name: string, type?: string) => { if (type) p.onCreateTransportCategory(type as TransportType, name); } },
    { id: 'facilities', label: '편의시설 분류', icon: <IconStar />, items: p.facilityCategories, create: p.onCreateFacilityCategory },
  ] as const;
  return (
    <div className="adm adm-page">
      <TopBar saveLabel={p.saveLabel} saveError={p.saveError ?? false} unsavedCount={p.unsavedCount} onSave={p.onSave} onBackup={p.onBackup} {...(p.onHome ? { onHome: p.onHome } : {})} />
      {p.fullBleed ? (
        <main className="adm-full">{p.children}</main>
      ) : (
        <div className="adm-body">
          <SubNav>
            <NavItem icon={<IconInfo />} label="기본정보" active={p.menu === 'home'} onClick={() => p.onMenu('home')} />
            {groups.map(({ id, label, icon, items, create }) => <div key={id}>
              <NavItem icon={icon} label={label} expandable open={p.openMenus.has(id)} onClick={() => p.onMenu(id)} />
              {p.openMenus.has(id) && <CategoryNavigation group={id} items={items}
                selectedId={p.menu === id ? p.selectedCategoryId : null}
                onSelect={itemId => p.onCategory(id, itemId)} onCreate={create}
                onRename={(itemId, name) => p.onRenameCategory(id, itemId, name)}
                onDelete={itemId => p.onDeleteCategory(id, itemId)}
                onReorder={ids => p.onReorderCategories(id, ids)} />}
            </div>)}
          </SubNav>
          <main className="adm-main">{p.children}</main>
        </div>
      )}
    </div>
  );
}
