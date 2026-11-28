import { Button, Group } from '@mantine/core';
import { t } from '@/lib/i18n';

export function FormButtons({ onCancel, loading, submitLabel = t('Зберегти') }: { onCancel: () => void; loading?: boolean; submitLabel?: string }) {
  return (
    <Group justify="flex-end" mt="sm">
      <Button variant="default" onClick={onCancel}>{t('Скасувати')}</Button>
      <Button type="submit" loading={loading}>
        {submitLabel}
      </Button>
    </Group>
  );
}
