FROM node:22-bookworm
WORKDIR /work
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run build
RUN npx --no-install jest --selectProjects unit --runInBand --coverage=false --testPathPatterns='outboundText|obsidianDescriptionLink|statusPlan|vtodoMapper|settingsEvolution|settingsLoader|obsidianAdapter|obsidianTasksWrapper|syncEngine|linkedContext|taskFields|reminderWire|reminders|obsidianMapper'
CMD ["sleep", "infinity"]
