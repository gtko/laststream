// Partages FTP (LAST-1677) : adresse saisie → hôte, port, dossier ; adresse de lecture sans mot de passe.
import { describe, expect, it } from 'vitest';
import { ftpStreamUrl, ftpTarget, ftpUrl } from '../src/mediaServers/ftp';
import type { MediaServer } from '../src/mediaServers/types';

describe('FTP', () => {
  it('lit l’adresse saisie', () => {
    expect(ftpTarget('nas.local')).toEqual({ host: 'nas.local', port: 21, path: '/' });
    expect(ftpTarget('192.168.1.10:2121/video/Films')).toEqual({ host: '192.168.1.10', port: 2121, path: '/video/Films/' });
    expect(ftpTarget('ftp://nas/Vidéos%20Famille/')).toEqual({ host: 'nas', port: 21, path: '/Vidéos Famille/' });
    expect(ftpTarget('https://nas/video')).toBeNull();
    expect(ftpTarget('ftp://moi:secret@nas/')).toBeNull();
    expect(ftpTarget('')).toBeNull();
  });

  it('range l’adresse sans identifiant et la relit à l’identique', () => {
    const url = ftpUrl({ host: 'nas', port: 21, path: '/Vidéos Famille/' });
    expect(url).toBe('ftp://nas:21/Vid%C3%A9os%20Famille/');
    expect(ftpTarget(url)).toEqual({ host: 'nas', port: 21, path: '/Vidéos Famille/' });
  });

  it('adresse de lecture : le serveur local, jamais le mot de passe', () => {
    const sv: MediaServer = { id: 'ms-f', kind: 'ftp', name: 'nas', url: 'ftp://nas:21/', token: 'secret', userId: 'moi', enabled: true, addedAt: 1 };
    const url = ftpStreamUrl('http://127.0.0.1:5000/tok/', sv, { ref: 'Films/Dune (2021).mkv', name: 'Dune (2021).mkv' });
    expect(url).toBe('http://127.0.0.1:5000/tok/ftp/ms-f/Films/Dune%20(2021).mkv');
    expect(url).not.toContain('secret');
  });
});
