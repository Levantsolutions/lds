-- Phase 5: the Privacy Policy draft covers the GitHub connector. Only a draft
-- that is still unpublished and doesn't mention GitHub yet is changed: anything
-- the owner has already edited or published is left alone.
UPDATE site_pages SET
  body = replace(
           replace(body,
             E'- **Access keys:** only in a scrambled form',
             E'- **GitHub (only if you use Less Usage in Claude.ai or another chat app):** the names of the GitHub accounts you shared with Less Usage and GitHub''s number for each, and the name of each chat app you allowed. Never a GitHub password or token: a short-lived, read-only token is made for each request and dropped when it ends. File contents read from GitHub are treated exactly like files from your computer: never kept. To read the repositories you chose, when you ask.\n- **Access keys:** only in a scrambled form'),
           E'- **EmailJS** (sending account emails',
           E'- **GitHub** (only if you connect it: reads the repositories you picked, read only, when your chat app asks a question about them)\n- **EmailJS** (sending account emails'),
  updated_at = now()
WHERE slug = 'privacy-policy' AND published_body IS NULL AND body NOT LIKE '%GitHub%';
