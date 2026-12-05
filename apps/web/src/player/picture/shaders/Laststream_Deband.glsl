// Laststream : atténue les aplats en escalier (« banding ») des ciels et fonds unis. Licence AGPL-3.0, comme le dépôt.
// Utilisé par le navigateur seulement : la coque PC/Mac a le debanding intégré de mpv (`deband=yes`).
// Quatre échantillons pris à une distance et un angle aléatoires : s'ils diffèrent à peine du pixel, on est dans un dégradé
// et on prend leur moyenne ; sinon (un vrai détail), le pixel reste tel quel. Un léger tramage casse les marches restantes.

//!DESC Laststream-Deband
//!HOOK MAIN
//!BIND HOOKED

#define THRESHOLD 0.012
#define RANGE 14.0

float lsHash(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

vec4 hook() {
    vec4 c = HOOKED_tex(HOOKED_pos);
    vec2 px = floor(HOOKED_pos * HOOKED_size);
    float ang = lsHash(px) * 6.2831853;
    float r = RANGE * (0.35 + 0.65 * lsHash(px + 17.0));
    vec2 o = vec2(cos(ang), sin(ang)) * r;
    vec4 avg = (HOOKED_texOff(o) + HOOKED_texOff(-o) + HOOKED_texOff(vec2(-o.y, o.x)) + HOOKED_texOff(vec2(o.y, -o.x))) * 0.25;
    vec3 diff = abs(c.rgb - avg.rgb);
    float k = 1.0 - smoothstep(THRESHOLD * 0.5, THRESHOLD, max(max(diff.r, diff.g), diff.b));
    vec3 col = mix(c.rgb, avg.rgb, k) + (lsHash(px + 31.0) - 0.5) / 255.0;
    return vec4(col, c.a);
}
