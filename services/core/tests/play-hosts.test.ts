import { describe, expect, it } from 'vitest';
import { hostFromUrl, normalizeHost } from '../src/play/hosts.js';

describe('hostFromUrl', () => {
  it('extrait le nom d hôte d une URL http(s), en minuscules, sans port ni chemin', () => {
    expect(hostFromUrl('https://Cdn.Example.COM:8443/path/file.mkv?token=1')).toBe('cdn.example.com');
    expect(hostFromUrl('http://files.example.org/a')).toBe('files.example.org');
  });

  it('renvoie undefined pour une URL invalide, un autre schéma ou une URL sans hôte', () => {
    expect(hostFromUrl('pas une url')).toBeUndefined();
    expect(hostFromUrl('')).toBeUndefined();
    expect(hostFromUrl('magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567')).toBeUndefined();
    expect(hostFromUrl('ftp://files.example.org/x')).toBeUndefined();
    expect(hostFromUrl('file:///etc/passwd')).toBeUndefined();
  });

  it('garde les IPv6 entre crochets tels que URL les fournit', () => {
    expect(hostFromUrl('http://[2001:db8::1]:8080/x')).toBe('[2001:db8::1]');
  });
});

describe('normalizeHost', () => {
  it('supprime les espaces, passe en minuscules et retire le point final ; vide renvoie undefined', () => {
    expect(normalizeHost('  Host.Example.COM. ')).toBe('host.example.com');
    expect(normalizeHost('   ')).toBeUndefined();
    expect(normalizeHost('.')).toBeUndefined();
  });
});
