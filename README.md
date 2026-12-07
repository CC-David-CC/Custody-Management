# Custody Management

Open **Apps → Public Safety → Custody Management** in a signed WebOS session. During agency provisioning an administrator grants facility desks by WebOS account ID. An on-duty officer refers a person from an active incident. The receiving facility can review, decline or admit the referral under verified authority. Each person in this version is referenced by a registered WorldOS person account. The app has no independent person directory.

The sending facility remains responsible during a transfer. A refusal leaves the person in its care. Acceptance requires confirmation for the specific Logistics job and receiving facility. Release checks the issuing authority again, checks for an outstanding transfer and requires a receipt for every held item. Prior facilities can reopen the movement decisions, while current housing, visitor and property information is available to the responsible facility.

## Source contracts

Legal Case Management and Fleet on the regional rehearsal installation have no person-detention order or person-transport job interface. The provided source functions return no verified order or arrival. The native app can send and decline referrals with these functions installed. Positive custody decisions require separate authoritative adapters. A facility desk cannot create an order, confirm arrival as Logistics, or supply its own verification result.

Apply the numbered migrations in one transaction, then apply `migrations/grants.psql` with `service_role` set to the signed gateway role. The trusted Legal adapter must verify agency, person, order, purpose, validity and revocation and hold that decision stable until custody commits. Logistics can consume `custody.transport_request` by event ID. Its adapter must create the job and call `custody.receive_transport` in the same transaction or implement a durable idempotent delivery. Grant only that adapter SELECT on the request view, USAGE on the schema and EXECUTE on the receipt function. Successful arrival must match the accepted job, origin and recipient. The custody gateway receives read-only access to those results.

## Qualification and data review

Admissions, facility placements, held items, item returns, visits, transfer decisions and releases occupy separate relations. A visit does not create a new housing or property record. Principal grants, the source referral and the current responsible facility govern access. A transition and its event commit together. A retry with the same actor, agency, action and payload returns the recorded result. Training and operational data use distinct agency IDs.

The WebOS parent owns the signed desktop test in `tests/public_safety_custody.py`. The independent database test in this repository, `tests/episode.py`, uses transaction-local Legal and Logistics fixtures in a disposable database. It exercises revocation, refused and accepted transfers, conflicting commands, duplicate delivery, return of property and release. Its rollback restores the unavailable-adapter behavior. Production order verification and person transport remain open dependencies.
