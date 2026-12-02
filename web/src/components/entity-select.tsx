'use client';

import { Select, type SelectProps } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { api, type Page } from '@/lib/api';
import type { Client, DeliveryPoint, Driver, Vehicle } from '@/lib/types';
import { isLicenseExpired } from '@/lib/labels';
import { t } from '@/lib/i18n';

interface EntitySelectProps<T> extends Omit<SelectProps, 'data'> {
  resource: string;
  query?: Record<string, string | number | boolean | null | undefined>;
  toOption: (item: T) => { value: string; label: string; disabled?: boolean };
  enabled?: boolean;
}

/** Select whose options come from a list endpoint (up to 100 items, enough for reference data). */
export function EntitySelect<T>({ resource, query = {}, toOption, enabled = true, placeholder, ...props }: EntitySelectProps<T>) {
  const { data, isLoading } = useQuery({
    queryKey: [resource, 'options', query],
    queryFn: () => api<Page<T>>(`/${resource}`, { query: { pageSize: 100, ...query } }),
    enabled,
  });
  return (
    <Select
      searchable
      nothingFoundMessage={t('Нічого не знайдено')}
      placeholder={isLoading && enabled ? t('Завантаження…') : placeholder}
      data={data?.items.map(toOption) ?? []}
      {...props}
    />
  );
}

type Props = Omit<SelectProps, 'data'>;

export const ClientSelect = (props: Props) => (
  <EntitySelect<Client> resource="clients" toOption={(c) => ({ value: c.id, label: c.name })} placeholder={t('Оберіть клієнта')} {...props} />
);

export const PointSelect = ({ clientId, ...props }: Props & { clientId: string | null }) => (
  <EntitySelect<DeliveryPoint>
    resource="points"
    query={{ clientId }}
    enabled={!!clientId}
    toOption={(p) => ({ value: p.id, label: `${p.name} — ${p.city}, ${p.address}` })}
    placeholder={clientId ? t('Оберіть точку') : t('Спочатку оберіть клієнта')}
    disabled={!clientId}
    {...props}
  />
);

export const DriverSelect = (props: Props) => (
  <EntitySelect<Driver>
    resource="users"
    query={{ role: 'driver', isActive: true }}
    // A driver with an expired licence can't be put on a route; he stays in the list so it is clear why
    toOption={(d) =>
      isLicenseExpired(d.licenseExpiry)
        ? { value: d.id, label: `${d.lastName} ${d.firstName}${t(' · посвідчення прострочене')}`, disabled: true }
        : { value: d.id, label: `${d.lastName} ${d.firstName}` }
    }
    placeholder={t('Оберіть водія')}
    {...props}
  />
);

export const VehicleSelect = (props: Props) => (
  <EntitySelect<Vehicle>
    resource="vehicles"
    toOption={(v) => ({ value: v.id, label: `${v.model} · ${v.licensePlate}` })}
    placeholder={t('Оберіть транспорт')}
    {...props}
  />
);
