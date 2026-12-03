# "Can't approve yet: connect another bank account"

Implementation note for the affordability follow-up on BNPL applications. It builds on the Mono creditworthiness check already in the codebase (`src/lib/credit-check.ts`).

## What the customer sees

When Mono says a customer can't afford the plan, the application is **not rejected**. The app shows the design's *Decision & delivery → "We can't approve this plan yet"* screen:

> **We can't approve this plan yet**
> Based on the income in the bank account you connected, the payments for the {bike} would be more than we can responsibly lend. If you get paid into another account, connect it and we'll check again.
>
> **What you can do**
> - **Connect another bank account**: the account your salary or earnings go into
> - **Choose a longer plan**: smaller payments
> - **See bikes that fit**

Customers never see Mono's figures (monthly payment, debts). They only see that we couldn't approve the plan yet, and what they can do about it.

## Decisions (defaults; change before building if needed)

| Decision | Default |
|---|---|
| When the message appears | **Automatically**, as soon as Mono returns `can_afford: false`. Staff can also trigger it by hand. |
| Bank accounts per application | **3** connected accounts with a completed result. Failed or unfinished links don't count. |
| Who makes the final decision | **Staff, always.** A pass sends the application back to normal review; it doesn't approve it. |
| Combining accounts | **Not in this version.** Mono assesses one account at a time (see Out of scope). |

## Flow

```
Mono result (account 1): can_afford = false
        │
        ▼
evaluateAffordability(loan)
        ├─ any account can afford ──────────▶ loan.affordability = "passed"     → normal staff review
        ├─ fewer than 3 accounts checked ───▶ "needs_more_evidence"            → push + app shows the screen
        └─ 3 accounts checked, none pass ───▶ "exhausted"                       → staff decide; no more prompts
                                                    │
customer taps "Connect another bank account"  ◀─────┘
        │   POST /api/credit-check  → new CreditCheck row → Mono link page
        ▼
mono.events.account_connected → account_updated → creditworthiness → evaluateAffordability(loan) again
```

## 1. Database (`prisma/schema.prisma`)

Add to `Loan`:

```prisma
/// Mono affordability across the bank accounts the customer connected.
/// null = not assessed yet | needs_more_evidence | passed | exhausted
affordability            String?
affordabilityRequestedAt DateTime?   // when we last asked for another account
affordabilityRequestedBy String?     // "auto", or the staff member's user id
```

`CreditCheck` needs no changes; a loan can already have several. Apply with `npx prisma db push`.

## 2. Server

### `src/lib/credit-check.ts`

**New constant:** `MAX_BANK_ACCOUNTS = 3`. It could later move to Loan Settings.

**New `evaluateAffordability(loanId)`**, called at the end of `onCreditworthiness` and `rerunCreditCheck`:
1. Load the loan. If its status isn't `pending` or `under_review`, stop: a decided loan is never reopened by a late webhook.
2. Load its `completed` checks.
3. If any has `canAfford === true`, set `affordability = 'passed'`.
4. Else if fewer than `MAX_BANK_ACCOUNTS` are completed, set `'needs_more_evidence'` and `affordabilityRequestedAt = now`, `affordabilityRequestedBy = 'auto'`. Send the notification below, once per change of state.
5. Else set `'exhausted'`.

**Changes to `startCreditCheck`:**
- Today it returns early when the latest check is `completed`. Instead, allow a new link when `loan.affordability === 'needs_more_evidence'` and completed checks < `MAX_BANK_ACCOUNTS`.
- Keep the early return for `bank_linked` / `processing`: one check at a time.
- Once the limit is reached, return 409 with code `bank_limit_reached`.

**Changes to `onAccountConnected`:** if the same `monoAccountId` already has a completed check on this loan, mark the new check `failed` with the message "This account was already checked. Connect a different one." Don't send it to Mono: each request is billed.

**Notification** (through `enqueueNotification`, channels `['push']`):
- type: `affordability_more_evidence`
- title: `Connect another bank account`
- message: `We couldn't approve your {bike} plan from the account you connected. If you're paid into another account, connect it and we'll check again.`
- In the app's `ActivityScreen.tsx` `iconFor`, map `affordability` → `Landmark`, tone `warn`.

### `GET /api/credit-check?loanId=` (`src/app/api/credit-check/route.ts`)

Extend the response. It still never includes Mono's verdict or amounts for any single account:

```json
{
  "status": "done",
  "affordability": "needs_more_evidence",
  "accountsChecked": 1,
  "accountsAllowed": 3,
  "accounts": [{ "bankName": "GTBank", "accountLast4": "4821", "state": "checked" }]
}
```

`state` is one of `checked`, `checking` or `failed`.

### New: `POST /api/admin/loans/[id]/request-bank-account`

