'use client';

import { Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import { IconFileText, IconRefresh } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, openFile } from '@/lib/api';
import { formatDateTime } from '@/lib/labels';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { TripDocument, TripStatus } from '@/lib/types';

export const tripDocumentsKey = (tripId: string) => ['trips', 'documents', tripId];

export function useTripDocuments(tripId: string) {
  return useQuery({ queryKey: tripDocumentsKey(tripId), queryFn: () => api<TripDocument[]>(`/trips/${tripId}/documents`) });
}

export const openDocument = (doc: TripDocument) => openFile(`/documents/${doc.id}/file`).catch((e) => notifyError(e));

/** Trip sheet and waybills of the trip; managers can regenerate them after changes in orders. */
export function TripDocuments({ tripId, tripStatus, canGenerate }: { tripId: string; tripStatus: TripStatus; canGenerate: boolean }) {
  const queryClient = useQueryClient();
  const { data: docs = [], isLoading } = useTripDocuments(tripId);
  const generate = useMutation({
    mutationFn: () => api<TripDocument[]>(`/trips/${tripId}/documents`, { method: 'POST' }),
    onSuccess: (data) => {
      queryClient.setQueryData(tripDocumentsKey(tripId), data);
      notifySuccess('Документи сформовано');
    },
    onError: (e) => notifyError(e),
  });

  const sheet = docs.find((d) => d.type === 'trip_sheet');
  const waybills = docs.filter((d) => d.type === 'waybill');

  return (
    <Card withBorder padding="md">
      <Group justify="space-between" mb="sm">
        <div>
          <Title order={2} fz="h4">
            Документи
          </Title>
          {sheet && (
            <Text fz="xs" c="dimmed">
              Сформовано {formatDateTime(sheet.createdAt)}
            </Text>
          )}
        </div>
        {canGenerate && tripStatus !== 'cancelled' && (
          <Button
            variant="light"
            size="sm"
            leftSection={<IconRefresh size={16} />}
            loading={generate.isPending}
            onClick={() => generate.mutate()}
          >
            {docs.length ? 'Сформувати заново' : 'Сформувати ТТН і подорожній лист'}
          </Button>
        )}
      </Group>
      {isLoading ? null : docs.length === 0 ? (
        <Text fz="sm" c="dimmed">
          Документи ще не сформовано
        </Text>
      ) : (
        <Stack gap={6}>
          {sheet && (
            <Button variant="default" justify="flex-start" leftSection={<IconFileText size={18} />} onClick={() => openDocument(sheet)}>
              Подорожній лист
            </Button>
          )}
          <Group gap="xs">
            {waybills.map((d) => (
              <Button key={d.id} variant="subtle" size="compact-sm" leftSection={<IconFileText size={16} />} onClick={() => openDocument(d)}>
                ТТН {d.orderNumber}
              </Button>
            ))}
          </Group>
        </Stack>
      )}
    </Card>
  );
}
