CREATE FUNCTION custody.receive_transport(event uuid,success boolean,job_ref uuid,outcome text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS(SELECT FROM custody.transport_request q WHERE q.event_id=event) THEN
        RAISE EXCEPTION 'Unknown custody transport request' USING ERRCODE='22023';
    END IF;
    INSERT INTO custody.transport_receipt(event_id,accepted,job,reason) VALUES(event,success,job_ref,outcome)
        ON CONFLICT DO NOTHING;
    IF NOT EXISTS(SELECT FROM custody.transport_receipt r WHERE r.event_id=event AND r.accepted=success
            AND r.job IS NOT DISTINCT FROM job_ref AND r.reason=outcome) THEN
        RAISE EXCEPTION 'Transport receipt differs from the recorded result' USING ERRCODE='22023';
    END IF;
END $$;
REVOKE ALL ON FUNCTION custody.receive_transport(uuid,boolean,uuid,text) FROM PUBLIC;
