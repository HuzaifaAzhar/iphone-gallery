// Bundles each test file, then runs them together with Node's test runner.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.join(root, 'dist/test');
rmSync(out, { recursive: true, force: true });
const files = readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.ts'));
await build({ entryPoints: files.map((f) => path.join(root, 'test', f)), outdir: out, bundle: true, platform: 'node', format: 'esm', outExtension: { '.js': '.mjs' }, target: 'node22', external: ['sharp', 'libheif-js', 'texture2ddecoder-wasm', 'electron', '*/fixture.mjs'], logLevel: 'warning' });
const r = spawnSync(process.execPath, ['--no-warnings', '--test', ...files.map((f) => path.join(out, f.replace('.ts', '.mjs')))], { stdio: 'inherit', cwd: root, env: { ...process.env, PROJECT: root } });
process.exit(r.status ?? 1);
