-- Less Usage is free for now (plans switched off on the admin area's Plans page).
-- The Terms draft's "Free trial and plan" section described a paid plan, so the
-- DRAFT is updated to cover both: free now, and paid plans only if the owner
-- switches them on. Only the draft changes: what visitors see stays the same
-- until the owner reviews it and presses Publish on the Website pages screen.
-- A draft the owner has already rewritten (the old wording gone) is left alone.

UPDATE site_pages
   SET body = replace(replace(replace(body,
$old1$# 4. Free trial and plan

- The length of the free trial and the monthly price are shown on our website and in your account when you sign up. During the free trial, the plan costs nothing.
- To keep using Less Usage after the trial, add a card. The plan then renews every month until you cancel.
- You can cancel at any time from the Plan & billing page. Cancelling stops the next renewal; the plan keeps working until the end of the period you've paid for.
- If we change the monthly price, it applies to new subscriptions. If we ever change the price of an existing subscription, we'll tell you at least 30 days before [TO CONFIRM: notice period], and you can cancel before it applies.$old1$,
$new1$# 4. The price of Less Usage

- Less Usage itself is free at the moment: there is no plan to pay for. You pay only for AI work done through Less Usage (section 5), and nothing at all if you use your own AI key.
- If we start charging for Less Usage, we'll tell you at least 30 days before [TO CONFIRM: notice period], and the plans, their prices and any free trial will be shown on our website and in your account. You will never be charged for a plan you didn't choose.
- A plan you choose renews every month until you cancel. You can cancel at any time from the Billing page. Cancelling stops the next renewal; the plan keeps working until the end of the period you've paid for.
- If we change a plan's monthly price, it applies to new subscriptions. If we ever change the price of an existing subscription, we'll tell you at least 30 days before [TO CONFIRM: notice period], and you can cancel before it applies.$new1$),
$old2$AI work is paid separately from the plan, in one of two ways:$old2$,
$new2$AI work is paid separately from any plan, in one of two ways:$new2$),
$old3$If you're not sure yet, the free trial costs nothing, and you can cancel any time before it ends.$old3$,
$new3$If you choose a plan with a free trial, the trial costs nothing, and you can cancel any time before it ends.$new3$),
       updated_at = now()
 WHERE slug = 'terms'
   AND position('# 4. Free trial and plan' in body) > 0;
