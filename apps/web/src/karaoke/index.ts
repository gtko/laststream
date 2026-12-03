/* Point d'entrée chargé à la demande par le lecteur (player/sessionKaraoke.js). */
import '../styles/karaoke.css';
export { createKaraoke, syllableTimes, speechInWorker } from './engine';
export { createKaraokeView } from './view';
export { openAudio } from './audio';
export { directFetchRange } from '../thumbs/direct';
export { modelIsCached } from './model';
export { syncFromAudio, recheckFromAudio, SYNC_RATES } from './sync';
export { showWordPopover, closeWordPopover, wordPopoverOpen } from './wordPopover';
export { langKey, resample } from './audio';
export { toInt16 } from './notebook';
export { createNativeKaraoke } from './nativeBridge';
export { speakerSlots, SPEAKER_COLORS } from './speakers';
