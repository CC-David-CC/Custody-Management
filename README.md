# Custody Management

## Finding your desk

Open **Apps → Public Safety → Custody Management**. Guests can open
**Account options** to sign in, or choose **Public Safety Portal** for a
community report or receipt. After signing in, reopen the app. Your
agency administrator assigns access. **Retry** requests the desk list
again after a failed lookup. If the list loads successfully but you have
no assignments, check the signed-in account and use **Check again**
after your administrator grants access.

Select the jurisdiction you intend to use. If the account changes,
reopen Custody Management under the assigned account. When the service
fails, check the selection and retry the read before continuing. The
previous jurisdiction's contents should disappear when you switch.

## Browser checks on December 13, 2026

| Chromium 141 renderer | CSS viewport widths | Access and recovery |
| --- | --- | --- |
| Intel UHD Graphics 620 via Mesa | 390 and 1366 | Passed |
| SwiftShader software rendering | 390, 820 and 1366 | Passed |

The packaged desktop opened the sign-in form and Portal, handled a
simulated service outage and reopened with an unassigned account.
These tasks work in software. The tests checked the WebGL renderer and
emulated touch on narrow screens.

A separate rehearsal with two simulated desks verified jurisdiction
changes, failure recovery and ignoring replies after sign-out or close.
Transfers and admissions still require an isolated multi-user exercise.

The access checks used simulated accounts and service responses. They
do not establish live staff access, physical phone support or delegated
command coverage. Run `node --test tests/desk.test.mjs` for regression tests.

Open **Apps → Public Safety → Custody Management** in a signed WebOS session. During agency provisioning an administrator grants facility desks by WebOS account ID. An on-duty officer refers a person from an active incident. The receiving facility can review, decline or admit the referral under verified authority. Each person in this version is referenced by a registered WorldOS person account. The app has no independent person directory.

The sending facility remains responsible during a transfer. A refusal leaves the person in its care. Acceptance requires confirmation for the specific Logistics job and receiving facility. Release checks the issuing authority again, checks for an outstanding transfer and requires a receipt for every held item. Prior facilities can reopen the movement decisions, while current housing, visitor and property information is available to the responsible facility.

## Source contracts

Legal Case Management owns the issuing desk, order, revocation and event. The signed issuing desk records the person, originating incident, purpose, expiry and reason. Release orders also identify the open admission. An authorized field or facility desk can select a matching issued order. On admission or release, Custody rechecks the source, records the exact verified revision and consumes the order once. Revocations and decisions serialize within an agency.

Fleet owns the transport coordinator, assigned driver, job and progress events. The job and its receipt commit together. Only the assigned driver can confirm collection, arrival or return. A facility can refuse after collection. In that case the sender retains responsibility and the next transfer or release waits for the driver to confirm return. Physical arrival allows the incoming facility to decide the transfer.

For a fresh installation apply Custody migrations 001 through 003, Legal migrations 005 and 006, Fleet migrations 011 and 012, then Custody migration 004 and its grants. The parent installer runs these in one transaction. Use the deployment's Files role for signed source commands and its police role for cross-domain verification. Agency roles and access to the native app are both required.

## Qualification and data review

Admissions, facility placements, held items, item returns, visits, transfer decisions and releases occupy separate relations. A visit does not create a new housing or property record. Principal grants, the source referral and the current responsible facility govern access. A transition and its event commit together. A retry with the same actor, agency, action and payload returns the recorded result. Training and operational data use distinct agency IDs.

The WebOS parent owns the signed desktop test in `tests/public_safety_custody.py`. The independent database test in this repository, `tests/episode.py`, uses transaction-local Legal and Logistics fixtures in a disposable database. It exercises revocation, refused and accepted transfers, conflicting commands, duplicate delivery, return of property and release. Its rollback restores the installed source functions. The parent test in `tests/public_safety_person_transport.py` exercises the actual issuing, driving and facility desks.
