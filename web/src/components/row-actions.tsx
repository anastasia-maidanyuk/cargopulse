'use client';

import { ActionIcon, Group, Text, Tooltip } from '@mantine/core';
import { modals } from '@mantine/modals';
import { IconPencil, IconTrash } from '@tabler/icons-react';
import { t } from '@/lib/i18n';

interface RowActionsProps {
  onEdit?: () => void;
  onDelete?: () => void;
  deleteTitle?: string;
  deleteText?: string;
}

export function RowActions({ onEdit, onDelete, deleteTitle = t('Видалити запис?'), deleteText }: RowActionsProps) {
  const confirmDelete = () =>
    modals.openConfirmModal({
      title: deleteTitle,
      children: <Text fz="sm">{deleteText ?? t('Цю дію не можна скасувати.')}</Text>,
      labels: { confirm: t('Видалити'), cancel: t('Скасувати') },
      confirmProps: { color: 'red' },
      onConfirm: onDelete,
    });

  return (
    <Group gap={4} justify="flex-end" wrap="nowrap" onClick={(e) => e.stopPropagation()}>
      {onEdit && (
        <Tooltip label={t('Редагувати')}>
          <ActionIcon variant="subtle" color="gray" onClick={onEdit} aria-label={t('Редагувати')}>
            <IconPencil size={18} />
          </ActionIcon>
        </Tooltip>
      )}
      {onDelete && (
        <Tooltip label={t('Видалити')}>
          <ActionIcon variant="subtle" color="red" onClick={confirmDelete} aria-label={t('Видалити')}>
            <IconTrash size={18} />
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );
}
