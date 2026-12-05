-- Legal drafts for the owner to review, edit and publish on the admin area's
-- "Website pages" (control plane). Seeded as unpublished drafts: visitors see
-- nothing until the owner presses Publish, and the footer links appear then.
-- Places that need the owner's (or a lawyer's) answer are marked [TO CONFIRM: …].
-- A page the owner already made at the same address is left alone.

INSERT INTO site_pages (slug, title, summary, body, nav, nav_order) VALUES
('terms', 'Terms of Service',
 'The agreement between you and Less Usage. Draft: to be reviewed before it takes effect.',
$md$**Draft for review.** These terms have not yet been reviewed by a lawyer. Remove this line once they have.

Last updated: [TO CONFIRM: date of publishing]

# 1. Who we are

Less Usage ("we", "us") is run by **Levant Digital Solutions Inc.** [TO CONFIRM: exact legal name, registered address and company number]. You can reach us through the Help page in your account, or at [TO CONFIRM: contact email].

By creating an account or using Less Usage, you agree to these terms. If you use Less Usage for a company, you agree for that company and confirm you're allowed to.

# 2. What Less Usage does

Less Usage helps AI coding tools (such as Claude Code, Claude desktop, VS Code and others) spend fewer tokens. When your AI tool needs to read a large file or write routine code, Less Usage passes that work to a smaller AI model and returns a short answer.

- Less Usage only sends what your AI tool asks it to, from the folders you allowed.
- The AI model answering is the one you chose in your account (Anthropic, OpenAI or Google), or your own AI key if you added one.
- AI answers can be wrong or incomplete. You're responsible for checking code and answers before you rely on them.
- If Less Usage can't help with a request (for example, it's unavailable or your credit has run out), your AI tool carries on as usual without it. We don't promise any particular amount of savings.

# 3. Your account

- You must be at least 18 [TO CONFIRM: or the age of majority where you live] and give a real email address.
- Keep your account and the keys your apps receive to yourself. You're responsible for what's done with them. Disconnect an app at once on the Connected apps page if you think a key was exposed.
- One free trial per person or company.

# 4. Free trial and plan

- The length of the free trial and the monthly price are shown on our website and in your account when you sign up. During the free trial, the plan costs nothing.
- To keep using Less Usage after the trial, add a card. The plan then renews every month until you cancel.
- You can cancel at any time from the Plan & billing page. Cancelling stops the next renewal; the plan keeps working until the end of the period you've paid for.
- If we change the monthly price, it applies to new subscriptions. If we ever change the price of an existing subscription, we'll tell you at least 30 days before [TO CONFIRM: notice period], and you can cancel before it applies.
- Payments are handled by Stripe. We never see or store your full card number.

# 5. Paying for AI usage

AI work is paid separately from the plan, in one of two ways:

- **Prepaid credit.** You add credit to your account. Each request is charged at the AI provider's price plus the margin shown on our website and in your account. Your account shows every charge. Credit is not money in a bank account, can't be transferred, and can only be used for Less Usage. [TO CONFIRM: whether credit expires, and what happens to unused credit when an account closes]
- **Your own AI key.** If you add your own Anthropic, OpenAI or Google key, your requests go from your computer straight to that provider, and the provider bills you directly under its own terms. We don't charge for that AI usage.

If a promotion includes free AI usage, its amounts and limits are shown on our website at the time.

# 6. Your files and content

- Your files, questions and answers stay yours. We don't claim any rights to them.
- You allow us to pass them to the AI provider you chose, only to answer your request. We don't keep them: they're never written to our logs, files or databases. Our Privacy Policy explains this in detail.
- Only send content you have the right to share with an AI provider.

# 7. AI providers

Requests made with our AI keys are answered by Anthropic, OpenAI or Google. Their own terms and data policies apply to what they receive. Anthropic keeps API requests for a limited time under its standard data retention policy; we don't have a zero data retention agreement with Anthropic. For OpenAI and Google, we ask them not to store requests. See each provider's policy for details.

# 8. No refunds

No refunds. All subscription charges and pay-as-you-go usage are final once billed. Usage can't be refunded because the AI provider's cost is incurred the instant a request completes. If you're not sure yet, the free trial costs nothing, and you can cancel any time before it ends.

This doesn't take away any right to a refund that the law where you live gives you. We may also choose to refund a payment in a particular case; doing so doesn't change this policy.

# 9. Fair use

You agree to follow our [Acceptable Use Policy](/p/acceptable-use). We may limit how many requests you make at once, to keep the service working for everyone.

# 10. Suspension and closing an account

- You can stop using Less Usage at any time and ask us to close your account through the Help page.
- We may suspend or close an account that breaks these terms or the Acceptable Use Policy, that isn't paid for, or that puts the service or other customers at risk. Where we reasonably can, we'll tell you first and explain why.

# 11. Changes to the service and these terms

We may improve or change Less Usage. If we change these terms in a way that matters, we'll tell you by email or in your account before the change applies. If you keep using Less Usage after that, the new terms apply.

# 12. Disclaimers

Less Usage is provided "as is". To the extent the law allows, we don't give any promise that it will always be available, error-free, or save a particular number of tokens, and we're not responsible for AI answers or code you choose to use.

# 13. Limits on our liability

To the extent the law allows, we're not liable for indirect or consequential losses (such as lost profits or lost data), and our total liability to you for any claim is limited to what you paid us in the 12 months before the claim. Nothing in these terms limits liability that can't be limited by law.

# 14. Law and disputes

These terms are governed by the laws of [TO CONFIRM: country / state]. Disputes go to the courts of [TO CONFIRM: place], unless the law where you live gives you the right to bring them elsewhere.

