import { Badge } from '@mantine/core';
import { ORDER_STATUS, TRIP_STATUS } from '@/lib/labels';
import type { OrderStatus, TripStatus } from '@/lib/types';

export const OrderStatusBadge = ({ status }: { status: OrderStatus }) => (
  <Badge color={ORDER_STATUS[status].color}>{ORDER_STATUS[status].label}</Badge>
);

export const TripStatusBadge = ({ status }: { status: TripStatus }) => (
  <Badge color={TRIP_STATUS[status].color}>{TRIP_STATUS[status].label}</Badge>
);
