import { useEffect, useRef, useState, type ReactNode } from 'react';
import logoUrl from '../assets/korail-logo.svg';
import { IconCheckCircle14, IconChevronDown14, IconPlus14 } from '../icons';
import { Button } from './Button';

/** Figma `Save State` — "이 브라우저에 저장됨 HH:MM" */
export function SaveState({ label, error = false }: { label: string; error?: boolean }) {
  return (
    <span className={`save-state t-label-12-regular${error ? ' save-state--error' : ''}`} role="status">
      {!error && <IconCheckCircle14 />}
      {label}
    </span>
  );
}

/** Figma `Top Bar` — 로고 + 제목 / (저장 안 된 변경 N건) 저장 상태 · 저장 · 백업 */
export function TopBar({ saveLabel, saveError = false, unsavedCount, onSave, onBackup, onHome, onBack }: { saveLabel: string; saveError?: boolean; unsavedCount: number; onSave: () => void; onBackup: () => void; onHome?: () => void; onBack?: () => void }) {
  return (
    <header className="top-bar">
      {onHome ? (
        // 로고를 누르면 첫 화면(기본정보)으로
        <button type="button" className="top-bar__brand top-bar__brand--link" aria-label="기본정보로 가기" onClick={onHome}>
          <img src={logoUrl} alt="KORAIL" />
          <span className="top-bar__title">길안내 관리자 시스템</span>
        </button>
      ) : (
        <div className="top-bar__brand">
          <img src={logoUrl} alt="KORAIL" />
          <span className="top-bar__title">길안내 관리자 시스템</span>
        </div>
      )}
      <div className="top-bar__actions">
        {onBack && <Button size="s" variant="secondary" onClick={onBack}>기본정보로 돌아가기</Button>}
        {unsavedCount > 0 && (
          <span className="unsaved-badge t-label-12-bold">
            <span className="dot" />
            저장 안 된 변경 {unsavedCount}건
          </span>
        )}
        <SaveState label={saveLabel} error={saveError} />
        {/* 명세 순서는 백업 → 저장이지만 Figma 화면(558:7003)은 저장 → 백업 순서라 Figma를 따릅니다. */}
        <Button variant="primary" size="m" onClick={onSave} disabled={unsavedCount === 0} style={{ width: 103 }}>
          저장
        </Button>
        <Button variant="secondary" size="s" onClick={onBackup}>
          백업
        </Button>
      </div>
    </header>
  );
}

/** Figma `Nav Item` */
export function NavItem({ icon, label, open = false, active = false, expandable = false, disabled = false, onClick }: { icon: ReactNode; label: string; open?: boolean; active?: boolean; expandable?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`nav-item t-body-13-medium${open ? ' nav-item--open' : ''}${active ? ' nav-item--active' : ''}`} aria-expanded={expandable ? open : undefined} aria-current={active ? 'page' : undefined} disabled={disabled} onClick={onClick}>
      {icon}
      <span className="nav-item__label">{label}</span>
      {expandable && <IconChevronDown14 />}
    </button>
  );
}

/** Figma `Category Item` — 끌기 손잡이 + 이름 + 개수 */
export function CategoryItem({ name, count, selected, reorderable = true, onClick }: { name: string; count: number; selected: boolean; reorderable?: boolean; onClick: () => void }) {
  return (
    <li>
      <button type="button" className={`category-item t-body-13-medium${selected ? ' category-item--selected' : ''}`} aria-current={selected ? 'page' : undefined} onClick={onClick}>
        {reorderable && <span className="category-item__handle" aria-hidden="true">⋮⋮</span>}
        <span className="category-item__name">{name}</span>
        <span className="category-item__count t-label-12-medium">{count}</span>
      </button>
    </li>
  );
}

export function CategoryAdd({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <li>
      <button type="button" className="category-add t-label-12-medium" onClick={onClick}>
        <IconPlus14 />
        {label}
      </button>
    </li>
  );
}

/** Figma `Sub Nav` — MENU + 메뉴 4개 */
export function SubNav({ children, label = '메뉴' }: { children: ReactNode; label?: string }) {
  return (
    <nav className="sub-nav" aria-label={label}>
      <p className="sub-nav__menu t-body-14-bold">MENU</p>
      {children}
    </nav>
  );
}

