import { isFull, onChange } from '../player/playerState';
import { resumeHero } from './hero';
import { heroVideoSync } from './heroVideo';
import { closeHover } from './hover';
import { cancelDwell, stopPreview } from './preview';

export function initTrailersGate() {
  return onChange(() => {
    if (isFull()) { stopPreview(); cancelDwell(); closeHover(); } else resumeHero();
    heroVideoSync();
  });
}
