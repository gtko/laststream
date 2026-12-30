import { wireNetwork } from '../src/composition';

wireNetwork((input, init) => fetch(input, init));
