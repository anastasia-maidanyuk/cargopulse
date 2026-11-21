'use client';

import { Badge, Button, FileButton, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCamera } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { PROOF_STATUS } from '@/lib/labels';
import { notifyError } from '@/lib/notify';
import type { Proof } from '@/lib/types';

const MAX_BYTES = 10 * 1024 * 1024;

export const ProofStatusBadge = ({ proof }: { proof: Proof }) => {
  const issues = proof.aiResult?.issues?.filter(Boolean) ?? [];
  const badge = (
    <Badge variant="light" color={PROOF_STATUS[proof.status].color} leftSection={<IconCamera size={12} />}>
      {PROOF_STATUS[proof.status].label}
    </Badge>
  );
  const hint = proof.status === 'rejected' ? proof.reviewComment || issues.join('; ') : issues.join('; ');
  return hint ? <Tooltip label={hint} multiline w={260}>{badge}</Tooltip> : badge;
};

/** Photo of the signed waybill; on a phone the browser offers the camera or the gallery. */
export function ProofUpload({ orderId, label = 'Фото ТТН', onDone }: { orderId: string; label?: string; onDone?: () => void }) {
  const queryClient = useQueryClient();
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('photo', file);
      return api<Proof>(`/orders/${orderId}/proofs`, { method: 'POST', body: form });
    },
    onSuccess: (proof) => {
      queryClient.invalidateQueries({ queryKey: ['proofs'] });
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      if (proof.status === 'pending') {
        notifications.show({
          color: 'indigo',
          title: 'Фото завантажено',
          message: 'Триває автоматична перевірка накладної. Результат надійде сповіщенням',
        });
      } else if (proof.status === 'approved') {
        notifications.show({ color: 'green', title: 'Фото підтверджено', message: 'Накладну перевірено автоматично, доставку зараховано' });
      } else {
        notifications.show({
          color: 'orange',
          title: 'Фото передано менеджеру',
          message: proof.aiResult?.issues?.join('; ') || 'Автоматична перевірка не підтвердила документ',
          autoClose: 8000,
        });
      }
      onDone?.();
    },
    onError: (e) => notifyError(e),
  });

  const pick = (file: File | null) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      notifications.show({ color: 'red', title: 'Помилка', message: 'Приймаються лише фото у форматі JPEG або PNG' });
      return;
    }
    if (file.size > MAX_BYTES) {
      notifications.show({ color: 'red', title: 'Помилка', message: 'Файл завеликий (максимум 10 МБ)' });
      return;
    }
    upload.mutate(file);
  };

  return (
    <FileButton onChange={pick} accept="image/jpeg,image/png">
      {(props) => (
        <Button {...props} size="compact-sm" variant="light" leftSection={<IconCamera size={14} />} loading={upload.isPending}>
          {upload.isPending ? 'Перевірка…' : label}
        </Button>
      )}
    </FileButton>
  );
}
