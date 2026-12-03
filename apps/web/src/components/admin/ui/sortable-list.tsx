'use client';

import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  MouseSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useTranslations } from 'next-intl';
import { type ReactNode, useId } from 'react';

import { Button } from './button';
import { cx } from './cx';
import rowStyles from './row-list.module.scss';
import styles from './sortable-list.module.scss';

interface Props<T extends { id: string }> {
  items: T[];
  /** Called with the full new order of ids. */
  onReorder: (ids: string[]) => void;
  renderItem: (item: T) => ReactNode;
  /** Accessible name of an item, used by the move buttons. */
  itemLabel: (item: T) => string;
  disabled?: boolean;
  /** Show the ↑ / ↓ buttons (default true); a screen may show them only in a reorder mode. */
  showMoveButtons?: boolean;
}

/**
 * Vertical list ordered by drag-and-drop (mouse and keyboard) and by ↑ / ↓ buttons.
 * Touch devices use the buttons only: dragging in a long list fights with scrolling (spec §9.1).
 */
export function SortableList<T extends { id: string }>({
  items,
  onReorder,
  renderItem,
  itemLabel,
  disabled,
  showMoveButtons = true,
}: Props<T>) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  // Stable id for dnd-kit's aria-describedby: its default global counter differs between
  // the server render and hydration, which causes a hydration mismatch.
  const dndId = useId();
  const ids = items.map((i) => i.id);
  const move = (from: number, to: number) => onReorder(arrayMove(ids, from, to));

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    move(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
  };

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={disabled}>
        <ul className={rowStyles.list}>
          {items.map((item, index) => (
            <SortableRow
              key={item.id}
              id={item.id}
              label={itemLabel(item)}
              canMoveUp={!disabled && index > 0}
              canMoveDown={!disabled && index < items.length - 1}
              showMoveButtons={showMoveButtons}
              onMoveUp={() => move(index, index - 1)}
              onMoveDown={() => move(index, index + 1)}
            >
              {renderItem(item)}
            </SortableRow>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function SortableRow(props: {
  id: string;
  label: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  showMoveButtons: boolean;
  children: ReactNode;
}) {
  const t = useTranslations('admin.sortable');
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: props.id });
  return (
    <li
      ref={setNodeRef}
      className={cx(rowStyles.row, styles.row)}
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        className={styles.dragHandle}
        aria-label={t('drag', { item: props.label })}
        {...attributes}
        {...listeners}
      >
        ⋮⋮
      </button>
      <div className={rowStyles.content}>{props.children}</div>
      {props.showMoveButtons && (
        <div className={styles.moveButtons}>
          <Button
            size="sm"
            icon
            onClick={props.onMoveUp}
            disabled={!props.canMoveUp}
            aria-label={t('moveUp', { item: props.label })}
          >
            ↑
          </Button>
          <Button
            size="sm"
            icon
            onClick={props.onMoveDown}
            disabled={!props.canMoveDown}
            aria-label={t('moveDown', { item: props.label })}
          >
            ↓
          </Button>
        </div>
      )}
    </li>
  );
}
