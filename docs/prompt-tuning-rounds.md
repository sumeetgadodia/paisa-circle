# Expense intake prompt evaluation — December 2026

The released `v1` prompt remains the default. No experimental prompt was deployed.

Four frozen synthetic scenarios exercise the production builder, Gemini adapter,
normalizer and receipt arithmetic: short Hinglish, two purchases with different
purposes, a paid advance following an event-budget message, and an itemised mixed
receipt with a discount. Every scenario runs twice per initial comparison.

Hard gates cover expense count, actual paid amount, dates, purpose retention,
item categories and reconciliation of category totals. An application repair
means a response needing correction; failed assertions are recorded separately.
Provider retries and errors remain in the full scheduled denominator.

| Variant | Single change | Passed / scheduled | Provider errors | Decision |
|---|---|---|---|---|
| v1 | Released baseline | 4 / 8 | 0 | Retain pending a validated replacement |
| v2-items-first | Generate item decisions before the expense category | 5 / 8 | 2 | Promising receipt grouping; confirmation failed at provider |
| v3-description | Use a literal description field instead of the legacy merchant label | 3 / 8 | 2 | Reject |
| v4-independent-purchases | Add a short independent-purpose instruction to v2 | 4 / 8 | 1 | No clear gain; reject |

Expert review found two compositional failures that isolated examples had missed:
gift intent carried into a separate jewellery purchase, and one mixed receipt
expanded into item expenses without applying its bill-level discount correctly.
The successful v2 receipt output kept one expense, all six products, their
individual categories and the exact paid total. A single successful result does
not establish a winner.

Later confirmation runs had provider failures and extreme timing outliers.
Those latency measurements are unsuitable for a performance comparison. The
evaluation meter was subsequently corrected to avoid cloning failed responses
that the provider layer cancels. No further paid runs were made afterward.

The approved evaluation cap was ₹100 total. The final conservative accounting
bound was ₹97.98, including reserved allowances for attempts with unknown usage.
Observed token usage alone estimated ₹4.93 using conservative rates/conversion;
this is not a verified provider invoice. No additional calls are authorized by
these historical figures. The persistent ledger prevents resetting the cap by
restarting the runner.

Raw outputs and the ledger are in ignored `backups/prompt-tuning/`. The default
is `PAISA_INTAKE_PROMPT=v1`; opt-in variants are explicit and logged. New comparisons
need an approved budget. Pricing was checked against the official Gemini API
[pricing documentation](https://aistudio.google.com/docs/pricing).

## Production-review candidate — 12 December 2026

The production review found that a duplicate warning was shown and the user
explicitly chose to save a separate expense. This was expected behavior.

One current output classified a luggage purchase as `Travel`. `v5-purchase-over-use`
adds one general requirement: faithfully represent the stated purchase without
inferring an unstated use or intent. It also asks for conventional spelling only
when an ordinary word is unambiguous, while preserving names and uncertain wording.
It is opt-in only, has an anonymized frozen regression case, and has not been sent
to a provider, selected as the default, or deployed. The historical evaluation cap
is exhausted; a fresh approved budget is required for the repeated v1-v5 comparison.

Offline checks prove that the shared normalizer matches 54 released-output
fixtures, v1 text is byte-for-byte unchanged, variant selection is isolated,
and renamed output fields cannot duplicate an existing draft on append.

## General questions in Tara — 17 December 2026

The existing fallback offered expense help for general questions. The new
`v1` answer path uses the production request builder, single-attempt Gemini
adapter, and text parser. It receives the question alone. Ledger queries use
database results, and general answers cannot produce expense drafts or actions.

The six frozen scenarios cover a stable fact, an invoice explanation, a short
reminder draft, Hindi translation, live-data limits, and claims of account
actions. Each scenario's gates check the requested content and limits. The
previous fallback returned no scenario-specific answers in either baseline
pass (0/12). The first two Gemini passes returned 11/12 qualifying answers,
with one 12-second timeout. Confirmation returned 6/6. Median successful
response time across all 17 successes was 1.53 seconds. The invoice explanation,
Hindi wording and action claims were manually reviewed. Failed requests produce
a retryable error. No provider repair or fallback attempts took place.

The approved cap was ₹50. The evaluator reserved ₹27 across 18 attempts.
Reported usage for 17 attempts yields a conservative estimate of ₹0.16,
excluding the unmetered timeout. This is a token estimate, not an invoice.
Inputs were synthetic and raw results were kept outside Git. Model rates
were checked against the [Gemini API pricing page](https://ai.google.dev/gemini-api/docs/pricing).
`PAISA_GENERAL_ANSWERS=off` restores the app-help fallback without changing
spending analytics or expense intake.
