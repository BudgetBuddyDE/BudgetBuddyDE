# `apps/website`

Static landing page for BudgetBuddyDE. It contains checked-in HTML and CSS files and serves them with nginx.

## Files

- `public/index.html`: landing page.
- `public/privacy-policy.html`: privacy policy.
- `public/terms-of-service.html`: terms of service.
- `public/styles.css`: styles for all pages.

## Build the container

Build the image from the `apps/website` directory:

```bash
docker build -f Dockerfile -t budgetbuddyde/website:local .
```

## Documentation

- [Documentation style](https://docs.budget-buddy.de/developers/documentation)
- [Production](https://docs.budget-buddy.de/self-hosting/production)
