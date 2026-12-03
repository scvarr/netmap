import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../../frontend/package.json', import.meta.url));
const root = new URL('../../../frontend/node_modules/playwright-core/lib/', import.meta.url);
const { PNG } = require(fileURLToPath(new URL('utilsBundleImpl/index.js', root)));
export const pixelmatch = require(fileURLToPath(new URL('third_party/pixelmatch.js', root)));

export const decode = buffer => PNG.sync.read(buffer);

export function matchingPixels(image, [r, g, b], x = 0, y = 0, width = image.width, height = image.height) {
  let matches = 0;
  for (let row = y; row < Math.min(y + height, image.height); row++) {
    for (let col = x; col < Math.min(x + width, image.width); col++) {
      const offset = (row * image.width + col) * 4;
      const rgb = image.data;
      if (Math.abs(rgb[offset] - r) <= 23 && Math.abs(rgb[offset + 1] - g) <= 23 &&
          Math.abs(rgb[offset + 2] - b) <= 23) matches++;
    }
  }
  return matches;
}
