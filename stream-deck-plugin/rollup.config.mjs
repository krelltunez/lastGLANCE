// Bundles the plugin, its dependencies, the shared protocol
// (../electron/deckProtocol.ts) and the generated icon table into one file
// Stream Deck runs with its own Node.
import commonjs from '@rollup/plugin-commonjs';
import json from '@rollup/plugin-json';
import resolve from '@rollup/plugin-node-resolve';
import typescript from '@rollup/plugin-typescript';

export default {
  input: 'src/plugin.ts',
  output: {
    file: 'com.lastglance.streamdeck.sdPlugin/bin/plugin.js',
    format: 'cjs',
    sourcemap: true,
  },
  plugins: [
    resolve({ browser: false, preferBuiltins: true }),
    commonjs(),
    json({ compact: true }),
    // rootDir spans src/ and ../electron/ for the shared protocol.
    typescript({ tsconfig: './tsconfig.json', rootDir: '..', outDir: 'com.lastglance.streamdeck.sdPlugin/bin', noEmitOnError: true }),
  ],
  onwarn(warning, warn) {
    // ws's optional native accelerators are not installed, by design.
    if (warning.code === 'UNRESOLVED_IMPORT' && /bufferutil|utf-8-validate/.test(warning.message)) return;
    // zod's own source trips two warnings that say nothing about this plugin:
    // a pure-call annotation Rollup cannot place (it drops the comment, which
    // costs only tree-shaking), and the core.js <-> util.js cycle inside zod.
    // Only those, only from zod: the same codes from any other file still show.
    const inZod = (id) => /[\\/]node_modules[\\/]zod[\\/]/.test(id ?? '');
    if (warning.code === 'INVALID_ANNOTATION' && inZod(warning.id)) return;
    if (warning.code === 'CIRCULAR_DEPENDENCY' && (warning.ids ?? []).every(inZod)) return;
    warn(warning);
  },
};