- Roles: `super_admin`, `finance_admin`, `compliance_officer`.
- Sets `affordability = 'needs_more_evidence'`, `affordabilityRequestedBy = <staff id>`, `affordabilityRequestedAt = now`.
- Sends the same notification and writes an `AuditLog` entry: `affordability_more_evidence_requested`.
- Rejects with 409 if the loan is decided or the limit is reached.
- For cases where Mono couldn't read the account, or staff want stronger evidence.

### `GET /api/loans` (staff)

- Include **all** credit checks for the loan, not `take: 1`, newest first, each mapped through `staffView`.
- Add `affordability` to the response (it's on the loan row).

## 3. Mobile app

### `ApplicationStatusScreen.tsx`

In the under-review branch:
- If `affordability === 'needs_more_evidence'`, render the "We can't approve this plan yet" view instead of "Application received":
  - `StatusHeader`: `icon={Info}`, `tone="warn"`, with the copy above.
  - A "What you can do" group:
    - **Connect another bank account** (the `BankCheckCard` action)
    - **Choose a longer plan**: `nav.push('PlanPicker', { bike: loan.bike })`. Only show it if a longer tenure exists in `BNPL.tenureOptions`.
    - **See bikes that fit**: `nav.reset('Main', { tab: 'Shop' })`
- If `affordability === 'exhausted'`, show the normal "Application received" view. Staff are deciding; don't keep asking.

### `BankCheckCard.tsx`

- List connected accounts, e.g. "GTBank ••4821 · checked".
- Button label: "Connect bank" for the first account, "Connect another bank account" after that.
- Hide the button when `accountsChecked >= accountsAllowed`. Show "You've connected the most accounts we can check" instead.
- Handle the new `bank_limit_reached` error code.

### Refresh

The screen already reloads on focus. Also reload on `Notifications.addNotificationReceivedListener`, as `HomeScreen` does, so the screen updates when the push arrives.

## 4. Admin (`src/components/admin/CreditCheckPanel.tsx`)

- Take `checks: CreditCheckView[]` and `affordability` instead of a single check.
- Header line, e.g. "Bank affordability (Mono) · 1 of 2 accounts can afford" or "· waiting for another account".
- One row per account: bank ••last4, verdict, Mono's monthly payment, debt owed elsewhere, months assessed, and the existing rerun buttons.
- Button **Ask for another bank account**, which calls the new endpoint. Disable it when the loan is decided or the limit is reached.
- A badge for `affordability`: `needs_more_evidence` (warning), `passed` (success), `exhausted` (danger).

## 5. Edge cases

| Case | Handling |
|---|---|
| Same account connected twice | Marked failed before calling Mono (no charge). The customer is told to use a different account. |
| Customer closes the Mono page | The unfinished check is replaced on the next tap (already handled). It doesn't count toward the limit. |
| Mono can't read the account | The check fails and doesn't count. The card shows "Connect your bank again". |
| Staff decide the loan while a check is running | `evaluateAffordability` does nothing for decided loans. The result is still stored for the record. |
| Duplicate webhooks | Already deduplicated by event id; status guards stop double processing. |
| Staff rerun turns a "can't afford" into a pass | `rerunCreditCheck` calls `evaluateAffordability`, which moves the loan to `passed`. |

## 6. Cost

Each completed account is one Mono creditworthiness request, plus a credit-bureau charge when `run_credit_check` is on. With the auto-retry on bank data alone, one account can be two requests. So the worst case is 3 accounts × 2 = 6 billable requests per application.

Option to save money: run the bureau check only on the first account. Bureau debt is per person (BVN), not per account. To do this, set `bureauCheck = false` on any check after the first completed one.

## 7. Testing (Mono sandbox)

1. Apply. Connect account A, and fake a `can_afford: false` webhook. Expect `needs_more_evidence`, a push, and the new screen in the app.
2. Connect account B, and fake a `can_afford: true` webhook. Expect `passed`, the normal review screen, and staff seeing both accounts.
3. Repeat with three "false" results. Expect `exhausted`: no fourth prompt, and the button hidden.
4. Connect account A again. Expect it to fail with "already checked", with no request sent to Mono.
5. Have staff reject the loan while account B is processing. The late result must not change `affordability` or reopen anything.
6. Use the staff **Ask for another bank account** button on a loan whose check failed. Expect the push and the screen.

## Out of scope

- **Adding incomes across accounts.** Mono's creditworthiness check covers one account, so two accounts that each fail can't pass automatically. A later version could pull each account's income from Mono's income data (`GET /v2/accounts/{id}/income`; like creditworthiness, the result comes back by webhook), add them up and compare the total with the plan's monthly cost. That needs more Mono requests and a rule agreed with finance.
- **Changing the plan length on the same application.** "Choose a longer plan" starts a new application. Staff close the old one as usual.
