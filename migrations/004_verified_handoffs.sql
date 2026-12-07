CREATE TABLE custody.order_use (
    agency uuid, order_ref uuid, episode uuid NOT NULL, purpose text NOT NULL CHECK(purpose IN ('admission','release')),
    PRIMARY KEY(agency,order_ref), FOREIGN KEY(agency,episode) REFERENCES custody.referral
);
INSERT INTO custody.order_use(agency,order_ref,episode,purpose)
    SELECT r.agency,r.order_ref,r.id,'admission' FROM custody.referral r JOIN custody.admission a
        ON (a.agency,a.referral)=(r.agency,r.id) WHERE a.accepted
    UNION ALL SELECT agency,order_ref,episode,'release' FROM custody.discharge;
CREATE FUNCTION custody.verify_decision(agency uuid,person text,order_ref uuid,purpose text,incident integer,episode uuid,actor text)
RETURNS text LANGUAGE sql VOLATILE AS $$
    SELECT webos_legal.verify_custody_order($1,$2,$3,$4,$5,$6,$7)
$$;
CREATE OR REPLACE FUNCTION custody.arrived_transport(agency uuid,transfer uuid,sender uuid,receiver uuid)
RETURNS TABLE(job uuid,revision text) LANGUAGE sql VOLATILE AS $$
    SELECT * FROM webos_fleet.confirm_person_arrival($1,$2,$3,$4)
$$;
REVOKE ALL ON FUNCTION custody.verify_decision(uuid,text,uuid,text,integer,uuid,text) FROM PUBLIC;
