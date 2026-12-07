// Laststream : netteté adaptative et couleurs ravivées pour les vieux films. Licence AGPL-3.0, comme le dépôt.
// Netteté dans l'esprit de « Contrast Adaptive Sharpening » : forte sur les zones douces, faible sur les bords déjà
// contrastés (pas de halo). Puis un peu de saturation et de contraste pour les copies délavées.

//!DESC Laststream-Film-Sharpen-Color
//!HOOK MAIN
//!BIND HOOKED

#define SHARPNESS 0.6
#define SATURATION 1.10
#define CONTRAST 1.04

vec4 hook() {
    vec4 c4 = HOOKED_texOff(vec2(0.0, 0.0));
    vec3 c = c4.rgb;
    vec3 a = HOOKED_texOff(vec2(0.0, -1.0)).rgb;
    vec3 b = HOOKED_texOff(vec2(-1.0, 0.0)).rgb;
    vec3 d = HOOKED_texOff(vec2(1.0, 0.0)).rgb;
    vec3 e = HOOKED_texOff(vec2(0.0, 1.0)).rgb;
    vec3 mn = min(min(min(a, b), min(c, d)), e);
    vec3 mx = max(max(max(a, b), max(c, d)), e);
    vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(0.0001)), 0.0, 1.0));
    vec3 w = amp * (-1.0 / mix(8.0, 5.0, SHARPNESS));
    vec3 res = clamp((w * (a + b + d + e) + c) / (1.0 + 4.0 * w), 0.0, 1.0);
    float l = dot(res, vec3(0.2126, 0.7152, 0.0722));
    res = mix(vec3(l), res, SATURATION);
    res = (res - 0.5) * CONTRAST + 0.5;
    return vec4(clamp(res, 0.0, 1.0), c4.a);
}
