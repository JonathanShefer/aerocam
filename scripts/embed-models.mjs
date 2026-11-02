// Hosted demo only: artifacts don't serve .tflite files, so the segmenter model goes into a
// script as base64 (loaded by src/vision/personSegmenter.ts when VITE_DEMO=1).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const model = readFileSync(join(root, 'public/models/selfie_segmenter_landscape.tflite'));
const out = join(root, 'dist-demo/models/selfie_segmenter_landscape.js');
writeFileSync(out, `export default ${JSON.stringify(model.toString('base64'))};\n`);
console.log(`embed-models: ${out} (${model.length} bytes)`);
