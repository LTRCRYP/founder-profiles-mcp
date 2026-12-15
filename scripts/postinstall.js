// Prints a one-line reminder after `npm install`. It never downloads anything
// itself: fetching the browser is a separate, explicit step.
console.error(
  '[founder-profiles-mcp] If Chromium for Playwright is not installed yet, run: npx playwright install chromium',
);
