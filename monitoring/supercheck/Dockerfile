# The browser the server's hourly public check runs in (server/public-check.sh).
# The tests are not in the image: they are read from the checkout, so each
# deploy updates them. Keep the version equal to package-lock.json.
FROM node:22-slim
WORKDIR /check
RUN npm install --no-audit --no-fund @playwright/test@1.64.1 \
  && PLAYWRIGHT_BROWSERS_PATH=/browsers npx playwright install --with-deps --only-shell chromium \
  && rm -rf /var/lib/apt/lists/* /root/.npm
ENV PLAYWRIGHT_BROWSERS_PATH=/browsers PUBLIC_CHECK_CHANNEL=chromium-headless-shell
USER node
