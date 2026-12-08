# Fix task QN-P1-178: the maintenance technician can start a changeover (page 5)

## Bug
QN Lean MS-08 (SMED changeover). Platform test 178, step 3897: for the Maintenance Technician, pages 3 (downtime) and 5
(changeover) are READ-ONLY. Page 3 is right (no form, POST 403). Page 5 shows him the "Changeover (start and end)" form with the
'Start changeover' button, and the API accepts it.

## Evidence
Judge (opus high), two independent runs: tech.dave sees the form (`co-start`); `POST /api/changeover/start` with his token gives
201, `started_by: tech.dave`. No ruling or later sheet gives the technician the right to start or end a changeover (MS-08 and the
SB/CV sheets use operator.1 and supervisor.a only).

## Expected behaviour
- `POST /api/changeover/start` and `POST /api/changeover/:id/end`: only 'Machine Operator' and 'Supervisor' (403 for the
  technician and every other role, message unchanged in style: "Forbidden: only floor roles ...").
- Page 5 (`ChangeoverPanel`): the start/end form and the end buttons are shown only to the operator and the supervisor; the
  technician sees the open list and the report read-only.
- Unchanged: the technician still marks changeover TASKS done (`POST /api/changeover/:id/tasks/:tid/done`, queue items are his
  work), still reads `GET /api/changeover`, `/queue` and `/report`; the admin SMED target routes are untouched.

## Boundary (change ONLY these files)
- `features/changeover/server/msChangeover.js` (the `FLOOR` list, line 8, used by start and end)
- `features/changeover/ui/ChangeoverPanel.tsx` (the `floor` list, line 14)

Everything else is a STUB or test support (`server/msOps.js`, `client/src/shared/*`, `tests/harness.js`): do not change them; the
master drops them when merging. `POST /api/changeovers` in `features/changeover/server/index.js` is out of scope.

## Module test
`node --test tests/*.test.js` (Node 20+, no install). Before the fix the three BUG tests fail; after it all pass. Add at least 5
test cases of your own in `tests/` (normal, edge, refusal, neighbour regression, role variant).

## Return
Publish your fixed slice as a NEW public repo and send its name back as the result of this task.
