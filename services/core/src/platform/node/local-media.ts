import { createAutoDetector } from './media/detect/index.js';
import { ThumbService } from './media/thumbs/index.js';
import type { LocalMedia } from '../types.js';

export const nodeLocalMedia: LocalMedia = {
  createThumbs: (options) => new ThumbService(options),
  createDetector: (openSkips, options) => createAutoDetector(openSkips, options),
};
