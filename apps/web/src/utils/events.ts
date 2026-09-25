/** Registro (event log) types/labels — from the ONE source in packages/shared. */
export {
  EVENT_LEVELS,
  EVENT_TYPES,
  EVENT_TYPE_LABELS,
  CLIENT_ERROR_KINDS,
  CLIENT_ERROR_MAX_BYTES,
  isEventLevel,
  isEventType,
} from "../../../../packages/shared/src/events";
export type {
  AppEvent,
  AdminEventsPage,
  AdminEventsSummary,
  ClientErrorReport,
  EventLevel,
  EventType,
} from "../../../../packages/shared/src/events";
