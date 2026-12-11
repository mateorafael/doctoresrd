/**
 * Item 19: Leaflet map with a draggable consultorio pin. Loaded with
 * React.lazy from the consultorios editor only, so Leaflet (JS + CSS) stays
 * out of the public bundle.
 */
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useMemo, useRef } from "react";
import { MapContainer, Marker, TileLayer, ZoomControl, useMap, useMapEvents } from "react-leaflet";
import { useI18n } from "../i18n/context";
import {
  DR_DEFAULT_VIEW,
  PIN_ZOOM,
  mapClickToPin,
  pinMarkerHandlers,
  type LatLng,
} from "../utils/locationPin";

/** Map props. */
export type LocationMapProps = {
  pin: LatLng | null;
  /** Bumped when the map should re-center on the pin (geocode pick, my location, edit). */
  focusKey: number;
  onPinChange: (lat: number, lng: number) => void;
  ariaLabel: string;
  pinTitle: string;
};

/**
 * Custom blue SVG marker: sidesteps Leaflet's default icon, whose image
 * URLs break under Vite's bundling (the classic "missing marker" bug).
 */
const brandPin = L.divIcon({
  className: "drd-map-pin",
  html:
    '<svg xmlns="http://www.w3.org/2000/svg" width="34" height="46" viewBox="0 0 34 46" aria-hidden="true">' +
    '<path d="M17 1C8.2 1 1 8 1 16.8 1 28.5 17 45 17 45s16-16.5 16-28.2C33 8 25.8 1 17 1z" fill="#2563eb" stroke="#1e40af" stroke-width="2"/>' +
    '<circle cx="17" cy="16.5" r="6" fill="#fff"/></svg>',
  iconSize: [34, 46],
  iconAnchor: [17, 45],
});

/** Keeps the map focused and lets the pin be moved. */
function MapBehavior({ pin, focusKey, onPinChange }: Pick<LocationMapProps, "pin" | "focusKey" | "onPinChange">) {
  const map = useMap();
  const lastFocus = useRef(focusKey);

  useMapEvents({
    click: mapClickToPin(onPinChange),
    // Wheel zoom only once the doctor interacts with the map (no page-scroll hijack).
    mousedown: () => map.scrollWheelZoom.enable(),
    mouseout: () => map.scrollWheelZoom.disable(),
  });

  useEffect(() => {
    if (focusKey === lastFocus.current) return;
    lastFocus.current = focusKey;
    if (pin) map.setView([pin.lat, pin.lng], Math.max(map.getZoom(), PIN_ZOOM - 1));
    else map.setView([DR_DEFAULT_VIEW.center.lat, DR_DEFAULT_VIEW.center.lng], DR_DEFAULT_VIEW.zoom);
  }, [focusKey, pin, map]);

  // Keep tiles right when the container resizes (rotation, layout changes).
  useEffect(() => {
    const el = map.getContainer();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el);
    return () => ro.disconnect();
  }, [map]);

  return null;
}

/** Leaflet map with a movable pin. */
export default function LocationMap({ pin, focusKey, onPinChange, ariaLabel, pinTitle }: LocationMapProps) {
  const { t } = useI18n();
  const handlers = useMemo(() => pinMarkerHandlers(onPinChange), [onPinChange]);
  const center: [number, number] = pin ? [pin.lat, pin.lng] : [DR_DEFAULT_VIEW.center.lat, DR_DEFAULT_VIEW.center.lng];
  return (
    <div className="location-map" role="region" aria-label={ariaLabel}>
      <MapContainer
        center={center}
        zoom={pin ? PIN_ZOOM - 1 : DR_DEFAULT_VIEW.zoom}
        scrollWheelZoom={false}
        zoomControl={false}
        style={{ height: "100%", width: "100%" }}
      >
        {/* Spanish control titles instead of Leaflet's English "Zoom in/out" (QA copy review). */}
        <ZoomControl position="topleft" zoomInTitle={t("mapZoomIn")} zoomOutTitle={t("mapZoomOut")} />
        <AttributionPrefix />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
        />
        {pin && (
          <Marker
            position={[pin.lat, pin.lng]}
            draggable
            autoPan
            icon={brandPin}
            title={pinTitle}
            alt={pinTitle}
            eventHandlers={handlers}
          />
        )}
        <MapBehavior pin={pin} focusKey={focusKey} onPinChange={onPinChange} />
      </MapContainer>
    </div>
  );
}

/** Leaflet's default attribution prefix has an English tooltip; keep a plain link instead. */
function AttributionPrefix() {
  const map = useMap();
  useEffect(() => {
    map.attributionControl?.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noreferrer">Leaflet</a>');
  }, [map]);
  return null;
}
