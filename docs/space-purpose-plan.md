# Space purposes — proposed, awaiting confirmation

Use one space for one ongoing account, event or trip. Defer nested trackers and
the choice between an event inside a space and an independent space.
Each space already owns membership, roles, invitations, expense approvals,
chat privacy, currency and reporting. Preserve that boundary.

## Creation and first expense

1. What is this space for? Everyday expenses / Event / Trip.
2. Name it. Event/trip dates are optional; they do not restrict payment dates.
3. Optional budget: monthly or weekly for everyday; one total for event/trip.
   Allow skipping. Keep the recurring default only for everyday spaces.
4. Add a first expense by text, receipt or voice. Ask only for missing details
   and who paid. The space creator is owner and their submissions auto approve.
5. Show home with the saved expense and remaining budget. Invite people now
   or later by phone. Invitations remain optional; private chats stay private.

Chat-first alternative: extract a suggested space name/purpose from the first
sentence, show the editable name, dates and optional budget, then confirm the
expense. Do not silently create or move spaces from a casual mention of a party.

## Examples and boundaries

| Space | Budget | Recording behavior |
| --- | --- | --- |
| Family spending | ₹50,000 monthly | Calendar-month totals; optional weekly budget instead |
| Birthday | ₹18,000 for the event | Gifts, food and decorations retain their categories; total never resets monthly |
| Goa trip | ₹60,000 for the trip | Includes deposits paid before travel and bills paid afterward |
| Work party | Optional total | Own participants and approvals, separate from company everyday spending |

A single party expense can still be recorded in an everyday space. A new space
is useful when the user wants a separate budget, group or overall total, and is
always their choice. Repeating expenses remain independent of space purpose:
a monthly train pass can belong to everyday spending; a deposit is not recurring.

An ₹18,000 budget and a ₹2,000 advance create ₹2,000 spending and ₹16,000 budget
remaining. A vendor quote and outstanding payable are separate concepts; do not
show a quoted balance as an amount owed until its persistence and correction
flows exist. Never create another expense for the unspent budget or quote.

## Implementation impact after approval

- Add a purpose field alongside existing space kind (personal/household/company/
  team). Purpose describes the activity; kind describes who uses it. Existing
  records default to everyday without reclassifying historical expenses.
- Add optional event/trip dates and an active/archived lifecycle. Archiving keeps
  history and settlements; it must not mark outstanding obligations as paid.
- Extend budget storage and RPCs with a lifetime total scope. Do not emulate it
  with a long calendar month. Disable automatic period rollover for event/trip.
- Home, chat totals and reports default to whole-space spending for event/trip;
  retain actual payment dates and optional daily/weekly/monthly report filters.
  Existing receipt-category allocation still counts each receipt once.
- Space picker shows name and purpose; people, invites, funds, permissions and
  settlements keep using the existing space ID. No nested selector.
- Expense intake receives the active space purpose and budget context. AI may
  propose a budget update or recurring reminder; confirmed writes must use
  explicit app actions. Evaluate prompt changes with the prompt-tuning skill.
- Changing a space purpose must explain the budget impact and preserve ledger
  records. Do not automatically move expenses or reinterpret past payments.
- Verify owner first expense, invitation acceptance/member approval, event
  spanning month boundaries, dates before/after the event, no-budget creation,
  archive/reopen, corrections and tenant isolation.

No migrations, production prompt changes or event/trip feature releases are
authorized by this plan. Confirm the flow before implementation.
