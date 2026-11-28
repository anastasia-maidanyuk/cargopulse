'use client';

import { Center, Group, Pagination, Paper, ScrollArea, Skeleton, Table, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { t } from '@/lib/i18n';

export interface Column<T> {
  key: string;
  title: string;
  render: (row: T) => ReactNode;
  align?: 'left' | 'right' | 'center';
  width?: number | string;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  loading?: boolean;
  total?: number;
  page?: number;
  pageSize?: number;
  onPageChange?: (page: number) => void;
  onRowClick?: (row: T) => void;
  emptyText?: string;
  getRowId?: (row: T) => string;
}

export function DataTable<T extends { id: string }>({
  columns,
  rows,
  loading,
  total = 0,
  page = 1,
  pageSize = 20,
  onPageChange,
  onRowClick,
  emptyText = t('Записів не знайдено'),
  getRowId = (row) => row.id,
}: DataTableProps<T>) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <Paper p={0}>
      <ScrollArea type="auto">
        <Table highlightOnHover={!!onRowClick} verticalSpacing="sm" horizontalSpacing="md" miw={720}>
          <Table.Thead bg="var(--cp-soft)">
            <Table.Tr>
              {columns.map((col) => (
                <Table.Th key={col.key} ta={col.align} w={col.width} fz="xs" tt="uppercase" c="dimmed">
                  {col.title}
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {loading &&
              Array.from({ length: 5 }, (_, i) => (
                <Table.Tr key={i}>
                  {columns.map((col) => (
                    <Table.Td key={col.key}>
                      <Skeleton h={14} radius="sm" />
                    </Table.Td>
                  ))}
                </Table.Tr>
              ))}
            {!loading &&
              rows?.map((row) => (
                <Table.Tr
                  key={getRowId(row)}
                  className={onRowClick ? 'clickable-row' : undefined}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                >
                  {columns.map((col) => (
                    <Table.Td key={col.key} ta={col.align}>
                      {col.render(row)}
                    </Table.Td>
                  ))}
                </Table.Tr>
              ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
      {!loading && rows?.length === 0 && (
        <Center py="xl">
          <Text c="dimmed">{emptyText}</Text>
        </Center>
      )}
      {onPageChange && total > 0 && (
        <Group justify="space-between" px="md" py="sm" style={{ borderTop: '1px solid var(--cp-divider)' }}>
          <Text fz="sm" c="dimmed">
            {from}–{to}{' '}{t('з')}{' '}{total}
          </Text>
          {pages > 1 && <Pagination size="sm" value={page} total={pages} onChange={onPageChange} />}
        </Group>
      )}
    </Paper>
  );
}
