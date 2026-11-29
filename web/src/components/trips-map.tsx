'use client';

import 'leaflet/dist/leaflet.css';
import L, { type LatLngBoundsExpression } from 'leaflet';
import { useEffect, useMemo } from 'react';
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';
import { formatTime } from '@/lib/labels';
import type { OrderStatus } from '@/lib/types';
import { t } from '@/lib/i18n';

export interface MapStop {
  id: string;
  number: string;
  status: OrderStatus;
  pointName: string;
  latitude: number;
  longitude: number;
  plannedArrivalAt: string | null;
  alertActive?: boolean;
  outageAtArrival?: boolean;
}

export interface MapTrip {
  id: string;
  label: string;
  color: string;
  line: [number, number][];
  stops: MapStop[];
}

const STOP_COLORS: Partial<Record<OrderStatus, string>> = {
  delivered: '#10B981',
  delayed: '#F59E0B',
  in_transit: '#6366F1',
  planned: '#94A3B8',
  cancelled: '#EF4444',
};

// Ring around a stop: air-raid alert in its region, or no power at the planned arrival
const ALERT_RING = '#E11D48';
const OUTAGE_RING = '#F59E0B';

/** Depot marker with the first letter of "depot" in the current language. */
const depotIcon = () =>
  L.divIcon({
    className: '',
    html: `<div style="width:30px;height:30px;border-radius:9px;background:#4F46E5;color:#fff;display:grid;place-items:center;font-weight:800;font-size:13px;box-shadow:0 4px 12px rgba(79,70,229,.45);border:2px solid #fff">${t('С')}</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });

/**
 * Fits the view to all routes. The map container gets its final height only after the page lays out,
 * so the size is re-measured and the view refitted whenever the container is resized.
 */
function FitBounds({ bounds }: { bounds: LatLngBoundsExpression | null }) {
  const map = useMap();
  useEffect(() => {
    const fit = () => {
      map.invalidateSize();
      if (bounds) map.fitBounds(bounds, { padding: [40, 40] });
    };
    const timer = setTimeout(fit, 50);
    const observer = new ResizeObserver(fit);
    observer.observe(map.getContainer());
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [map, bounds]);
  return null;
}

export default function TripsMap({
  depot,
  trips,
  selectedId,
  onSelect,
}: {
  depot: { latitude: number; longitude: number };
  trips: MapTrip[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const bounds = useMemo<LatLngBoundsExpression | null>(() => {
    const all: [number, number][] = [[depot.latitude, depot.longitude], ...trips.flatMap((trip) => trip.line)];
    return all.length > 1 ? (all as LatLngBoundsExpression) : null;
  }, [depot, trips]);

  return (
    <MapContainer
      center={[depot.latitude, depot.longitude]}
      zoom={11}
      scrollWheelZoom
      style={{ height: '100%', width: '100%', borderRadius: 'inherit' }}
      attributionControl
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitBounds bounds={bounds} />
      {trips.map((trip) => {
        const faded = selectedId !== null && selectedId !== trip.id;
        return (
          <Polyline
            key={trip.id}
            positions={trip.line}
            pathOptions={{ color: trip.color, weight: selectedId === trip.id ? 6 : 4, opacity: faded ? 0.25 : 0.9 }}
            eventHandlers={{ click: () => onSelect(trip.id) }}
          >
            <Tooltip sticky>{trip.label}</Tooltip>
          </Polyline>
        );
      })}
      {trips.flatMap((trip) =>
        trip.stops.map((s, i) => (
          <CircleMarker
            key={`${trip.id}-${s.id}`}
            center={[s.latitude, s.longitude]}
            radius={selectedId === trip.id ? 9 : 7}
            pathOptions={{
              color: s.alertActive ? ALERT_RING : s.outageAtArrival ? OUTAGE_RING : '#fff',
              weight: s.alertActive || s.outageAtArrival ? 4 : 2,
              fillColor: STOP_COLORS[s.status] ?? '#94A3B8',
              fillOpacity: selectedId !== null && selectedId !== trip.id ? 0.35 : 1,
            }}
            eventHandlers={{ click: () => onSelect(trip.id) }}
          >
            <Tooltip>
              <b>
                {i + 1}. {s.pointName}
              </b>
              <br />
              {s.number}
              {s.plannedArrivalAt ? t(' · прибуття ≈ {plannedArrivalAt}', { plannedArrivalAt: formatTime(s.plannedArrivalAt) }) : ''}
              {s.alertActive && (
                <>
                  <br />
                  <b style={{ color: ALERT_RING }}>{t('Повітряна тривога в регіоні')}</b>
                </>
              )}
              {s.outageAtArrival && (
                <>
                  <br />
                  <b style={{ color: '#B45309' }}>{t('Під час прибуття за графіком немає світла')}</b>
                </>
              )}
            </Tooltip>
          </CircleMarker>
        ))
      )}
      <Marker position={[depot.latitude, depot.longitude]} icon={depotIcon()}>
        <Tooltip>{t('Склад')}</Tooltip>
      </Marker>
    </MapContainer>
  );
}
