import { Button, Group } from '@mantine/core';

export function FormButtons({ onCancel, loading, submitLabel = 'Зберегти' }: { onCancel: () => void; loading?: boolean; submitLabel?: string }) {
  return (
    <Group justify="flex-end" mt="sm">
      <Button variant="default" onClick={onCancel}>
        Скасувати
      </Button>
      <Button type="submit" loading={loading}>
        {submitLabel}
      </Button>
    </Group>
  );
}
