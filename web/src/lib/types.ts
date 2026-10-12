export type UserRole = 'admin' | 'manager' | 'driver';

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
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
}

export interface Route {
  id: string;
  name: string;
  driverId: string | null;
  driverName: string | null;
  vehicleId: string | null;
  vehicleModel: string | null;
  licensePlate: string | null;
  pointsCount: number;
  distanceKm: number;
}

export interface RouteDetails extends Route {
  points: RoutePoint[];
}

export interface Trip {
  id: string;
  status: TripStatus;
  departureAt: string;
  distanceKm: number | null;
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
  pointName: string;
  city: string;
  address: string;
  latitude: number;
  longitude: number;
  position: number | null;
}

export interface TripDetails extends Trip {
  depot: { latitude: number; longitude: number };
  orders: TripStop[];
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
  }[];
  skippedRoutes: string[];
  unassignedOrders: number;
}
