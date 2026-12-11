/**
 * Doctor's locations editor (data side).
 */
import { useMemo } from "react";
import { api } from "../api/client";
import type { PracticeLocation } from "../types";
import { resolveUserLocation } from "../utils/geolocation";
import { LocationsEditorView, type LocationService } from "./LocationsEditorView";

type Props = {
  token: string;
  locations: PracticeLocation[];
  onChange: (locations: PracticeLocation[]) => void;
};

/** Loads and saves locations. */
export function LocationsEditor({ token, locations, onChange }: Props) {
  const service: LocationService = useMemo(() => ({
    create: (payload) => api.createMyLocation(payload, token),
    update: (id, payload) => api.updateMyLocation(id, payload, token),
    remove: (id) => api.deleteMyLocation(id, token),
    // Fresh reading (not the patient-search cache): the doctor is likely at the consultorio.
    locate: () => resolveUserLocation({ forceRefresh: true }),
    // Through our API only (cache + 1 req/s throttle + identifying User-Agent).
    geocode: (query) => api.geocode(query, token).then((r) => r.results),
  }), [token]);
  return <LocationsEditorView locations={locations} onChange={onChange} service={service} />;
}
