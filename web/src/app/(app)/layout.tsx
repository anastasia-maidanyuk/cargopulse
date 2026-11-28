'use client';

import { ActionIcon, AppShell, Avatar, Box, Center, Group, Loader, Menu, NavLink, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { useDisclosure, useLocalStorage } from '@mantine/hooks';
import {
  IconBuildingStore,
  IconChartBar,
  IconChevronDown,
  IconLayoutDashboard,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLogout,
  IconMenu2,
  IconMapPin,
  IconPackage,
  IconPhotoCheck,
  IconRoute,
  IconSteeringWheel,
  IconTruck,
  IconTruckDelivery,
  IconX,
  IconUserCircle,
  type Icon,
} from '@tabler/icons-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { useAuth } from '@/components/auth-provider';
import { ColorSchemeToggle } from '@/components/color-scheme-toggle';
import { Logo } from '@/components/logo';
import { NotificationsBell } from '@/components/notifications-bell';
import { ROLE_LABELS } from '@/lib/labels';
import type { UserRole } from '@/lib/types';

interface NavItem {
  href: string;
  label: string;
  icon: Icon;
  roles: UserRole[];
}

const NAV: NavItem[] = [
  { href: '/dashboard', label: 'Диспетчерська', icon: IconLayoutDashboard, roles: ['admin', 'manager'] },
  { href: '/orders', label: 'Замовлення', icon: IconPackage, roles: ['admin', 'manager', 'driver'] },
  { href: '/trips', label: 'Рейси', icon: IconTruckDelivery, roles: ['admin', 'manager', 'driver'] },
  { href: '/proofs', label: 'Фото ТТН', icon: IconPhotoCheck, roles: ['admin', 'manager'] },
  { href: '/routes', label: 'Маршрути', icon: IconRoute, roles: ['admin', 'manager'] },
  { href: '/reports', label: 'Звіти', icon: IconChartBar, roles: ['admin', 'manager'] },
  { href: '/clients', label: 'Клієнти', icon: IconBuildingStore, roles: ['admin', 'manager'] },
  { href: '/points', label: 'Точки доставки', icon: IconMapPin, roles: ['admin', 'manager'] },
  { href: '/vehicles', label: 'Транспорт', icon: IconTruck, roles: ['admin', 'manager'] },
  { href: '/drivers', label: 'Водії', icon: IconSteeringWheel, roles: ['admin', 'manager'] },
];

export default function AppLayout({ children }: { children: ReactNode }) {
  const { user, isLoading, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [opened, { toggle, close }] = useDisclosure();
  // Desktop menu can be narrowed to an icon rail; the choice is remembered in the browser
  const [collapsed, setCollapsed] = useLocalStorage({ key: 'cp-nav-collapsed', defaultValue: false });
  // The phone drawer always shows full labels
  const compact = collapsed && !opened;

  useEffect(() => {
    if (!isLoading && !user) router.replace('/login');
  }, [isLoading, user, router]);

  useEffect(close, [pathname, close]);

  if (!user) {
    return (
      <Center mih="100vh">
        <Loader />
      </Center>
    );
  }

  const items = NAV.filter((item) => item.roles.includes(user.role));

  return (
    <AppShell
      header={{ height: 64 }}
      navbar={{ width: { base: 260, sm: compact ? 88 : 260 }, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      padding={{ base: 'md', sm: 'lg' }}
    >
      <AppShell.Header px="md" withBorder={false} bg="var(--cp-app-bg)">
        <Group h="100%" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <ActionIcon
              variant="subtle"
              color="gray"
              size="lg"
              hiddenFrom="sm"
              onClick={toggle}
              aria-label={opened ? 'Закрити меню' : 'Відкрити меню'}
              aria-expanded={opened}
            >
              {opened ? <IconX size={22} stroke={1.8} /> : <IconMenu2 size={22} stroke={1.8} />}
            </ActionIcon>
            <Link href="/" style={{ textDecoration: 'none' }}>
              <Logo size={34} />
            </Link>
          </Group>
          <Group gap="xs" wrap="nowrap">
          <ColorSchemeToggle />
          <NotificationsBell />
          <Menu position="bottom-end" width={220}>
            <Menu.Target>
              <UnstyledButton>
                <Group gap="xs" wrap="nowrap">
                  <Avatar color="indigo" radius="xl" size={36}>
                    {user.firstName[0]}
                    {user.lastName[0]}
                  </Avatar>
                  <div style={{ lineHeight: 1.1 }}>
                    <Text fz="sm" fw={600} visibleFrom="xs">
                      {user.firstName} {user.lastName}
                    </Text>
                    <Text fz="xs" c="dimmed" visibleFrom="xs">
                      {ROLE_LABELS[user.role]}
                    </Text>
                  </div>
                  <IconChevronDown size={16} />
                </Group>
              </UnstyledButton>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Label>{user.email}</Menu.Label>
              <Menu.Item component={Link} href="/profile" leftSection={<IconUserCircle size={16} />}>
                Мій профіль
              </Menu.Item>
              <Menu.Item color="red" leftSection={<IconLogout size={16} />} onClick={logout}>
                Вийти
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="sm" pt={0} withBorder={false} bg="var(--cp-app-bg)" style={{ transition: 'width 200ms ease' }}>
        {/* Floating gradient panel inside the navbar column */}
        <Box
          className="cp-nav"
          h="100%"
          p={10}
          style={{
            background: 'var(--cp-nav-bg)',
            borderRadius: 'var(--mantine-radius-xl)',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 12px 30px rgba(55, 48, 163, 0.25)',
          }}
        >
        <AppShell.Section grow>
          {items.map((item) => {
            const link = (
              <NavLink
                key={item.href}
                component={Link}
                href={item.href}
                label={compact ? undefined : item.label}
                aria-label={item.label}
                leftSection={<item.icon size={20} stroke={1.6} />}
                active={pathname.startsWith(item.href)}
                variant="light"
                style={{ borderRadius: 'var(--mantine-radius-md)' }}
                styles={compact ? { section: { marginInlineEnd: 0 }, root: { justifyContent: 'center' } } : undefined}
                mb={4}
              />
            );
            // In the narrow rail the label is shown as a tooltip
            return compact ? (
              <Tooltip key={item.href} label={item.label} position="right" withArrow>
                {link}
              </Tooltip>
            ) : (
              link
            );
          })}
        </AppShell.Section>
        <AppShell.Section visibleFrom="sm">
          <Tooltip label={compact ? 'Розгорнути меню' : 'Згорнути меню'} position="right" withArrow disabled={!compact}>
            <NavLink
              component="button"
              onClick={() => setCollapsed((c) => !c)}
              label={compact ? undefined : 'Згорнути меню'}
              aria-label={compact ? 'Розгорнути меню' : 'Згорнути меню'}
              aria-expanded={!compact}
              leftSection={
                compact ? (
                  <IconLayoutSidebarLeftExpand size={20} stroke={1.6} />
                ) : (
                  <IconLayoutSidebarLeftCollapse size={20} stroke={1.6} />
                )
              }
              style={{ borderRadius: 'var(--mantine-radius-md)', opacity: 0.8 }}
              styles={compact ? { section: { marginInlineEnd: 0 }, root: { justifyContent: 'center' } } : undefined}
            />
          </Tooltip>
        </AppShell.Section>
        </Box>
      </AppShell.Navbar>

      <AppShell.Main bg="var(--cp-app-bg)">{children}</AppShell.Main>
    </AppShell>
  );
}
