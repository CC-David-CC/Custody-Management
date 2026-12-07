CREATE SCHEMA custody;
SET LOCAL search_path=custody,pg_catalog;

CREATE TABLE facility (
    agency uuid REFERENCES police.agency(exercise), id uuid, name text NOT NULL CHECK(length(name) BETWEEN 1 AND 160),
    PRIMARY KEY(agency,id), UNIQUE(agency,name)
);
CREATE TABLE facility_staff (
    agency uuid, facility uuid, subject text REFERENCES webos_identity.subject(subject),
    PRIMARY KEY(agency,facility,subject), FOREIGN KEY(agency,facility) REFERENCES facility
);
CREATE TABLE referral (
    agency uuid, id uuid, incident integer NOT NULL, person text NOT NULL REFERENCES webos_identity.subject(subject),
    facility uuid NOT NULL, order_ref uuid NOT NULL, referred_by text NOT NULL,
    referred_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(agency,id),
    FOREIGN KEY(agency,incident) REFERENCES police.call(exercise,id), FOREIGN KEY(agency,facility) REFERENCES facility
);
CREATE TABLE admission (
    agency uuid, referral uuid, accepted boolean NOT NULL, decision_by text NOT NULL,
    reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 1000), authority_revision text,
    decided_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(agency,referral),
    FOREIGN KEY(agency,referral) REFERENCES referral, CHECK(accepted=(authority_revision IS NOT NULL))
);
CREATE TABLE placement (
    agency uuid, episode uuid, id uuid, facility uuid NOT NULL, housing text NOT NULL,
    assigned_by text NOT NULL, assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(agency,id), FOREIGN KEY(agency,episode) REFERENCES admission,
    FOREIGN KEY(agency,facility) REFERENCES facility
);
CREATE TABLE held_item (
    agency uuid, episode uuid, id uuid, description text NOT NULL, received_by text NOT NULL,
    received_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(agency,episode,id),
    FOREIGN KEY(agency,episode) REFERENCES admission
);
CREATE TABLE item_return (
    agency uuid, episode uuid, item uuid, returned_by text NOT NULL, receipt text NOT NULL,
    returned_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(agency,episode,item),
    FOREIGN KEY(agency,episode,item) REFERENCES held_item
);
CREATE TABLE visit (
    agency uuid, episode uuid, id uuid, facility uuid NOT NULL, visitor text NOT NULL,
    recorded_by text NOT NULL, visited_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(agency,id),
    FOREIGN KEY(agency,episode) REFERENCES admission, FOREIGN KEY(agency,facility) REFERENCES facility
);
CREATE TABLE transfer (
    agency uuid, id uuid, episode uuid NOT NULL, sender uuid NOT NULL, receiver uuid NOT NULL,
    requested_by text NOT NULL, reason text NOT NULL, requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(agency,id), FOREIGN KEY(agency,episode) REFERENCES admission,
    FOREIGN KEY(agency,sender) REFERENCES facility, FOREIGN KEY(agency,receiver) REFERENCES facility,
    CHECK(sender<>receiver)
);
CREATE TABLE transfer_decision (
    agency uuid, transfer uuid, accepted boolean NOT NULL, decision_by text NOT NULL, reason text NOT NULL,
    transport_job uuid, transport_revision text, decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(agency,transfer), FOREIGN KEY(agency,transfer) REFERENCES transfer,
    CHECK(accepted=(transport_job IS NOT NULL) AND accepted=(transport_revision IS NOT NULL))
);
CREATE TABLE discharge (
    agency uuid, episode uuid, facility uuid NOT NULL, order_ref uuid NOT NULL,
    authority_revision text NOT NULL, released_by text NOT NULL, released_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(agency,episode), FOREIGN KEY(agency,episode) REFERENCES admission,
    FOREIGN KEY(agency,facility) REFERENCES facility
);
CREATE TABLE transition_event (
    id uuid PRIMARY KEY, agency uuid NOT NULL REFERENCES police.agency(exercise), episode uuid NOT NULL,
    actor text NOT NULL, kind text NOT NULL, request jsonb NOT NULL, result jsonb NOT NULL,
    committed_at timestamptz NOT NULL DEFAULT clock_timestamp(), FOREIGN KEY(agency,episode) REFERENCES referral
);
CREATE INDEX episode_events ON transition_event(agency,episode,committed_at);
CREATE VIEW custody_responsibility AS SELECT r.agency,r.id AS episode,r.person,
    CASE WHEN d.episode IS NULL THEN coalesce(t.receiver,r.facility) END AS responsible,
    coalesce(t.accepted_at,a.decided_at) AS accepted_at,d.released_at
    FROM referral r JOIN admission a ON (a.agency,a.referral)=(r.agency,r.id) AND a.accepted
    LEFT JOIN discharge d ON (d.agency,d.episode)=(r.agency,r.id)
    LEFT JOIN LATERAL (SELECT x.receiver,v.decided_at AS accepted_at FROM transfer x JOIN transfer_decision v
        ON (v.agency,v.transfer)=(x.agency,x.id) WHERE (x.agency,x.episode)=(r.agency,r.id) AND v.accepted
        ORDER BY v.decided_at DESC,x.id DESC LIMIT 1) t ON true;

-- An installed source adapter must verify scope and effective validity and serialize
-- against revocation or reversal until this transaction commits.
CREATE FUNCTION verified_order(agency uuid, person text, order_ref uuid, purpose text) RETURNS text
LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION arrived_transport(agency uuid, transfer uuid, sender uuid, receiver uuid)
RETURNS TABLE(job uuid,revision text) LANGUAGE sql AS $$ SELECT NULL::uuid,NULL::text WHERE false $$;
REVOKE ALL ON FUNCTION verified_order(uuid,text,uuid,text),arrived_transport(uuid,uuid,uuid,uuid) FROM PUBLIC;
