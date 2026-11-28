'use client';

import {
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Image,
  List,
  Loader,
  Modal,
  SegmentedControl,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  Textarea,
  ThemeIcon,
} from '@mantine/core';
import { IconCheck, IconMinus, IconX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { ProofStatusBadge } from '@/components/proof-upload';
import { OrderStatusBadge } from '@/components/status-badge';
import { api, fetchFileUrl } from '@/lib/api';
import { formatDateTime, issuesText } from '@/lib/labels';
import { notifyError, notifySuccess } from '@/lib/notify';
import type { Proof, ProofStatus } from '@/lib/types';
import { t } from '@/lib/i18n';

const filters = (): { value: ProofStatus | 'all'; label: string }[] => [
  { value: 'needs_review', label: t('На перевірці') },
  { value: 'approved', label: t('Підтверджені') },
  { value: 'rejected', label: t('Відхилені') },
  { value: 'all', label: t('Усі') },
];

/** Loads a protected photo through the API so the auth cookie and refresh logic apply. */
function ProofPhoto({ id, onOpen }: { id: string; onOpen: (url: string) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null;
    fetchFileUrl(`/proofs/${id}/file`)
      .then((u) => {
        objectUrl = u;
        setUrl(u);
      })
      .catch(() => setUrl(''));
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);

  if (url === null) return <Skeleton h={220} />;
  if (!url)
    return (
      <Center h={220} bg="var(--cp-muted)">
        <Text fz="sm" c="dimmed">{t('Фото недоступне')}</Text>
      </Center>
    );
  return (
    <Image
      src={url}
      alt={t('Фото підписаної ТТН')}
      h={220}
      fit="contain"
      bg="var(--cp-muted)"
      radius="sm"
      style={{ cursor: 'zoom-in' }}
      onClick={() => onOpen(url)}
    />
  );
}

function Check({ value, label }: { value: boolean | undefined; label: string }) {
  const icon = value === undefined ? <IconMinus size={12} /> : value ? <IconCheck size={12} /> : <IconX size={12} />;
  const color = value === undefined ? 'gray' : value ? 'green' : 'red';
  return (
    <List.Item
      icon={
        <ThemeIcon size={18} radius="xl" color={color} variant="light">
          {icon}
        </ThemeIcon>
      }
    >
      <Text fz="sm">{label}</Text>
    </List.Item>
  );
}

function ProofCard({ proof, onOpenPhoto }: { proof: Proof; onOpenPhoto: (url: string) => void }) {
  const queryClient = useQueryClient();
  const [comment, setComment] = useState('');
  const ai = proof.aiResult;
  const review = useMutation({
    mutationFn: (decision: 'approved' | 'rejected') =>
      api<Proof>(`/proofs/${proof.id}`, { method: 'PATCH', body: { decision, comment: comment.trim() || undefined } }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['proofs'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      notifySuccess(data.status === 'approved' ? t('Доставку {orderNumber} підтверджено', { orderNumber: data.orderNumber }) : t('Фото {orderNumber} відхилено, водія сповіщено', { orderNumber: data.orderNumber }));
    },
    onError: (e) => notifyError(e),
  });

  return (
    <Card withBorder padding="md">
      <Card.Section>
        <ProofPhoto id={proof.id} onOpen={onOpenPhoto} />
      </Card.Section>
      <Group justify="space-between" mt="sm" gap="xs">
        <Text fw={600}>{proof.orderNumber}</Text>
        <Group gap={6}>
          <OrderStatusBadge status={proof.orderStatus} />
          <ProofStatusBadge proof={proof} />
        </Group>
      </Group>
      <Text fz="sm">
        {proof.clientName} · {proof.pointName}
      </Text>
      <Text fz="xs" c="dimmed">
        {proof.city}, {proof.address}
      </Text>
      <Text fz="xs" c="dimmed" mb="sm">
        {proof.uploadedBy ?? '—'} · {formatDateTime(proof.createdAt)}
        {proof.tripId && (
          <>
            {' · '}
            <Anchor component={Link} href={`/trips/${proof.tripId}`} fz="xs">{t('рейс №')}{proof.tripId}
            </Anchor>
          </>
        )}
      </Text>

      <Text fz="xs" fw={600} c="dimmed" tt="uppercase" mb={4}>{t('Автоматична перевірка')}</Text>
      {ai?.error ? (
        <Text fz="sm" c="orange">
          {issuesText(ai.issues) || ai.error}
        </Text>
      ) : (
        <Stack gap={4}>
          <List spacing={2} size="sm">
            <Check value={ai?.isWaybill} label={t('Документ є товарно-транспортною накладною')} />
            <Check value={ai?.hasStamp} label={t('Є печатка одержувача')} />
            <Check value={ai?.hasSignature} label={t('Є підпис одержувача')} />
            <Check value={ai?.addressMatches} label={t('Адреса збігається{value0}', { value0: ai?.recognizedAddress ? `: «${ai.recognizedAddress}»` : '' })} />
          </List>
          {ai?.confidence !== undefined && (
            <Text fz="xs" c="dimmed">{t('Впевненість моделі:')}{' '}{Math.round(ai.confidence * 100)}%{ai.provider ? ` · ${ai.provider}` : ''}
            </Text>
          )}
          {!!ai?.issues?.length && (
            <Text fz="sm" c="orange">
              {issuesText(ai.issues)}
            </Text>
          )}
        </Stack>
      )}

      {proof.status === 'needs_review' ? (
        <Stack gap="xs" mt="md">
          <Textarea placeholder={t('Коментар для водія (необов’язково)')} autosize minRows={1} maxLength={500} value={comment} onChange={(e) => setComment(e.currentTarget.value)} />
          <Group grow>
            <Button color="green" leftSection={<IconCheck size={16} />} loading={review.isPending && review.variables === 'approved'} onClick={() => review.mutate('approved')}>{t('Підтвердити')}</Button>
            <Button color="red" variant="light" leftSection={<IconX size={16} />} loading={review.isPending && review.variables === 'rejected'} onClick={() => review.mutate('rejected')}>{t('Відхилити')}</Button>
          </Group>
        </Stack>
      ) : (
        proof.reviewedBy && (
          <Text fz="xs" c="dimmed" mt="sm">{t('Рішення:')}{' '}{proof.reviewedBy}, {formatDateTime(proof.reviewedAt)}
            {proof.reviewComment ? ` — «${proof.reviewComment}»` : ''}
          </Text>
        )
      )}
    </Card>
  );
}

export default function ProofsPage() {
  const [filter, setFilter] = useState<ProofStatus | 'all'>('needs_review');
  const [photo, setPhoto] = useState<string | null>(null);
  const { data = [], isLoading } = useQuery({
    queryKey: ['proofs', 'list', filter],
    queryFn: () => api<Proof[]>('/proofs', { query: { status: filter === 'all' ? undefined : filter } }),
  });

  return (
    <>
      <PageHeader
        title={t('Фото підписаних ТТН')}
        description={t('Фото, які не пройшли автоматичну перевірку, чекають на рішення менеджера')}
        actions={filter === 'needs_review' && data.length > 0 ? <Badge color="orange" size="lg">{data.length}</Badge> : undefined}
      />
      <SegmentedControl mb="lg" value={filter} onChange={(v) => setFilter(v as ProofStatus | 'all')} data={filters()} />
      {isLoading ? (
        <Center py="xl">
          <Loader />
        </Center>
      ) : data.length === 0 ? (
        <Card withBorder padding="xl">
          <Text c="dimmed" ta="center">
            {filter === 'needs_review' ? t('Немає фото, що чекають на перевірку') : t('Фото не знайдено')}
          </Text>
        </Card>
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2, xl: 3 }} spacing="lg">
          {data.map((p) => (
            <ProofCard key={p.id} proof={p} onOpenPhoto={setPhoto} />
          ))}
        </SimpleGrid>
      )}
      <Modal opened={!!photo} onClose={() => setPhoto(null)} size="xl" title={t('Фото ТТН')} centered>
        {photo && <Image src={photo} alt={t('Фото підписаної ТТН')} fit="contain" />}
      </Modal>
    </>
  );
}
