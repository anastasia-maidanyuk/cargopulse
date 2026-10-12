'use client';

import { ActionIcon, Group, Text, Tooltip } from '@mantine/core';
import { modals } from '@mantine/modals';
import { IconPencil, IconTrash } from '@tabler/icons-react';

interface RowActionsProps {
  onEdit?: () => void;
  onDelete?: () => void;
  deleteTitle?: string;
  deleteText?: string;
}

export function RowActions({ onEdit, onDelete, deleteTitle = 'Видалити запис?', deleteText }: RowActionsProps) {
  const confirmDelete = () =>
    modals.openConfirmModal({
      title: deleteTitle,
      children: <Text fz="sm">{deleteText ?? 'Цю дію не можна скасувати.'}</Text>,
      labels: { confirm: 'Видалити', cancel: 'Скасувати' },
      confirmProps: { color: 'red' },
      onConfirm: onDelete,
    });

  return (
    <Group gap={4} justify="flex-end" wrap="nowrap" onClick={(e) => e.stopPropagation()}>
      {onEdit && (
        <Tooltip label="Редагувати">
          <ActionIcon variant="subtle" color="gray" onClick={onEdit} aria-label="Редагувати">
            <IconPencil size={18} />
          </ActionIcon>
        </Tooltip>
      )}
      {onDelete && (
        <Tooltip label="Видалити">
          <ActionIcon variant="subtle" color="red" onClick={confirmDelete} aria-label="Видалити">
            <IconTrash size={18} />
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );
}
