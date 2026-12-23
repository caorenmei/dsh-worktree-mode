import { defineConfig, type UserConfig } from 'tsdown'

const PACKAGE_ID = '@caorenmei/dsh-worktree-mode'

/**
 * Baseline browser module-table entries only. Every other import is bundled inline
 * so lib/client.js stays a single self-contained lazy-CJS module.
 */
const CLIENT_EXTERNALS = ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client'] as const

/** Host bundle: Node ESM library with bundled local modules and external package imports. */
const host: UserConfig = {
  name: `${PACKAGE_ID}/host`,
  entry: { index: 'src/index.ts' },
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  dts: {
    sourcemap: false,
  },
  clean: false,
  fixedExtension: false,
  sourcemap: true,
  tsconfig: 'tsconfig.json',
  deps: {
    neverBundle: [/^node:/u, /^@deepseek-ai\//u],
  },
}

/**
 * Client bundle: browser lazy-CJS module wrapped in window.__ModuleLoader__.load.
 * dts is not emitted for the browser facade (source types are checked via tsconfig.client.json).
 */
const client: UserConfig = {
  name: `${PACKAGE_ID}/client`,
  entry: { client: 'src/client/index.tsx' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  target: 'es2024',
  dts: false,
  // lib/ is cleaned once up front by scripts/clean.mjs before tsdown runs.
  clean: false,
  fixedExtension: false,
  sourcemap: true,
  tsconfig: 'tsconfig.client.json',
  deps: {
    neverBundle: [...CLIENT_EXTERNALS],
    alwaysBundle: (id: string) => !(CLIENT_EXTERNALS as readonly string[]).includes(id),
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  outputOptions: {
    entryFileNames: 'client.js',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(PACKAGE_ID)}, factory: (require) => {\nvar module = { exports: {} }; var exports = module.exports;`,
    footer: '\nreturn module.exports; } });',
  },
}

export default defineConfig([host, client])
