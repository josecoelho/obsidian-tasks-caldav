import tseslint from 'typescript-eslint';
import obsidianmd from "eslint-plugin-obsidianmd";
import globals from "globals";
import { globalIgnores } from "eslint/config";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export default tseslint.config(
	{
		languageOptions: {
			globals: {
				...globals.browser,
				activeWindow: "readonly",
			},
			parserOptions: {
				projectService: {
					allowDefaultProject: [
						'eslint.config.mts',
						'wdio.conf.mts',
						'manifest.json'
					]
				},
				tsconfigRootDir: dirname(fileURLToPath(import.meta.url)),
				extraFileExtensions: ['.json']
			},
		},
	},
	...obsidianmd.configs.recommended,
	// Project-specific rule overrides — must include plugin ref so ESLint can resolve rule names
	{
		plugins: { obsidianmd },
		rules: {
			"obsidianmd/ui/sentence-case": ["error", {
				mode: "strict",
			}],
		},
	},
	{
		files: ["**/*.ts"],
		plugins: { "@typescript-eslint": tseslint.plugin },
		rules: {
			"@typescript-eslint/require-await": "error",
		},
	},
	// Test files: add jest globals and relax some rules
	{
		files: ["src/**/*.test.ts", "__mocks__/**/*.ts"],
		languageOptions: {
			globals: {
				...globals.jest,
			},
		},
		rules: {},
	},
	globalIgnores([
		"node_modules/",
		"dist/",
		"main.js",
		"esbuild.config.mjs",
		"version-bump.mjs",
		"versions.json",
		"jest.config.cjs",
		"scripts/",
		"test/",
		"coverage/",
		"coverage-e2e/",
		"coverage-unit/",
		".obsidian-cache/",
		".worktrees/",
		".claude/",
		"obsidian-releases/",
		"docs/",
		"eslint-plugin/",
	]),
);
