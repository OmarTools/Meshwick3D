/**
 * Self-contained PNG templates for the image-to-3D preset shelf.
 *
 * Each image is generated once and embedded, so presets work offline and do
 * not depend on a public asset server. The mode and palette are tuned to the
 * silhouette rather than being generic defaults.
 */
import type { ImageMode } from "./image-mesh";

export const IMAGE_PRESETS = [
  "cyber-astrobot",
  "kawaii-dino",
  "retro-8bit-knight",
  "imperial-phoenix-medallion",
  "mylar-star-balloon",
] as const;

export type ImagePresetId = (typeof IMAGE_PRESETS)[number];

export type ImagePreset = {
  id: ImagePresetId;
  label: string;
  image: string;
  mode: ImageMode;
  thickness: number;
  resolution: number;
  bevel?: number;
  inflate?: number;
  seam?: number;
  weld?: number;
  palette: string[];
};

export const IMAGE_PRESET_SPECS: readonly ImagePreset[] = [
  {
    id: "cyber-astrobot",
    label: "Cyber AstroBot",
    image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAADOElEQVR42u2cMY7UMBSG5xBTQjEFHVuuKNBIgYYKqIATIETBBRBFGhqEKJAo9wDcAckNiBtQUkKDRIFWKyqjh2bQkLWd58SOk/H3pKfZWWVm4/+Ln+Pfzq5WC43zC9vu0uxemxUxifDN+YW1njQolB+A7ckWlfKWnT4AFqUAcLQAjAYAAzI9oMo7IO6EpohPP39TfkrG6Zdv9t33X5eEFzCPv/6g/EwB4DBF9MP3KJQx1pttc+3FW3uYV+49+e/9erNlIpZadBF1vdnayDTAGC+8GSC8KwFRSHhADBDfZk7mCQXFB8IMxAfCDMQHwgEAWzjbmsU3MwAg2VB6FNmd9UqevP9w6XeUIh0A1ex2L3LXA9Lk3qrQ/B1qv0P4IaK7UgAqQLSUn12ZGXrFa3oEZShQfkR8l90s/r/4/fLaJ3Lf8QK3+jLkA9C98kVM18JLSHzN8b5yVDUAV813rXxJ+gDEHF87AKMB4Fv/7a6CDTm+6vmAqwe4Bt6cPcBVhihBiqvad/XHHs8YoLgDCi2+a+6GQvOC6idjuSdfocSUCxhxuSZhfbeg1RlyIS+orxwNtSPwggr4QfhACSzpvQ2tLU+RtnTdq2JjF2W0djOLMRkhIP4yISB+QQiIXxAC4ivvjgzbTwrPA6ZKAABgGhGXAmBR8AAAAADkaOjV00fefHjzqX1z6/nf/Hzn9b+fQ58BQCIAIri9e+ZNgQOATAD6xA9BAMBIAFrxfRAAMAKAiBkjvqQAA0AiADLAxgKQBAAAjgNAbP13jQMAoAcAAAAjPhsr/qsbz7AiUjb0/vUHavE/3n6JF5TDjNNAiBUfAAMgiMhjy85RAug+PN3dNJXDjhYgue3oULtmASC0mfZwU+zS1gM07SoOQLOT2XeycwagbVdxADEPSS8JQMQO7Lak+G3MVvGlABjbLgBUBMBEPjDRLATAqHbRAyrqAU3EifY+iZJi4pPiO1K3ay5lqFkKgNTtmgME1UnOCUDKdpUcD0zMSc4NQKp2FRkbchl7UwNI0a7FxNwBHH0AAAAAAAAAAAAAAAAAAAAAAAAAAAAA5DXtRv0/uNTfAwAAAAAAAAAAAABAEAQxRfwBb+dJrpPRRa0AAAAASUVORK5CYII=",
    mode: "bevel",
    thickness: 0.32,
    resolution: 56,
    bevel: 0.55,
    palette: ["#14213d","#35d6e6","#f5f7ff","#ff4d9d"],
  },
  {
    id: "kawaii-dino",
    label: "Kawaii Dino",
    image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAD8klEQVR42u2cO4tTQRiG81/8FWJz/oBoaZdqxULBwiK4IKewEYUUYuGiiyym8FYuGEQGC1nwVtiYSgIWayFsZSxHvpAJs7Mzc2bObS7n/eBlQzac4n2+y5yZ5IxGCAQCgUAgEAgEAoFAIBAIBAKBQCAQGcbuYlrsLqalIqa+B6faN51M5jUEGA2ML2uarhMBLOCqe8bzjsTgsN181qH5slANAc0HhAjMB4QIzAcEdaWzd7znbeDe8hV/+/torR8nv7avfa6B1c5iyu8vH/GXJ8+8jCPD//7jRhGcwa+O5qtZ6dJ6yPz5ataa+TUgFDmaX8xXM+aS/WQ+yaUNuZrvCYHlCICRqa7ZT6pqQ2SmzuQPX7/xBwdP+ZXJ9fVf+X8EbHBVsMl+YWypANBmv5DNJBqwOvPPXbxwSgRC/szg9o5E9m/ETO1Hzn6XNqQDQBmvAiDVAMByzH4utyF16al+rqoKdP2fsl0HgCrDdxjnmP2n2pAMgDLdBIBaU4AKyAaA1lQVgOlztjakA6CrAjn7fQAkP4wp0y3Gbg9XbNlf1YZsS07VeJLvnXHSEGyGPv+zz1yyv6oNmZaiOnksQdOGQK2FDHbJapfsr1oNuUBoaH78ENTzWtesJmNV6Zajn5cv+Pt3B2v9fPN6+1qGYLorrtl20lia6s5r28hqWWQ43z806smnx9qq6GLLOtodTBWAS1a7bLhRltvMF+rrzCC6VtO1qrLfVgVV2jm8ndYc6PhbClqRsVXmEyRf48U9wvmbl9OogJa/m+MNwVQJ8iB2FZku36j5VMJQz2rPAGl6jUsPd9YgPNtQOXjzA4oNoufDfJgfx80XWk/AU7GQK54YTA++5zOEtiJMjm6DLfPsL6PfVs6496exn4+Bmnn7Me2Uqu+ZTsCy2EruE4A4dHE5H9BJwAGAGsabzgDqqimIwQBo23jXA/ocALCmWd+l8Wprym4l1KQC+jS/LoRsW1AI8+tAyBZA1z2/rZkQtfljNimuHZUspez3rAIWs/nlmE04qc6NVWgAjr8nK6PM+jGbMGE+6caXu1kCiNV8rurqxztJ9X/HOcBiM5/pzBe69f1ebhVQRJ31TaogAQAsiaxX5TMLQptv2yOKaZXjBcCnFYWugqS2HnxhxD6MLcM3/gMYef3fxjzoG4LF/LR+47sZzmUqQ5lAZ2O+DwzbTPCZLVUG+1wr66ec6OaFCUIEAPJ+2pUMg1qSCiIggOE9kFW0KPleoUHbONPPfa41GnKIeUEgmgBo0s5GiC0MAAAAAPAyzbRyAYCeAPRxLQAAAAAAAAAAAAAAAAAAAABoN3TP5/RR19cDAAAAAAAAAABAIBCIjOM/HpI5HVLHtZAAAAAASUVORK5CYII=",
    mode: "balloon",
    thickness: 0.42,
    resolution: 56,
    inflate: 1.35,
    seam: 0.7,
    weld: 0.55,
    palette: ["#234d3b","#5fbf78","#7bd88f","#b9f6a5","#ff9eb5"],
  },
  {
    id: "retro-8bit-knight",
    label: "Retro 8-Bit Knight",
    image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAABMElEQVR42u3dMQqDMBQGYO/VreDaoTfu0rlT556hF7CTIJKCxER98fvhgVN45AOJCcGuE5Egeff9sKTMFAAAAgCAAAAgAI6R5+szRCoAAAAAAAAAAAAA38dtmBcAAO0DjM8pgHCvKgAAAKTqcr3vWgACADSxXAUAAAAAAAAAAAAAAACASFsRAAAAAAAAAAAAAAAAAAAAQHsguT1Wn6jUgfTaAgAAAAAAAABkACy9qTgtAAAAAADQLsC0IQAAAAAAAAAAAAAAAAAAAABACqDGNvfaLXIAAAAAAAAAAADLUAAAtgEoebV0zVinOxMekzNp/3otORYAAOcB2HJlBSA6QOnGAAAAAAAAAAA75cjfAacIAAAAAAAAAAAAAAAAAAConFqH6P6gBwAAAAAAAIhEyg8SH3/P0597zwAAAABJRU5ErkJggg==",
    mode: "voxel",
    thickness: 0.38,
    resolution: 64,
    palette: ["#3b4252","#c6d0e0","#f2c14e","#d64545"],
  },
  {
    id: "imperial-phoenix-medallion",
    label: "Imperial Phoenix Medallion",
    image: "data:image/png;base64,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",
    mode: "bevel",
    thickness: 0.24,
    resolution: 60,
    bevel: 0.65,
    palette: ["#5a1724","#c9972c","#f2c14e","#d64545"],
  },
  {
    id: "mylar-star-balloon",
    label: "Mylar Star Balloon",
    image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAADqUlEQVR42u1dQY5UIRDto3E0zuEF9AaulI2uXTibdjetCycx6TEmjmZimGCmkx4CVMEHCj6vklp2h1+v6j2qoPsfDpPb8XTWB5hY8NXxdDaIhGD2H09ni0jIAWCfHTQklf0XR0T6A2CuAXB6gKj0FV/rOcRYin5AQ3Li6zvEWIh+QEOC4mshxmPQD2hIQny/f/wCMZbK/tubb/b+7SdUgZT4uuA/vPnwHwiIsQD9uOA7Bw0J0I8L+gUA56AhoexHFQjs/R3n+wBExBg9QQvx9eknQUMQ4x70AxoSFF9GFUCMW+z9Y46eoLP4QowHoh/QUAWz1iprrf7959H++PnAEl+Icd3gvzAHBJd+CBpCFTAACJqrBEp8OWK8axCe9+uURw9SXJBTlhP8GA1luGE8i+oVWLXhQdhO2ePNKRuEHuumgJwChK93v0gA/t3d966CMYLvgWBaLJain1IaiohxD9ctKYkFghNBl4Epvwiro5cWAORUCuUZwVe9BDe4gNzdyggAbNxdXQu36rnrieoCt2O9uON3jv19/1ks8C6xUsGXHJaZGAXtpQIILdEj9ACbQBgZACL4aqRGzJTqwqgAJChnzAlrShcoEFo0Yq3EdrpDFA4lUULcS4AJypnncCdXF1yAa3bBu+b7VroQq4Ie2T8d37fSBR+EkuC7zzjNcN/F0Y5p+b5l01aa9SEqi1HYkM3V6E1baVftAzp8cyUhziVzpBIhJ4Zr+79BkRrmbQGAauiI4Julrq/k3PmsCQDukL4EoSoA3GYONyYyL93WrgDcGwoAUGMnxAUgtAMC/WykH2qo5zdky9NQjaPMnCpgdL8a/N+oGQt11UvrQAv+zx1nLK0Dtfj/MsspBWhZHajB/z6H1/iOJQDYyv+pIVpuNSypA/4wLod+iEOTompYbhhXwv8ll2y509XVRtEqh36IA5Pre/y29JZeAFwD/udlveKcM1DVsJQOcPifk/U5FVb4FwdqSf7PzXou0FQ1LKEDKf7fkvU1qmEJHYiNHxhbS1WT9kJb1iXGEiEq6PUzH+rnVZG16F0DQGwtVY8qXOb/RzMeXHdYC/vHhisB0P1KCCcpVqEfLbguqhr0ngEY5iJUohr0XulHDbpWszsa8h7KTLBetauxxKwPcpU4eubgT/2mO7ypDwaDwcazV6/f2ZAjMgAAAMAAAACAAQAAAAMA+7XEIQreE9AJALxRe8AqQPZ3BkDjBQ3yIODlDCNUASIhDAKiAIPNak8PMfMT0Y9c4gAAAABJRU5ErkJggg==",
    mode: "balloon",
    thickness: 0.5,
    resolution: 60,
    inflate: 1.55,
    seam: 0.85,
    weld: 0.7,
    palette: ["#9aa7bd","#d9e2ef","#f7a8c4","#ffffff"],
  },
];

export function isImagePreset(value: unknown): value is ImagePresetId {
  return typeof value === "string" && (IMAGE_PRESETS as readonly string[]).includes(value);
}

export function getImagePreset(value: string): ImagePreset | undefined {
  return IMAGE_PRESET_SPECS.find((preset) => preset.id === value);
}
