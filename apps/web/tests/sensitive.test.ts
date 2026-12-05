import { describe, expect, it } from 'vitest';
import { flagged, INPUT_SIZE, scoreEmbedding, toTensor, type Heads } from '../src/sensitive/classify';
import { HOLD_MS, SceneGate } from '../src/sensitive/decide';
import { getSensitive, normalizeSensitive, setSensitive } from '../src/data/sensitivePrefs';
import headsFile from '../src/sensitive/heads.json';

const head = (w: number[], b: number, threshold = 0.5) => ({ w, b, threshold });

describe('floutage : calculs', () => {
  it('normalise l’image comme CLIP, canal par canal', () => {
    const n = INPUT_SIZE * INPUT_SIZE;
    const rgba = new Uint8ClampedArray(n * 4).fill(255);
    const t = toTensor(rgba);
    expect(t.length).toBe(3 * n);
    expect(t[0]).toBeCloseTo((1 - 0.48145466) / 0.26862954, 5);
    expect(t[n]).toBeCloseTo((1 - 0.4578275) / 0.26130258, 5);
    expect(() => toTensor(new Uint8ClampedArray(10))).toThrow('sensitive_bad_frame');
  });

  it('score par catégorie sur le vecteur normalisé, seuil propre à chaque tête', () => {
    const heads = { nudity: head([10, 0], 0), suggestive: head([0, 10], 0), blood: head([-10, 0], 0), monster: head([0, 0], 0, 0.9) } as Heads;
    const s = scoreEmbedding([3, 0], heads); // normalisé : [1, 0]
    expect(s.nudity).toBeGreaterThan(0.99);
    expect(s.suggestive).toBeCloseTo(0.5, 5);
    expect(s.blood).toBeLessThan(0.01);
    expect(flagged(s, heads, ['nudity', 'suggestive', 'blood', 'monster'])).toEqual(['nudity', 'suggestive']);
    expect(flagged(s, heads, ['blood'])).toEqual([]);
  });

  it('têtes livrées : 4 catégories, vecteurs de 512, seuils entre 0 et 1', () => {
    const h = headsFile.heads as Heads;
    expect(Object.keys(h).sort()).toEqual(['blood', 'monster', 'nudity', 'suggestive']);
    for (const x of Object.values(h)) {
      expect(x.w).toHaveLength(512);
      expect(x.threshold).toBeGreaterThan(0);
      expect(x.threshold).toBeLessThan(1);
    }
  });
});

describe('floutage : quand masquer', () => {
  it('masque dès la première image signalée et tient HOLD_MS après la dernière', () => {
    const g = new SceneGate();
    expect(g.push([], 0).hidden).toBe(false);
    expect(g.push(['blood'], 1000)).toEqual({ hidden: true, reasons: ['blood'] });
    expect(g.push([], 1000 + HOLD_MS - 1).hidden).toBe(true);
    expect(g.state(1000 + HOLD_MS)).toEqual({ hidden: false, reasons: [] });
  });

  it('cumule les raisons pendant une même scène, repart de zéro après un saut', () => {
    const g = new SceneGate();
    g.push(['nudity'], 0);
    expect(g.push(['blood'], 300).reasons).toEqual(['nudity', 'blood']);
    g.reset();
    expect(g.state(400).hidden).toBe(false);
    expect(g.push(['monster'], 500).reasons).toEqual(['monster']);
  });
});

describe('floutage : réglage du profil', () => {
  it('désactivé par défaut, catégories inconnues écartées, mode « flouter » par défaut', () => {
    localStorage.removeItem('laststream.sensitive');
    expect(getSensitive()).toEqual({ categories: [], mode: 'blur' });
    expect(normalizeSensitive({ categories: ['blood', 'x', 'nudity'], mode: 'zzz' })).toEqual({ categories: ['nudity', 'blood'], mode: 'blur' });
    setSensitive({ categories: ['monster'], mode: 'hide' });
    expect(getSensitive()).toEqual({ categories: ['monster'], mode: 'hide' });
    localStorage.removeItem('laststream.sensitive');
  });
});

describe('modèle livré avec l’app', () => {
  it('adresse du protocole lsmodel selon la coque', async () => {
    const { bundledModelUrl } = await import('../src/sensitive/bundled');
    const file = '/sensitive/tinyclip40-vision-int8.onnx.gz';
    expect(bundledModelUrl(false, false, 'Mozilla/5.0 (Windows NT 10.0)')).toBeNull();
    expect(bundledModelUrl(true, false, 'Mozilla/5.0 (Linux; Android 14)')).toBe('http://lsmodel.localhost' + file);
    expect(bundledModelUrl(false, true, 'Mozilla/5.0 (Windows NT 10.0) Edg/131')).toBe('http://lsmodel.localhost' + file);
    expect(bundledModelUrl(false, true, 'Mozilla/5.0 (Macintosh)')).toBe('lsmodel://localhost' + file);
  });
});
