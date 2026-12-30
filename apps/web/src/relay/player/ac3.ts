import type { AudioSample } from 'mediabunny';

export type Ac3Loader = () => Promise<void>;

export const loadAc3Decoder: Ac3Loader = async () => {
  const { registerAc3Decoder } = await import('@mediabunny/ac3');
  registerAc3Decoder();
};

export function isAc3Codec(codec: string | undefined | null): boolean {
  return codec === 'ac3' || codec === 'eac3';
}

export function sampleToAudioData(sample: Pick<AudioSample, 'toAudioData' | 'close'>): AudioData {
  try {
    return sample.toAudioData();
  } finally {
    sample.close();
  }
}
