// Stands in for Shiki's GLSL grammar (vite.config.ts), whose source has no licence at all. Shiki's C++ grammar always
// loads it. GLSL is close enough to C for comments, numbers, control flow and preprocessor lines.
import c from '@shikijs/langs-precompiled/c';

export default [
  ...c,
  { name: 'glsl', displayName: 'GLSL', scopeName: 'source.glsl', patterns: [{ include: 'source.c' }], repository: {} },
];
