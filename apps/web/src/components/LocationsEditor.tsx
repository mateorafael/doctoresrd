import { api } from "../api/client";
import type { PracticeLocation } from "../types";
import { resolveUserLocation } from "../utils/geolocation";
import { LocationsEditorView, type LocationService } from "./LocationsEditorView";

type Props = {
  token: string;
  locations: PracticeLocation[];
  onChange: (locations: PracticeLocation[]) => void;
};

export function LocationsEditor({ token, locations, onChange }: Props) {
  const service: LocationService = {
    create: (payload) => api.createMyLocation(payload, token),
    update: (id, payload) => api.updateMyLocation(id, payload, token),
    remove: (id) => api.deleteMyLocation(id, token),
    // Fresh reading (not the patient-search cache): the doctor is likely at the consultorio.
    locate: () => resolveUserLocation({ forceRefresh: true }),
  };
  return <LocationsEditorView locations={locations} onChange={onChange} service={service} />;
}
