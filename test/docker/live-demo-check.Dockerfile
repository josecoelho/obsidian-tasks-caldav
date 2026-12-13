FROM node:22-bookworm
WORKDIR /work
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run build
RUN npx --no-install jest --selectProjects unit --runInBand --coverage=false --testPathPatterns='outboundText|obsidianDescriptionLink|statusPlan|vtodoMapper|settingsEvolution|settingsLoader|obsidianAdapter|obsidianTasksWrapper|syncEngine'
CMD ["node", "-e", "console.log('Live demo focused checks completed at image build time')"]
