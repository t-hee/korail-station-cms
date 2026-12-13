import { useState } from 'react';
import { TRANSPORT_TYPES } from '../screens/TransportScreen';
import { FACILITY_TYPES } from '../../../domain/facilityTypes';
import { CategoryList, type CategoryListItem } from './CategoryList';
import { CategoryAdd, CategoryAddMenu, CategoryNameInput, MenuItem } from './Navigation';

type Group = 'exits' | 'transport' | 'facilities';
type Props = {
  group: Group;
  items: CategoryListItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** type: 교통수단은 TransportType, 편의시설은 모바일 고정 slug입니다. */
  onCreate: (name: string, type?: string) => boolean | void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onReorder: (ids: string[]) => void;
};

/** 시안의 추가 방식과 하위 목록 조작을 데모·실제 관리자 화면에서 공유합니다. */
export function CategoryNavigation({ group, selectedId, onCreate, ...list }: Props) {
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const [creating, setCreating] = useState<{ initial: string; type?: string } | null>(null);
  const exits = group === 'exits';
  // 이미 등록한 편의시설 유형은 다시 만들지 않도록 목록에서 뺍니다.
  const facilityTypes = FACILITY_TYPES.filter(type => !list.items.some(item => item.id === type.id));
  return <CategoryList {...list} unit={exits ? '출입구' : '분류'} selectedId={creating ? null : selectedId}>
    {creating && <CategoryNameInput initial={creating.initial} label={exits ? '새 출입구 이름' : '새 분류 이름'} submitOnBlur={false}
      onSubmit={name => {
        if (onCreate(name, creating.type) === false) return false;
        setCreating(null);
      }} onCancel={() => setCreating(null)} />}
    {group === 'transport' ? <CategoryAddMenu label="추가" open={typeMenuOpen} onOpenChange={setTypeMenuOpen}>
      {TRANSPORT_TYPES.map(type => <MenuItem key={type.type} title={type.title} description={type.description} onClick={() => {
        setTypeMenuOpen(false);
        setCreating({ initial: type.newName, type: type.type });
      }} />)}
    </CategoryAddMenu> : group === 'facilities' ? <CategoryAddMenu label="추가" menuLabel="어떤 편의시설인가요?" open={typeMenuOpen} onOpenChange={setTypeMenuOpen}>
      {facilityTypes.map(type => <MenuItem key={type.id} title={type.ko} description={type.id} onClick={() => {
        setTypeMenuOpen(false);
        setCreating({ initial: type.ko, type: type.id });
      }} />)}
      {!facilityTypes.length && <li role="none" className="menu-item__desc t-caption-11-regular">모든 편의시설 유형이 등록되어 있어요.</li>}
    </CategoryAddMenu> : <CategoryAdd label="추가" onClick={() => setCreating({ initial: '새 출입구' })} />}
  </CategoryList>;
}
