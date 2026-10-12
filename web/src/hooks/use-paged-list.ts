'use client';

import { useDebouncedValue } from '@mantine/hooks';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Page } from '@/lib/api';

type Filters = Record<string, string | number | boolean | null | undefined>;

/** Paginated list with debounced search; page goes back to 1 whenever search or filters change. */
export function usePagedList<T>(resource: string, filters: Filters = {}, pageSize = 20) {
  const [search, setSearch] = useState('');
  const [debouncedSearch] = useDebouncedValue(search.trim(), 300);

  // The page is remembered together with the search/filters it belongs to
  const resetKey = JSON.stringify([debouncedSearch, filters]);
  const [pageState, setPageState] = useState({ key: resetKey, page: 1 });
  const page = pageState.key === resetKey ? pageState.page : 1;
  const setPage = (next: number) => setPageState({ key: resetKey, page: next });

  const query = useQuery({
    queryKey: [resource, 'list', { page, pageSize, search: debouncedSearch, ...filters }],
    queryFn: () => api<Page<T>>(`/${resource}`, { query: { page, pageSize, search: debouncedSearch, ...filters } }),
    placeholderData: keepPreviousData,
  });

  return { ...query, page, setPage, pageSize, search, setSearch };
}