/** Figma `Page Title` — 제목 + 개수 배지 (+ 분류 ID) */
export function PageTitle({ title, count, code }: { title: string; count?: number; code?: string }) {
  return (
    <div className="page-title">
      <h1 className="t-heading-24-bold" style={{ margin: 0 }}>{title}</h1>
      {count !== undefined && <span className="page-title__count t-label-12-bold">{count}</span>}
      {code && <span className="page-title__code t-label-12-regular">{code}</span>}
    </div>
  );
}

/** Figma `Menu Item` — 제목 + 설명 (Tone=Danger는 빨간 글자) */
export function MenuItem({ title, description, danger = false, onClick }: { title: string; description?: string; danger?: boolean; onClick: () => void }) {
  return (
    <li>
      <button type="button" role="menuitem" className={`menu-item${danger ? ' menu-item--danger' : ''}`} onClick={onClick}>
        <span className="menu-item__title t-body-13-bold">{title}</span>
        {description && <span className="menu-item__desc t-caption-11-regular">{description}</span>}
      </button>
    </li>
  );
}

/** 사이드바 `+ 추가` 오른쪽에 표시하는 교통수단 유형 메뉴 */
export function CategoryAddMenu({ label, menuLabel = '어떤 교통수단인가요?', open, onOpenChange, children }: { label: string; menuLabel?: string; open: boolean; onOpenChange: (v: boolean) => void; children: ReactNode }) {
  const ref = useRef<HTMLLIElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0, maxHeight: 0 });
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector('button')?.focus();
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onOpenChange(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onOpenChange(false);
        trigger.current?.focus();
      }
    };
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && !menu.current?.contains(e.target)) onOpenChange(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, onOpenChange]);
  return (
    <li className="category-add-wrap" ref={ref}>
      <button ref={trigger} type="button" className="category-add t-label-12-medium" aria-haspopup="menu" aria-expanded={open}
        onClick={e => {
          const rect = e.currentTarget.getBoundingClientRect();
          const top = Math.max(8, Math.min(rect.top, window.innerHeight - 224));
          // 편의시설 유형처럼 항목이 많으면 화면 안에서 목록만 스크롤합니다.
          setPosition({ left: Math.max(8, Math.min(rect.right + 8, window.innerWidth - 256)), top, maxHeight: Math.max(160, window.innerHeight - top - 8) });
          onOpenChange(!open);
        }}>
        <IconPlus14 />
        {label}
      </button>
      {open && (
        <ul ref={menu} className="menu menu--category-type" style={{ ...position, overflowY: 'auto' }} role="menu" aria-label={menuLabel}>
          {/* 명세의 메뉴 제목 "어떤 교통수단인가요?"는 Figma 화면(558:7539)에 없어 화면에는 표시하지 않고 접근성 이름으로만 둡니다. */}
          {children}
        </ul>
      )}
    </li>
  );
}

/** 새 분류 이름 입력 (텍스트 전체 선택, Enter 확정, Esc 취소) */
export function CategoryNameInput({ initial, onSubmit, onCancel, count = 0, label = '새 분류 이름', submitOnBlur = true }: {
  initial: string; onSubmit: (name: string) => boolean | void; onCancel: () => void; count?: number; label?: string; submitOnBlur?: boolean;
}) {
  const [v, setV] = useState(initial);
  const done = useRef(false);
  const finish = (fn: () => void | boolean) => {
    if (done.current) return;
    done.current = true;
    if (fn() === false) done.current = false;
  };
  return (
    <li>
      <div className="category-item category-item--adding category-item--selected t-body-13-medium">
        <span className="category-item__handle" aria-hidden="true">⋮⋮</span>
        <input
          className="category-item__input"
          aria-label={label}
          value={v}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && v.trim()) finish(() => onSubmit(v.trim()));
            if (e.key === 'Escape') finish(onCancel);
          }}
          onBlur={() => finish(() => (submitOnBlur && v.trim() ? onSubmit(v.trim()) : onCancel()))}
        />
        <span className="category-item__count t-label-12-medium">{count}</span>
      </div>
    </li>
  );
}