# 15. Contact

Questions about these terms: the Help page in your account, or [TO CONFIRM: contact email].
$md$, 'footer', 10),

('privacy-policy', 'Privacy Policy',
 'What Less Usage keeps about you, what it never keeps, and your choices. Draft: to be reviewed before it takes effect.',
$md$**Draft for review.** This policy has not yet been reviewed by a lawyer. Remove this line once it has.

Last updated: [TO CONFIRM: date of publishing]

Less Usage is run by **Levant Digital Solutions Inc.** [TO CONFIRM: exact legal name and address], which is responsible for your personal information. Contact: the Help page in your account, or [TO CONFIRM: contact email].

The short version is on [Your files and privacy](/privacy.html). This page is the full version.

# What we never keep

Less Usage is built so we can't see your code. The text of your files, file names, your questions, the AI's answers and any code written for you pass through our servers in memory only, for the few seconds the AI model takes to answer. They're never written to a log, a file or a database. An automated test checks this on every change we make.

If you use your own AI key, your files go from your computer straight to your AI provider and don't reach our servers at all.

# What we keep, and why

- **Your account:** your email address, the sign-in method you used (Google or email and password, handled by Auth0), and when you joined. To run your account.
- **Your plan and payments:** your plan, trial dates, invoices, prepaid credit and its history. Your card is held by Stripe, not by us. To bill you and keep the accounting records the law requires.
- **Usage records:** for each request, when it happened, which AI provider and model answered, how many tokens went in and out, what it cost and whether it worked. Never what was in it. To charge you correctly and show you your savings.
- **Your AI model choice** and the apps you connected (the app's name and type, and when it last connected). To make Less Usage work in those apps.
- **Access keys:** only in a scrambled form that can check a key but can't reveal it. To know a request comes from you.
- **Security information:** a scrambled form of your internet address (IP) when you sign in or connect an app, sign-in sessions, and records of actions on your account. To stop abuse and keep your account safe. We don't keep your internet address itself.
- **Support requests:** the messages you send us through the Help page, and our replies. To help you.
- **Website visits:** pages viewed, a rough country, device type and the site you came from, counted without cookies and without keeping your internet address. To see how the website is used.

# Who else handles it

We use these services to run Less Usage. Each one gets only what it needs:

- **Netlify** (hosting the website and servers)
- **Neon** (our database, in the United States)
- **Auth0 by Okta** (sign-in)
- **Stripe** (payments)
- **Anthropic, OpenAI and Google** (the AI providers that answer requests made with our keys; they receive the file content and question for that request, under their own data policies. Anthropic keeps API requests for a limited time under its standard policy; for OpenAI and Google, we ask them not to store requests.)
- **EmailJS** (sending account emails, such as replies to support requests)

We don't sell your personal information, and we don't use it for advertising.

# How long we keep it

- Account, plan and usage records: while your account is open. When you ask us to close it, we remove your personal details; payment and accounting records are kept for as long as tax law requires [TO CONFIRM: period, for example 7 years], without your name or email attached.
- Sign-in sessions end after at most 30 days. One-time app connection codes are deleted within an hour of expiring.
- Individual website visit records are turned into daily totals and then deleted.
- Support requests: while your account is open [TO CONFIRM: or a fixed period].

# Cookies

We use one cookie to keep you signed in (and a short-lived one while you sign in). We don't use advertising or tracking cookies.

# Your choices and rights

- See and change your details, your apps and your AI model in your account.
- Disconnect any app at once on the Connected apps page.
- Ask for a copy of your information, a correction, or for your account to be closed and your personal details removed, through the Help page.
- Depending on where you live, you may have further rights, including complaining to your data protection authority. [TO CONFIRM: GDPR / UK GDPR / CCPA wording, and an EU/UK representative if one is needed]

# Where your information is stored

Our database and most of our services are in the United States. If you're elsewhere, your information is transferred there. [TO CONFIRM: transfer safeguards, such as standard contractual clauses]

# Children

Less Usage isn't for anyone under 18, and we don't knowingly collect information about children.

# Changes

If we change this policy in a way that matters, we'll tell you by email or in your account before the change applies.
$md$, 'footer', 20),

('acceptable-use', 'Acceptable Use Policy',
 'What you can''t use Less Usage for. Draft: to be reviewed before it takes effect.',
$md$**Draft for review.** This policy has not yet been reviewed by a lawyer. Remove this line once it has.

Last updated: [TO CONFIRM: date of publishing]

Less Usage is for helping AI coding tools read and write code with fewer tokens. To keep it working for everyone, you agree not to:

- break the law, or help anyone else to;
- send content you don't have the right to share with an AI provider, including other people's personal information without a lawful reason;
- use Less Usage to create malware, attack systems, or get into accounts or systems you're not allowed into;
- break the usage policies of the AI provider answering your request ([Anthropic](https://www.anthropic.com/legal/aup), [OpenAI](https://openai.com/policies/usage-policies), [Google](https://ai.google.dev/gemini-api/terms));
- share your account or your apps' keys, or resell access to Less Usage without our written permission;
- get around limits, payments or the free trial (for example, by opening several accounts for more free trials);
- overload, probe or interfere with our servers, or try to reverse engineer them, except as the law allows;
- use Less Usage to build a competing service from its answers or prompts.

We may limit, suspend or close an account that breaks this policy, as described in our [Terms of Service](/p/terms).

Tip: Less Usage never reads files that usually hold passwords or keys (such as `.env` files or SSH keys). Even so, keep secrets out of the code you ask about.

Report misuse through the Help page, or at [TO CONFIRM: contact email].
$md$, 'footer', 30)
ON CONFLICT (slug) DO NOTHING;
