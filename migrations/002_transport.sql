CREATE VIEW custody.transport_request AS SELECT e.id AS event_id,t.agency,t.id AS transfer,t.episode,
    t.sender,t.receiver,e.committed_at FROM custody.transition_event e
    JOIN custody.transfer t ON (t.agency,t.id)=(e.agency,e.id) WHERE e.kind='Request transfer';
-- Logistics owns processing and writes a receipt after accepting or rejecting a request.
CREATE TABLE custody.transport_receipt (
    event_id uuid PRIMARY KEY REFERENCES custody.transition_event(id), accepted boolean NOT NULL,
    job uuid, reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 1000),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(), CHECK(accepted=(job IS NOT NULL))
);
