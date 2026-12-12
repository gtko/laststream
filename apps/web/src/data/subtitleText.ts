/* Texte d'un fichier de sous-titres distant (addon, OpenSubtitles), lu sur l'appareil. Adaptateur réseau : rien d'autre. */

/** Texte du fichier à `url` ; rejette si la réponse n'est pas un succès. */
export async function fetchSubtitleText(url: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(url, signal ? { signal } : {});
  if (!res.ok) throw new Error('subtitle_http_' + res.status);
  return res.text();
}
