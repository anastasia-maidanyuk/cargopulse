export type UserRole = 'admin' | 'manager' | 'driver';

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  twoFactorEnabled: boolean;
  twoFactorMethod: 'totp' | 'email' | null;
  /** All methods that are on; both can be on together */
  twoFactorMethods: ('totp' | 'email')[];
}

export interface Client {
  id: string;
  name: string;
  edrpou: string | null;
  phone: string | null;
  email: string | null;
  pointsCount: number;
  createdAt: string;
}

export interface DeliveryPoint {
  id: string;
  clientId: string;
  clientName: string;
  name: string;
  city: string;
  address: string;
  latitude: number;
  longitude: number;
  /** Region for air-raid alerts, e.g. "м. Київ" */
  region: string | null;
  /** Outage group of the power company, e.g. "3.1" */
  outageGroup: string | null;
  routeId: string | null;
  routeName: string | null;
  position: number | null;
}

export type VehicleType = 'van' | 'truck_3_5t' | 'truck_7_5t' | 'truck_12t' | 'refrigerator' | 'semi_trailer';
export type VehicleStatus = 'available' | 'on_trip' | 'maintenance';

export interface Vehicle {
  id: string;
  model: string;
  licensePlate: string;
  vin: string | null;
  type: VehicleType;
  capacityKg: number;
  volumeM3: number;
  mileageKm: number;
  status: VehicleStatus;
}

export interface Driver {
  id: string;
  email: string;
  phone: string | null;
  firstName: string;
  lastName: string;
  role: UserRole;
  isActive: boolean;
  twoFactorEnabled: boolean;
  licenseNumber: string | null;
  licenseExpiry: string | null;
  onTrip: boolean;
}

export type OrderStatus = 'new' | 'planned' | 'in_transit' | 'delivered' | 'delayed' | 'cancelled';
export type TripStatus = 'planned' | 'in_progress' | 'completed' | 'cancelled';

export interface Order {
  id: string;
  number: string;
  status: OrderStatus;
  clientId: string;
  clientName: string;
  pointId: string;
  pointName: string;
  city: string;
  address: string;
  latitude: number;
  longitude: number;
  tripId: string | null;
  weightKg: number;
  volumeM3: number;
  places: number;
  comment: string | null;
  plannedDate: string;
  deliveredAt: string | null;
  createdAt: string;
}

export interface OrderHistoryItem {
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  changedAt: string;
  changedBy: string | null;
}

export interface OrderDetails extends Order {
  history: OrderHistoryItem[];
}

export interface RoutePoint {
  id: string;
  position: number;
  name: string;
  city: string;
  address: string;
  latitude: number;
  longitude: number;
  clientName: string;
  /** Road distance and time from the previous stop (or the depot) as stored with the route */
  legDistanceKm?: number | null;
  legDurationMin?: number | null;
}

export type DistanceSource = 'osrm' | 'haversine';

export interface Route {
  id: string;
  name: string;
  driverId: string | null;
  driverName: string | null;
  vehicleId: string | null;
  vehicleModel: string | null;
  licensePlate: string | null;
  pointsCount: number;
  distanceKm: number | null;
  durationMin: number | null;
  straightDistanceKm: number | null;
  distanceSource: DistanceSource | null;
}

export interface RouteDetails extends Route {
  points: RoutePoint[];
  returnLeg: { distanceKm: number; durationMin: number } | null;
}

export interface Trip {
  id: string;
  status: TripStatus;
  departureAt: string;
  distanceKm: number | null;
  durationMin: number | null;
  straightDistanceKm: number | null;
  distanceSource: DistanceSource;
  routeId: string | null;
  routeName: string | null;
  driverId: string | null;
  driverName: string | null;
  vehicleId: string | null;
  vehicleModel: string | null;
  licensePlate: string | null;
  capacityKg: number | null;
  ordersCount: number;
  totalWeightKg: number;
}

export interface TripStop {
  id: string;
  number: string;
  status: OrderStatus;
  weightKg: number;
  volumeM3: number;
  places: number;
  comment: string | null;
  clientName: string;
  pointId: string;
  pointName: string;
  city: string;
  address: string;
  latitude: number;
  longitude: number;
  position: number | null;
  legDistanceKm: number | null;
  legDurationMin: number | null;
  plannedArrivalAt: string | null;
  region: string | null;
  outageGroup: string | null;
  /** The region of the stop is under air-raid alert right now */
  alertActive: boolean;
  /** Hours without power for the stop's outage group on the day of arrival, as [from, to) periods */
  outagePeriods: { from: number; to: number }[];
  outageAtArrival: boolean;
}

export interface TripDetails extends Trip {
  depot: { latitude: number; longitude: number };
  orders: TripStop[];
  plannedReturnAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** Minutes of the trip spent under alerts in the regions of its stops */
  alertMinutes: number;
}

export interface ActiveAlert {
  region: string;
  startedAt: string;
  sources: ('api' | 'manual')[];
}

export interface AlertsState {
  /** api: alerts come from alerts.in.ua; demo: switched on by hand */
  mode: 'api' | 'demo';
  feed: { lastSyncAt: string | null; error: string | null };
  regions: string[];
  relevantRegions: string[];
  active: ActiveAlert[];
  history: { id: string; region: string; source: 'api' | 'manual'; startedAt: string; endedAt: string | null; durationMin: number }[];
}

export interface OutageSchedule {
  date: string;
  groups: { group: string; hours: number[]; points: number }[];
}

export interface GenerateTripsResult {
  date: string;
  trips: {
    tripId: string;
    routeName: string;
    created: boolean;
    ordersAdded: number;
    distanceKm: number;
    totalWeightKg: number;
    overloaded: boolean;
    documentsGenerated: boolean;
  }[];
  skippedRoutes: string[];
  driverUnavailableRoutes: string[];
  unassignedOrders: number;
}

export interface TripDocument {
  id: string;
  type: 'waybill' | 'trip_sheet';
  orderId: string | null;
  orderNumber: string | null;
  tripId: string;
  createdAt: string;
}

export type ProofStatus = 'pending' | 'approved' | 'needs_review' | 'rejected';

export interface ProofAiResult {
  isWaybill?: boolean;
  hasStamp?: boolean;
  hasSignature?: boolean;
  recognizedAddress?: string | null;
  addressMatches?: boolean;
  confidence?: number;
  issues?: string[];
  provider?: string;
  error?: string;
}

export interface Proof {
  id: string;
  orderId: string;
  orderNumber: string;
  orderStatus: OrderStatus;
  clientName: string;
  pointName: string;
  city: string;
  address: string;
  tripId: string | null;
  status: ProofStatus;
  aiResult: ProofAiResult | null;
  reviewComment: string | null;
  reviewedAt: string | null;
  uploadedBy: string | null;
  reviewedBy: string | null;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  /** Event data for phrasing the notification in the reader's language (absent in older rows) */
  params?: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationList {
  items: AppNotification[];
  unread: number;
}

export type OptimizationMethod = 'current' | 'nearest_neighbour' | 'two_opt' | 'two_opt_or_opt' | 'exact';

export interface OptimizationResult {
  source: DistanceSource;
  pointsCount: number;
  results: { method: OptimizationMethod; pointIds: string[]; distanceKm: number; durationMin: number; timeMs: number }[];
  best: {
    method: OptimizationMethod;
    pointIds: string[];
    distanceKm: number;
    durationMin: number;
    savingKm: number;
    savingPercent: number;
  };
}
