-- Payload remains immutable; only the claimed execution can reach a final result.
CREATE OR REPLACE FUNCTION drd_action_request_guard() RETURNS trigger AS $$
BEGIN
  IF NOT ((OLD."status" = 'pendiente' AND NEW."status" IN ('ejecutando', 'aprobada', 'rechazada', 'expirada', 'fallida'))
      OR (OLD."status" = 'ejecutando' AND NEW."status" IN ('aprobada', 'fallida')))
    OR (to_jsonb(NEW) - 'status' - 'resolvedAt' - 'resolvedByType' - 'resolvedById' - 'resultCode')
       IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'resolvedAt' - 'resolvedByType' - 'resolvedById' - 'resultCode') THEN
    RAISE EXCEPTION 'staff_action_requests: frozen (only one execution allowed)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
