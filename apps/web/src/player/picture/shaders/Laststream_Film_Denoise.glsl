// Laststream : débruitage doux des vieux films (filtre bilatéral 5×5). Licence AGPL-3.0, comme le dépôt.
// Écrit au format des shaders utilisateur de mpv : la coque PC/Mac le donne à mpv, le navigateur l'exécute en WebGL2.
// Un bilatéral lisse les pixels voisins de couleur proche (bruit, grain fin) et garde les bords nets.

//!DESC Laststream-Film-Denoise
//!HOOK MAIN
//!BIND HOOKED

#define SIGMA_S 1.6
#define SIGMA_R 0.05

vec4 hook() {
    vec4 center = HOOKED_texOff(vec2(0.0, 0.0));
    vec3 sum = vec3(0.0);
    float wsum = 0.0;
    for (int y = -2; y <= 2; y++) {
        for (int x = -2; x <= 2; x++) {
            vec3 s = HOOKED_texOff(vec2(float(x), float(y))).rgb;
            vec3 d = s - center.rgb;
            float w = exp(-float(x * x + y * y) / (2.0 * SIGMA_S * SIGMA_S) - dot(d, d) / (2.0 * SIGMA_R * SIGMA_R));
            sum += s * w;
            wsum += w;
        }
    }
    return vec4(sum / wsum, center.a);
}
